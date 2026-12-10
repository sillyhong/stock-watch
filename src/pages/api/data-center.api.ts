import type { NextApiRequest, NextApiResponse } from 'next';
import { Op, QueryTypes } from 'sequelize';
import { ENABLE_DATABASE_STORAGE } from '@/pages/utils/config';
import sequelize from '@/services/lib/database';
import { serializeKlineDateTime, taskDataModels } from '@/services/taskDataStore';

const { TaskExecution, StockTaskResult, StockKline, ExternalDataRecord } = taskDataModels;
const intervalValues = new Set(['5M', '15M', '30M', '60M', 'DAY', 'WEEK', 'MONTH']);
const marketValues = new Set(['A', 'HK', 'US', 'ALL']);
const statusValues = new Set(['RUNNING', 'SUCCESS', 'PARTIAL', 'FAILED']);
const taskTypeValues = new Set(['RSI', 'BACKTREND', 'MAIN_TREND', 'REUTERS', 'RESEARCH_REPORT', 'MAINTENANCE']);
const stockResultTaskTypes = new Set(['RSI', 'BACKTREND', 'MAIN_TREND']);
const triggerTypeValues = new Set(['scheduled', 'manual', 'api']);

function queryValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function dateRange(req: NextApiRequest, field: string, utcOffsetMinutes = 0) {
  const start = queryValue(req.query.startDate);
  const end = queryValue(req.query.endDate);
  const where: { [Op.gte]?: string; [Op.lt]?: string } = {};
  const validDate = (value: string | undefined): value is string => isValidDate(value);
  const toDatabaseDateTime = (value: string, daysToAdd = 0) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + daysToAdd);
    date.setUTCMinutes(date.getUTCMinutes() - utcOffsetMinutes);
    return `${date.toISOString().slice(0, 10)} ${date.toISOString().slice(11, 19)}`;
  };
  if (validDate(start)) where[Op.gte] = toDatabaseDateTime(start);
  if (validDate(end)) where[Op.lt] = toDatabaseDateTime(end, 1);
  return Reflect.ownKeys(where).length ? { [field]: where } : {};
}

function isValidDate(value: string | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

async function queryExecutionKlines(
  req: NextApiRequest,
  offset: number,
  limit: number,
  options: { taskId?: string; executionId?: number; legacyEstimate?: boolean },
): Promise<{ rows: Array<Record<string, unknown>>; total: number }> {
  const replacements: Record<string, string | number> = {};
  const conditions = ['1 = 1'];
  if (options.executionId !== undefined) {
    conditions.push('e.id = :executionId');
    replacements.executionId = options.executionId;
  }
  if (options.taskId) {
    conditions.push('e.task_id = :taskId');
    replacements.taskId = options.taskId;
    if (options.executionId === undefined && !options.legacyEstimate) {
      conditions.push(`e.id = (
        SELECT MAX(snapshot_execution.id)
        FROM stock_kline_task_executions snapshot_link
        INNER JOIN task_executions snapshot_execution ON snapshot_execution.id = snapshot_link.execution_id
        WHERE snapshot_link.kline_id = k.id AND snapshot_execution.task_id = :taskId
      )`);
    }
  }

  const market = queryValue(req.query.market);
  const interval = queryValue(req.query.interval);
  const stock = queryValue(req.query.stock);
  if (market && market !== 'ALL' && marketValues.has(market)) {
    conditions.push('k.market_type = :market');
    replacements.market = market;
  }
  if (interval && intervalValues.has(interval)) {
    conditions.push('k.interval_code = :interval');
    replacements.interval = interval;
  }
  if (stock) {
    conditions.push('k.stock_code = :stockCode');
    replacements.stockCode = stock.slice(0, 32);
  }
  const start = queryValue(req.query.startDate);
  const end = queryValue(req.query.endDate);
  if (isValidDate(start)) {
    const databaseStart = serializeKlineDateTime(`${start} 00:00:00`);
    if (databaseStart) {
      conditions.push('k.bar_time >= :startDate');
      replacements.startDate = databaseStart;
    }
  }
  if (isValidDate(end)) {
    const exclusiveEnd = new Date(`${end}T00:00:00.000Z`);
    exclusiveEnd.setUTCDate(exclusiveEnd.getUTCDate() + 1);
    const databaseEnd = serializeKlineDateTime(`${exclusiveEnd.toISOString().slice(0, 10)} 00:00:00`);
    if (databaseEnd) {
      conditions.push('k.bar_time < :endDateExclusive');
      replacements.endDateExclusive = databaseEnd;
    }
  }

  const from = options.legacyEstimate
    ? `FROM stock_klines k
       INNER JOIN task_executions e ON ${options.executionId !== undefined ? 'e.id = :executionId' : 'e.task_id = :taskId'}
       INNER JOIN stock_task_results s ON s.execution_id = e.id
         AND s.stock_code = k.stock_code AND s.market_type = k.market_type AND s.interval_code = k.interval_code
       LEFT JOIN stock_kline_task_executions link ON link.execution_id = e.id AND link.kline_id = k.id`
    : `FROM stock_klines k
       INNER JOIN stock_kline_task_executions link ON link.kline_id = k.id
       INNER JOIN task_executions e ON e.id = link.execution_id`;
  if (options.legacyEstimate) {
    conditions.push('link.kline_id IS NULL');
    conditions.push('k.fetched_at >= e.started_at');
    conditions.push('k.fetched_at <= COALESCE(e.finished_at, CURRENT_TIMESTAMP(3))');
  }

  const where = conditions.join(' AND ');
  const snapshotConditions = ['snapshot_link.kline_id = k.id'];
  if (options.executionId !== undefined) snapshotConditions.push('snapshot_execution.id = :executionId');
  if (options.taskId) snapshotConditions.push('snapshot_execution.task_id = :taskId');
  const snapshotSubquery = (column: 'raw_bar' | 'normalized_bar', alias: string) => `(
    SELECT snapshot_link.${column}
    FROM stock_kline_task_executions snapshot_link
    INNER JOIN task_executions snapshot_execution ON snapshot_execution.id = snapshot_link.execution_id
    WHERE ${snapshotConditions.join(' AND ')}
    ORDER BY snapshot_execution.started_at DESC, snapshot_execution.id DESC
    LIMIT 1
  ) AS ${alias}`;
  const executionSnapshot = options.legacyEstimate
    ? 'NULL AS execution_raw_bar, NULL AS execution_bar'
    : `${snapshotSubquery('raw_bar', 'execution_raw_bar')}, ${snapshotSubquery('normalized_bar', 'execution_bar')}`;
  const countRows = await sequelize.query<{ total: number | string }>(
    `SELECT COUNT(DISTINCT k.id) AS total ${from} WHERE ${where}`,
    { type: QueryTypes.SELECT, replacements },
  );
  const rows = await sequelize.query<Record<string, unknown>>(
    `SELECT ${options.legacyEstimate ? 'DISTINCT ' : ''}k.*, ${executionSnapshot} ${from} WHERE ${where} ORDER BY k.bar_time DESC LIMIT :limit OFFSET :offset`,
    { type: QueryTypes.SELECT, replacements: { ...replacements, limit, offset } },
  );
  return { rows, total: Number(countRows[0]?.total ?? 0) };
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
  if (market && market !== 'ALL' && marketValues.has(market)) where.market_type = market;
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
    const [executionCount, stockCount, klineCount, researchCount, newsCount, recentRuns, statusGroups] = await Promise.all([
      TaskExecution.count(),
      StockTaskResult.count(),
      StockKline.count(),
      ExternalDataRecord.count({ where: { provider: 'BAOGAO' } }),
      ExternalDataRecord.count({ where: { provider: 'REUTERS' } }),
      TaskExecution.findAll({ order: [['started_at', 'DESC']], limit: 8 }),
      sequelize.query<{ status: string; count: number }>(
        'SELECT status, COUNT(*) AS count FROM task_executions WHERE started_at >= DATE_SUB(NOW(), INTERVAL 7 DAY) GROUP BY status',
        { type: QueryTypes.SELECT },
      ),
    ]);
    return {
      totals: { executions: executionCount, stockResults: stockCount, klines: klineCount, researchRecords: researchCount, newsRecords: newsCount },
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
    const where = getFilters(req, 'created_at', { includeTaskType: false, categoryField: 'pool_categories' });
    const taskType = queryValue(req.query.taskType);
    where.task_type = taskType || { [Op.in]: [...stockResultTaskTypes] };
    const result = await StockTaskResult.findAndCountAll({
      where,
      order: [['created_at', 'DESC']],
      limit: cappedLimit,
      offset,
    });
    return { rows: result.rows, total: result.count };
  }
  if (view === 'external') {
    const provider = queryValue(req.query.provider);
    const category = queryValue(req.query.category);
    const where: Record<string, unknown> = {};
    if (provider === 'REUTERS') {
      const shanghaiUtcOffsetMinutes = 8 * 60;
      const publishedDateRange = dateRange(req, 'published_at', shanghaiUtcOffsetMinutes);
      if (Reflect.ownKeys(publishedDateRange).length) {
        const createdDateRange = dateRange(req, 'created_at', shanghaiUtcOffsetMinutes);
        Object.assign(where, {
          [Op.or]: [
            publishedDateRange,
            { [Op.and]: [{ published_at: null }, createdDateRange] },
          ],
        });
      }
    } else {
      Object.assign(where, dateRange(req, 'created_at'));
    }
    const text = queryValue(req.query.stock);
    if (provider) where.provider = provider.slice(0, 32);
    if (category) where.category = category.slice(0, 64);
    if (text) where.title = { [Op.like]: `%${text.slice(0, 120)}%` };
    const result = await ExternalDataRecord.findAndCountAll({ where, order: [['last_seen_at', 'DESC']], limit: cappedLimit, offset });
    return { rows: result.rows, total: result.count };
  }
  if (view === 'klines') {
    const taskId = queryValue(req.query.taskId)?.slice(0, 128);
    const executionIdText = queryValue(req.query.executionId);
    if (taskId || executionIdText) {
      const executionId = executionIdText ? Number(executionIdText) : undefined;
      if (executionIdText && (!Number.isSafeInteger(executionId) || (executionId ?? 0) <= 0)) {
        return { rows: [], total: 0, associationMode: 'exact' as const };
      }
      const queryOptions = { taskId, executionId };
      const exact = await queryExecutionKlines(req, offset, cappedLimit, queryOptions);
      if (exact.total > 0 || !queryValue(req.query.stock)) {
        return { ...exact, associationMode: 'exact' as const };
      }
      const legacy = await queryExecutionKlines(req, offset, cappedLimit, { ...queryOptions, legacyEstimate: true });
      return { ...legacy, associationMode: legacy.total > 0 ? 'legacy-estimated' as const : 'exact' as const };
    }

    const where: Record<string, unknown> = { ...dateRange(req, 'bar_time') };
    const market = queryValue(req.query.market);
    const interval = queryValue(req.query.interval);
    const stock = queryValue(req.query.stock);
    if (market && market !== 'ALL' && marketValues.has(market)) where.market_type = market;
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
  const stockTaskType = queryValue(req.query.taskType);
  if (view === 'stocks' && stockTaskType && !stockResultTaskTypes.has(stockTaskType)) {
    return res.status(400).json({ success: false, error: '股票数据仅支持 RSI、回测和主涨段任务类型' });
  }
  try {
    const result = await listView(req, view, page, limit, exportCsv);
    if (exportCsv && 'rows' in result && Array.isArray(result.rows)) {
      const rows = result.rows.map((row) => {
        const model = row as unknown as { get?: (options: { plain: boolean }) => Record<string, unknown> };
        return model.get ? model.get({ plain: true }) : row as Record<string, unknown>;
      });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="stock-watch-${view}.csv"`);
      return res.status(200).send(toCsv(rows));
    }
    if ('rows' in result && Array.isArray(result.rows)) {
      const total = Number(result.total ?? 0);
      return res.status(200).json({
        success: true,
        view,
        rows: result.rows,
        associationMode: 'associationMode' in result ? result.associationMode : undefined,
        pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
      });
    }
    return res.status(200).json({ success: true, view, data: result });
  } catch (error) {
    console.error(`[data-center] ${view} query failed:`, error instanceof Error ? error.message : String(error));
    return res.status(503).json({ success: false, error: '数据中心暂不可用；请确认数据库迁移已执行' });
  }
}
