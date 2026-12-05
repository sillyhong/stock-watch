import type { NextApiRequest, NextApiResponse } from 'next';
import { Op, QueryTypes } from 'sequelize';
import { ENABLE_DATABASE_STORAGE } from '@/pages/utils/config';
import sequelize from '@/services/lib/database';
import { taskDataModels } from '@/services/taskDataStore';

const { TaskExecution, StockTaskResult, StockKline, ExternalDataRecord } = taskDataModels;
const intervalValues = new Set(['5M', '15M', '30M', '60M', 'DAY', 'WEEK', 'MONTH']);
const marketValues = new Set(['A', 'HK', 'US', 'ALL']);
const statusValues = new Set(['RUNNING', 'SUCCESS', 'PARTIAL', 'FAILED']);
const taskTypeValues = new Set(['RSI', 'BACKTREND', 'MAIN_TREND', 'REUTERS', 'RESEARCH_REPORT', 'MAINTENANCE']);
const triggerTypeValues = new Set(['scheduled', 'manual', 'api']);

function queryValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function dateRange(req: NextApiRequest, field: string) {
  const start = queryValue(req.query.startDate);
  const end = queryValue(req.query.endDate);
  const where: { [Op.gte]?: string; [Op.lt]?: string } = {};
  const validDate = (value: string | undefined): value is string => {
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  };
  if (validDate(start)) where[Op.gte] = `${start} 00:00:00`;
  if (validDate(end)) {
    const exclusiveEnd = new Date(`${end}T00:00:00.000Z`);
    exclusiveEnd.setUTCDate(exclusiveEnd.getUTCDate() + 1);
    where[Op.lt] = `${exclusiveEnd.toISOString().slice(0, 10)} 00:00:00`;
  }
  return Reflect.ownKeys(where).length ? { [field]: where } : {};
}

function getFilters(
  req: NextApiRequest,
  field: string,
  options: { includeStatus?: boolean; includeStock?: boolean; includeTaskType?: boolean; includeTriggerType?: boolean; categoryField?: 'pool_categories' | 'pool_sources' } = {},
): Record<string, unknown> {
  const where: Record<string, unknown> = { ...dateRange(req, field) };
  const market = queryValue(req.query.market);
  const taskId = queryValue(req.query.taskId);
  const interval = queryValue(req.query.interval);
  const status = queryValue(req.query.status);
  const taskType = queryValue(req.query.taskType);
  const triggerType = queryValue(req.query.triggerType);
  const stock = queryValue(req.query.stock);
  const category = queryValue(req.query.category);
  if (market && marketValues.has(market)) where.market_type = market;
  if (taskId) where.task_id = taskId.slice(0, 128);
  if (interval && intervalValues.has(interval)) where.interval_code = interval;
  if (options.includeStatus && status && statusValues.has(status)) where.status = status;
  if (options.includeTaskType && taskType && taskTypeValues.has(taskType)) where.task_type = taskType;
  if (options.includeTriggerType && triggerType && triggerTypeValues.has(triggerType)) where.trigger_type = triggerType;
  if (options.includeStock !== false && stock) Object.assign(where, { [Op.or]: [
    { stock_code: { [Op.like]: `%${stock.slice(0, 64)}%` } },
    { stock_name: { [Op.like]: `%${stock.slice(0, 120)}%` } },
  ] });
  if (category && options.categoryField) {
    Object.assign(where, { [Op.and]: sequelize.where(
      sequelize.cast(sequelize.col(options.categoryField), 'CHAR'),
      { [Op.like]: `%${category.slice(0, 120)}%` },
    ) });
  }
  return where;
}

function csvCell(value: unknown): string {
  const text = value === null || value === undefined
    ? ''
    : typeof value === 'object'
      ? JSON.stringify(value)
      : String(value);
  return `"${text.replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`;
}

function toCsv(rows: Array<Record<string, unknown>>): string {
  if (!rows.length) return '\uFEFF';
  const fields = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  return `\uFEFF${[fields, ...rows.map((row) => fields.map((field) => row[field]))]
    .map((row) => row.map(csvCell).join(','))
    .join('\r\n')}`;
}

async function listView(req: NextApiRequest, view: string, page: number, limit: number, exportCsv: boolean) {
  if (view === 'overview') {
    const [executionCount, stockCount, klineCount, externalCount, recentRuns, statusGroups] = await Promise.all([
      TaskExecution.count(),
      StockTaskResult.count(),
      StockKline.count(),
      ExternalDataRecord.count(),
      TaskExecution.findAll({ order: [['started_at', 'DESC']], limit: 8 }),
      sequelize.query<{ status: string; count: number }>(
        'SELECT status, COUNT(*) AS count FROM task_executions WHERE started_at >= DATE_SUB(NOW(), INTERVAL 7 DAY) GROUP BY status',
        { type: QueryTypes.SELECT },
      ),
    ]);
    return {
      totals: { executions: executionCount, stockResults: stockCount, klines: klineCount, externalRecords: externalCount },
      lastSevenDays: Object.fromEntries(statusGroups.map((row) => [row.status, Number(row.count)])),
      recentRuns,
    };
  }

  const offset = exportCsv ? 0 : (page - 1) * limit;
  const cappedLimit = exportCsv ? 10000 : limit;
  if (view === 'executions') {
    const result = await TaskExecution.findAndCountAll({
      where: getFilters(req, 'started_at', { includeStatus: true, includeStock: false, includeTaskType: true, includeTriggerType: true, categoryField: 'pool_sources' }),
      order: [['started_at', 'DESC']],
      limit: cappedLimit,
      offset,
    });
    return { rows: result.rows, total: result.count };
  }
  if (view === 'stocks') {
    const result = await StockTaskResult.findAndCountAll({
      where: getFilters(req, 'created_at', { includeTaskType: true, categoryField: 'pool_categories' }),
      order: [['created_at', 'DESC']],
      limit: cappedLimit,
      offset,
    });
    return { rows: result.rows, total: result.count };
  }
  if (view === 'external') {
    const where: Record<string, unknown> = { ...dateRange(req, 'created_at') };
    const provider = queryValue(req.query.provider);
    const category = queryValue(req.query.category);
    const text = queryValue(req.query.stock);
    if (provider) where.provider = provider.slice(0, 32);
    if (category) where.category = category.slice(0, 64);
    if (text) where.title = { [Op.like]: `%${text.slice(0, 120)}%` };
    const result = await ExternalDataRecord.findAndCountAll({ where, order: [['last_seen_at', 'DESC']], limit: cappedLimit, offset });
    return { rows: result.rows, total: result.count };
  }
  if (view === 'klines') {
    const where: Record<string, unknown> = { ...dateRange(req, 'bar_time') };
    const market = queryValue(req.query.market);
    const interval = queryValue(req.query.interval);
    const stock = queryValue(req.query.stock);
    if (market && marketValues.has(market)) where.market_type = market;
    if (interval && intervalValues.has(interval)) where.interval_code = interval;
    if (stock) where.stock_code = stock.slice(0, 32);
    const result = await StockKline.findAndCountAll({ where, order: [['bar_time', 'DESC']], limit: cappedLimit, offset });
    return { rows: result.rows, total: result.count };
  }
  throw new Error('Unsupported view');
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', ['GET']);
    return res.status(405).json({ success: false, error: 'Method not allowed' });
  }
  if (!ENABLE_DATABASE_STORAGE) {
    return res.status(503).json({ success: false, error: '生产数据库存储未启用' });
  }

  const view = queryValue(req.query.view) || 'overview';
  const page = Math.max(1, Number.parseInt(queryValue(req.query.page) || '1', 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(queryValue(req.query.limit) || '25', 10) || 25));
  const exportCsv = queryValue(req.query.format) === 'csv';
  try {
    const result = await listView(req, view, page, limit, exportCsv);
    if (exportCsv && 'rows' in result && Array.isArray(result.rows)) {
      const rows = result.rows.map((row) => (row as unknown as { get: (options: { plain: boolean }) => Record<string, unknown> }).get({ plain: true }));
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="stock-watch-${view}.csv"`);
      return res.status(200).send(toCsv(rows));
    }
    if ('rows' in result && Array.isArray(result.rows)) {
      const total = Number(result.total ?? 0);
      return res.status(200).json({ success: true, view, rows: result.rows, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
    }
    return res.status(200).json({ success: true, view, data: result });
  } catch (error) {
    console.error(`[data-center] ${view} query failed:`, error instanceof Error ? error.message : String(error));
    return res.status(503).json({ success: false, error: '数据中心暂不可用；请确认数据库迁移已执行' });
  }
}
