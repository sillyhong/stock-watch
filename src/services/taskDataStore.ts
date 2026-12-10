import { createHash } from 'node:crypto';
import dayjs from 'dayjs';
import { col, fn, Op } from 'sequelize';
import { ENABLE_DATABASE_STORAGE } from '@/pages/utils/config';
import ExternalDataRecord, { type ExternalDataRecordAttributes } from './models/ExternalDataRecord';
import StockKline from './models/StockKline';
import StockKlineTaskExecution from './models/StockKlineTaskExecution';
import StockTaskResult from './models/StockTaskResult';
import TaskExecution from './models/TaskExecution';
import { getTaskDataContext } from './taskDataContext';

const ENABLE_KLINE_EXECUTION_SNAPSHOT_WRITES = false;

export type ExecutionStatus = 'SUCCESS' | 'PARTIAL' | 'FAILED';
export type TaskType = 'RSI' | 'BACKTREND' | 'MAIN_TREND' | 'REUTERS' | 'RESEARCH_REPORT' | 'MAINTENANCE';

export interface StartExecutionInput {
  taskId: string;
  taskType: TaskType;
  marketType: string;
  intervalCode: string;
  triggerType?: 'scheduled' | 'manual' | 'api';
  poolSources?: string[];
  poolVersion?: number;
  requestedCount?: number;
}

export interface StockResultInput {
  stockCode: string;
  stockName: string;
  barTime?: string | null;
  price?: number | null;
  sourceProvider: string;
  sourceStatus?: string;
  indicators?: Record<string, unknown>;
  signal?: string | null;
  resultData?: Record<string, unknown>;
}

export interface ExternalRecordInput {
  provider: string;
  dataType: string;
  category?: string;
  businessKey: string;
  title: string;
  publishedAt?: Date | string | null;
  payload: Record<string, unknown>;
}

type StockFetchEnvelope = {
  requestedStock?: string | { stockCode?: string; name?: string };
  response?: unknown;
  source?: string;
};

type StockPayload = {
  code?: string;
  name?: string;
  market?: number;
  klines?: string[];
  list?: unknown[];
  rawBars?: unknown[];
  rawFormat?: string;
  rawKlines?: unknown[];
  rawKlineFormat?: string;
  normalizationErrors?: string[];
};

type DirectFutuBar = {
  time?: number | string;
  k?: number | string;
  open?: number | string;
  o?: number | string;
  cc_price?: number | string;
  c?: number | string;
  close?: number | string;
  high?: number | string;
  h?: number | string;
  low?: number | string;
  l?: number | string;
  volume?: number | string;
  v?: number | string;
  turnover?: number | string;
  t?: number | string;
  amplitude?: number | string;
  change?: number | string;
  lc?: number | string;
  ratio?: number | string;
  r?: number | string;
  turnoverRate?: number | string;
};

function writeFailure(operation: string, error: unknown, context = getTaskDataContext(), failureCount = 1): void {
  const message = error instanceof Error ? error.message : String(error);
  context?.persistenceErrors?.push(`${operation}: ${message.slice(0, 240)}`);
  if (context?.persistenceFailureCount) context.persistenceFailureCount.count += failureCount;
  console.error(`[task-data] ${operation} failed; task continues without retry: ${message.slice(0, 240)}`);
}

function buildExecutionErrorSummary(primary?: string | null, persistenceErrors: string[] = []): string | null {
  const lines = [primary, ...persistenceErrors]
    .filter((value): value is string => Boolean(value))
    .flatMap((value) => value.split('\n').filter(Boolean));
  const emailLines = lines.filter((line) => /Email send failed:/i.test(line));
  const klineLines = lines.filter((line) => / kline normalization:/i.test(line));
  const otherLines = lines.filter((line) => !/Email send failed:| kline normalization:/i.test(line));
  let summary = '';
  const appendLines = (items: string[], perLineLimit: number) => {
    for (const line of items) {
      const remaining = 4000 - summary.length - (summary ? 1 : 0);
      if (remaining <= 0) return;
      const lineLimit = Math.min(remaining, perLineLimit);
      const content = line.length > lineLimit
        ? `${line.slice(0, Math.max(0, lineLimit - 1))}…`
        : line;
      summary += `${summary ? '\n' : ''}${content}`;
    }
  };
  appendLines(emailLines, 1200);
  appendLines(klineLines, 1400);
  appendLines(otherLines, 4000);
  return summary || null;
}

export async function startTaskExecution(input: StartExecutionInput): Promise<number | null> {
  if (!ENABLE_DATABASE_STORAGE) return null;
  try {
    const now = new Date();
    const row = await TaskExecution.create({
      task_id: input.taskId,
      task_type: input.taskType,
      market_type: input.marketType,
      interval_code: input.intervalCode,
      trigger_type: input.triggerType ?? 'scheduled',
      status: 'RUNNING',
      pool_sources: input.poolSources ?? null,
      pool_version: input.poolVersion ?? null,
      requested_count: input.requestedCount ?? 0,
      started_at: now,
      created_at: now,
    });
    return Number(row.id);
  } catch (error) {
    writeFailure(`${input.taskId} execution start`, error);
    return null;
  }
}

export type FinishExecutionResult =
  | { persisted: true; storageEnabled: true }
  | { persisted: false; storageEnabled: false; reason: 'storage_disabled' }
  | {
    persisted: false;
    storageEnabled: true;
    reason: 'missing_execution_id' | 'record_not_found' | 'update_failed';
    error?: string;
  };

export async function finishTaskExecution(input: {
  executionId: number | null;
  status: ExecutionStatus;
  successCount?: number;
  failureCount?: number;
  resultCount?: number;
  sourceSummary?: Record<string, unknown>;
  errorSummary?: string | null;
  emailSent?: boolean;
  persistenceErrors?: string[];
  persistenceFailureCount?: number;
}): Promise<FinishExecutionResult> {
  if (!ENABLE_DATABASE_STORAGE) return { persisted: false, storageEnabled: false, reason: 'storage_disabled' };
  if (!input.executionId) return { persisted: false, storageEnabled: true, reason: 'missing_execution_id' };
  try {
    const finishedAt = new Date();
    const execution = await TaskExecution.findByPk(input.executionId);
    if (!execution) return { persisted: false, storageEnabled: true, reason: 'record_not_found' };
    const persistenceErrors = input.persistenceErrors ?? [];
    const errorSummary = buildExecutionErrorSummary(input.errorSummary, persistenceErrors);
    for (const error of persistenceErrors) {
      if (error.includes(' kline normalization:')) console.error(`[task-data] ${error}`);
    }
    const [updatedCount] = await TaskExecution.update({
      status: input.status === 'SUCCESS' && persistenceErrors.length ? 'PARTIAL' : input.status,
      success_count: input.successCount ?? 0,
      failure_count: (input.failureCount ?? 0) + (input.persistenceFailureCount ?? persistenceErrors.length),
      result_count: input.resultCount ?? 0,
      source_summary: input.sourceSummary ?? null,
      error_summary: errorSummary,
      email_sent: input.emailSent ?? false,
      finished_at: finishedAt,
      duration_ms: Math.max(0, finishedAt.getTime() - execution.started_at.getTime()),
    }, { where: { id: input.executionId } });
    if (updatedCount === 0) return { persisted: false, storageEnabled: true, reason: 'record_not_found' };
    return { persisted: true, storageEnabled: true };
  } catch (error) {
    writeFailure(`execution ${input.executionId} completion`, error);
    return {
      persisted: false,
      storageEnabled: true,
      reason: 'update_failed',
      error: error instanceof Error ? error.message.slice(0, 240) : String(error).slice(0, 240),
    };
  }
}

function normalizeMarket(value: unknown, fallback: string): string {
  if (fallback) return fallback;
  const market = Number(value);
  if (market === 116) return 'HK';
  if ([105, 106, 107].includes(market)) return 'US';
  if ([0, 1].includes(market)) return 'A';
  return 'ALL';
}

function unwrapStockPayload(value: unknown): StockPayload | null {
  if (!value || typeof value !== 'object') return null;
  const root = value as { data?: unknown };
  const data = root.data && typeof root.data === 'object'
    ? (root.data as { data?: unknown }).data ?? root.data
    : value;
  if (!data || typeof data !== 'object') return null;
  const payload = data as StockPayload;
  const hasDirectFutuList = (!Array.isArray(payload.klines) || payload.klines.length === 0)
    && Array.isArray(payload.list);
  const providedRawBars = Array.isArray(payload.rawKlines) ? payload.rawKlines : undefined;
  payload.rawBars = providedRawBars ?? (hasDirectFutuList ? [] : payload.klines ?? []);
  payload.rawFormat = payload.rawKlineFormat ?? (hasDirectFutuList ? 'futu-list' : 'kline-line');
  if ((!Array.isArray(payload.klines) || payload.klines.length === 0) && Array.isArray(payload.list)) {
    const normalizationErrors: string[] = [];
    const normalizedBars: string[] = [];
    const validRawBars: unknown[] = [];
    payload.list.forEach((item, index) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        normalizationErrors.push(`list[${index}] is not an object`);
        return;
      }
      const bar = item as DirectFutuBar;
      const rawTime = bar.time ?? bar.k;
      if (rawTime === null || rawTime === undefined || (typeof rawTime === 'string' && rawTime.trim() === '')) {
        normalizationErrors.push(`list[${index}] has missing time`);
        return;
      }
      const time = Number(rawTime);
      if (!Number.isFinite(time) || time <= 0) {
        normalizationErrors.push(`list[${index}] has invalid time`);
        return;
      }
      const timestamp = String(rawTime).length === 10 ? time * 1000 : time;
      const date = dayjs(timestamp);
      if (!date.isValid()) {
        normalizationErrors.push(`list[${index}] has out-of-range time`);
        return;
      }
      normalizedBars.push([
        date.format('YYYY-MM-DD HH:mm'),
        bar.open ?? bar.o ?? '',
        bar.cc_price ?? bar.c ?? bar.close ?? '',
        bar.high ?? bar.h ?? '',
        bar.low ?? bar.l ?? '',
        bar.volume ?? bar.v ?? '',
        bar.turnover ?? bar.t ?? '',
        bar.amplitude ?? '',
        bar.change ?? bar.lc ?? '',
        bar.ratio ?? bar.r ?? '',
        bar.turnoverRate ?? '',
      ].join(','));
      validRawBars.push(item);
    });
    payload.klines = normalizedBars;
    if (!providedRawBars) payload.rawBars = validRawBars;
    payload.normalizationErrors = normalizationErrors;
  }
  if (!payload.rawBars?.length && Array.isArray(payload.klines)) payload.rawBars = payload.klines;
  return payload;
}

function persistedBarTimeKey(value: unknown): string | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 19).replace('T', ' ');
  }
  return typeof value === 'string' ? normalizeBarTime(value) : null;
}

export function serializeKlineDateTime(value: string): string | null {
  const normalized = normalizeBarTime(value);
  if (!normalized) return null;
  const date = new Date(normalized.replace(' ', 'T'));
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 19).replace('T', ' ');
}

function normalizeBarTime(raw: string): string | null {
  const value = raw.trim().replace('T', ' ');
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? `${value} 00:00:00`
    : /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(value)
      ? `${value}:00`
      : /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(value)
        ? value.slice(0, 19)
        : null;
  if (!normalized) return null;
  const parsed = dayjs(normalized);
  return parsed.isValid() && parsed.format('YYYY-MM-DD HH:mm:ss') === normalized ? normalized : null;
}

function finiteNumber(value: unknown): number | null {
  if (value === null || value === undefined || (typeof value === 'string' && value.trim() === '')) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function barErrorKind(error: string): string {
  if (error.includes('not an object') || error.includes('not a string')) return 'malformed row';
  if (error.includes('missing time')) return 'missing time';
  if (error.includes('invalid time') || error.includes('out-of-range time')) return 'invalid time';
  if (error.includes('expected at least')) return 'insufficient fields';
  if (error.includes('invalid OHLC')) return 'invalid OHLC';
  if (error.includes('invalid volume/amount')) return 'invalid volume/amount';
  return 'invalid bar';
}

export function intervalForKlt(klt: number): string {
  return ({ 5: '5M', 15: '15M', 30: '30M', 60: '60M', 101: 'DAY', 102: 'WEEK', 103: 'MONTH' } as Record<number, string>)[klt] ?? String(klt);
}

export async function persistFetchedKlines(
  results: unknown[],
  options: { interval?: string; marketType?: string } = {},
): Promise<number> {
  const context = getTaskDataContext();
  if (!ENABLE_DATABASE_STORAGE || !context?.executionId || !results.length) return 0;

  const fetchedAt = new Date();
  const records: Array<Record<string, unknown> & { raw_bar: Record<string, unknown>; normalized_bar: Record<string, unknown> }> = [];
  let invalidBarCount = 0;
  const invalidBarKinds = new Map<string, number>();
  const invalidBarSamples: string[] = [];
  for (const item of results) {
    const envelope = item as StockFetchEnvelope | null;
    if (!envelope?.response) continue;
    const stock = unwrapStockPayload(envelope.response);
    if (!Array.isArray(stock?.klines)) continue;
    const invalidBarErrors = [...(stock.normalizationErrors ?? [])];
    const requestedStockCode = typeof envelope.requestedStock === 'string'
      ? envelope.requestedStock
      : envelope.requestedStock?.stockCode;
    const requestedCode = requestedStockCode?.includes('.')
      ? requestedStockCode.split('.').slice(1).join('.')
      : requestedStockCode;
    const qualifiedRequestedCode = requestedStockCode?.includes('.') ? requestedStockCode : '';
    const requestedName = typeof envelope.requestedStock === 'object' ? envelope.requestedStock?.name : undefined;
    const stockCodeCandidate = String(qualifiedRequestedCode || stock.code || requestedCode || '').trim();
    if (!stockCodeCandidate) continue;
    const stockCode = resolvePoolStockCode(stockCodeCandidate, context.categoriesByCode);
    const marketType = normalizeMarket(stock.market, options.marketType ?? context.marketType);
    const sourceProvider = envelope.source === 'futu' ? 'FUTU' : envelope.source === 'eastmoney' ? 'EASTMONEY' : 'UNKNOWN';
    context.sourceByStock ??= {};
    context.sourceByStock[stockCode] = [...new Set([...(context.sourceByStock[stockCode] ?? []), sourceProvider])];

    for (const [lineIndex, line] of stock.klines.entries()) {
      if (typeof line !== 'string') {
        invalidBarErrors.push(`klines[${lineIndex}] is not a string`);
        continue;
      }
      const values = line.split(',');
      if (values.length < 5) {
        invalidBarErrors.push(`klines[${lineIndex}] has ${values.length} fields; expected at least 5`);
        continue;
      }
      const barTime = normalizeBarTime(values[0]);
      if (!barTime) {
        invalidBarErrors.push(`klines[${lineIndex}] has invalid time`);
        continue;
      }
      const prices = values.slice(1, 5).map(finiteNumber);
      if (prices.some((price) => price === null || price <= 0)) {
        invalidBarErrors.push(`klines[${lineIndex}] has invalid OHLC prices`);
        continue;
      }
      const optionalValues = values.slice(5, 7);
      if (optionalValues.some((value) => value.trim() !== '' && finiteNumber(value) === null)) {
        invalidBarErrors.push(`klines[${lineIndex}] has invalid volume/amount; stored as NULL`);
      }
      const row = {
        market_type: marketType,
        stock_code: stockCode,
        stock_name: String(stock.name ?? requestedName ?? ''),
        interval_code: options.interval ?? (/^\d+$/.test(context.intervalCode) ? intervalForKlt(Number(context.intervalCode)) : context.intervalCode),
        bar_time: barTime,
        open_price: prices[0],
        close_price: prices[1],
        high_price: prices[2],
        low_price: prices[3],
        volume: finiteNumber(values[5]),
        amount: finiteNumber(values[6]),
        source_provider: sourceProvider,
        source_status: 'SUCCESS',
        fetched_at: fetchedAt,
        created_at: fetchedAt,
        updated_at: fetchedAt,
      };
      const rawBar = stock.rawBars?.[lineIndex] ?? line;
      records.push({
        ...row,
        normalized_bar: row,
        raw_bar: {
          provider: sourceProvider,
          format: stock.rawFormat ?? 'kline-line',
          value: rawBar,
        },
      });
    }
    invalidBarCount += invalidBarErrors.length;
    for (const error of invalidBarErrors) {
      const kind = barErrorKind(error);
      invalidBarKinds.set(kind, (invalidBarKinds.get(kind) ?? 0) + 1);
      if (invalidBarSamples.length < 4 && !invalidBarSamples.some((sample) => sample.startsWith(`${stockCode}:`))) {
        invalidBarSamples.push(`${stockCode}: ${kind}`);
      }
    }
  }

  if (invalidBarCount) {
    const summary = context.invalidKlineSummary ??= { total: 0, byKind: {}, sampleStocks: [] };
    summary.total += invalidBarCount;
    for (const [kind, count] of invalidBarKinds) summary.byKind[kind] = (summary.byKind[kind] ?? 0) + count;
    for (const sample of invalidBarSamples) {
      const stockCode = sample.slice(0, sample.indexOf(':'));
      if (summary.sampleStocks.length < 4 && !summary.sampleStocks.includes(stockCode)) summary.sampleStocks.push(stockCode);
    }
    const breakdown = Object.entries(summary.byKind).map(([kind, count]) => `${kind}=${count}`).join(', ');
    const errorSummary = `${context.taskId} kline normalization: ${summary.total} invalid bar(s); ${breakdown}; samples: ${summary.sampleStocks.join(', ')}`;
    const errors = context.persistenceErrors ??= [];
    const existingIndex = errors.findIndex((item) => item.startsWith(`${context.taskId} kline normalization:`));
    if (existingIndex >= 0) errors[existingIndex] = errorSummary;
    else errors.push(errorSummary);
    if (context.persistenceFailureCount) context.persistenceFailureCount.count += invalidBarCount;
    if (!summary.logged) {
      summary.logged = true;
      console.error(`[task-data] ${context.taskId} has invalid kline rows; task-level summary will be emitted at completion`);
    }
  }

  if (!records.length) return 0;
  try {
    let saved = 0;
    for (let index = 0; index < records.length; index += 500) {
      const chunk = records.slice(index, index + 500);
      const lookupKeys = chunk.map((row) => ({
        market_type: String(row.market_type),
        stock_code: String(row.stock_code),
        interval_code: String(row.interval_code),
        bar_time: String(row.bar_time),
      }));
      const normalizedChunk = chunk.map(({ raw_bar: _rawBar, normalized_bar: _normalizedBar, ...row }) => row);
      await StockKline.bulkCreate(normalizedChunk as never[], {
        updateOnDuplicate: ['stock_name', 'open_price', 'high_price', 'low_price', 'close_price', 'volume', 'amount', 'source_provider', 'source_status', 'fetched_at', 'updated_at'],
      });
      // Keep canonical bars current; execution-level JSON snapshots are paused to control storage growth.
      if (ENABLE_KLINE_EXECUTION_SNAPSHOT_WRITES) {
        const savedKlines = await StockKline.findAll({
          where: { [Op.or]: lookupKeys },
          attributes: [
            'id', 'market_type', 'stock_code', 'interval_code',
            [fn('DATE_FORMAT', col('bar_time'), '%Y-%m-%d %H:%i:%s'), 'bar_time_key'],
          ],
          raw: true,
        }) as unknown as Array<{ id: number; market_type: string; stock_code: string; interval_code: string; bar_time_key: string | Date }>;
        if (savedKlines.length) {
          const snapshotsByKey = new Map(chunk.map((row) => [
            JSON.stringify([row.market_type, row.stock_code, row.interval_code, serializeKlineDateTime(String(row.bar_time))]),
            { raw_bar: row.raw_bar, normalized_bar: row.normalized_bar },
          ]));
          const links = savedKlines.map((row) => ({
            execution_id: context.executionId as number,
            kline_id: Number(row.id),
            ...snapshotsByKey.get(JSON.stringify([
              row.market_type,
              row.stock_code,
              row.interval_code,
              persistedBarTimeKey(row.bar_time_key),
            ])) ?? { raw_bar: null, normalized_bar: null },
            created_at: fetchedAt,
          }));
          await StockKlineTaskExecution.bulkCreate(links as never[], { updateOnDuplicate: ['raw_bar', 'normalized_bar'] });
        }
      }
      saved += chunk.length;
    }
    return saved;
  } catch (error) {
    writeFailure(`${context.taskId} kline upsert`, error);
    return 0;
  }
}

function matchingPoolCodes(stockCode: string, categoriesByCode?: Record<string, string[]>): string[] {
  if (!categoriesByCode) return [];
  if (categoriesByCode[stockCode]) return [stockCode];
  return Object.keys(categoriesByCode).filter((code) => code.endsWith(`.${stockCode}`));
}

function resolvePoolStockCode(stockCode: string, categoriesByCode?: Record<string, string[]>): string {
  const matches = matchingPoolCodes(stockCode, categoriesByCode);
  return matches.length === 1 ? matches[0] : stockCode;
}

function resolvePoolCategories(stockCode: string, categoriesByCode?: Record<string, string[]>): string[] | undefined {
  const matches = matchingPoolCodes(stockCode, categoriesByCode);
  if (!matches.length) return undefined;
  return [...new Set(matches.flatMap((code) => categoriesByCode?.[code] ?? []))];
}

export async function saveStockTaskResults(input: {
  executionId: number | null;
  taskId: string;
  taskType: TaskType;
  marketType: string;
  intervalCode: string;
  rows: StockResultInput[];
  categoriesByCode?: Record<string, string[]>;
}): Promise<number> {
  if (!ENABLE_DATABASE_STORAGE || !input.rows.length) return 0;
  try {
    const createdAt = new Date();
    const records = input.rows.map((row) => ({
      execution_id: input.executionId,
      task_id: input.taskId,
      task_type: input.taskType,
      market_type: input.marketType,
      interval_code: input.intervalCode,
      stock_code: resolvePoolStockCode(row.stockCode, input.categoriesByCode),
      stock_name: row.stockName,
      pool_categories: resolvePoolCategories(row.stockCode, input.categoriesByCode) ?? null,
      bar_time: row.barTime ?? null,
      price: row.price ?? null,
      source_provider: row.sourceProvider,
      source_status: row.sourceStatus ?? 'SUCCESS',
      analysis_type: input.taskType,
      indicators: row.indicators ?? null,
      signal: row.signal ?? null,
      result_data: row.resultData ?? null,
      created_at: createdAt,
    }));
    for (let index = 0; index < records.length; index += 500) {
      await StockTaskResult.bulkCreate(records.slice(index, index + 500) as never[], { ignoreDuplicates: true });
    }
    return records.length;
  } catch (error) {
    writeFailure(`${input.taskId} stock results`, error);
    return 0;
  }
}

function parsePublishedAt(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export async function saveExternalDataRecords(input: {
  executionId: number | null;
  records: ExternalRecordInput[];
}): Promise<number | null> {
  if (!ENABLE_DATABASE_STORAGE) return null;
  if (!input.records.length) return 0;
  const now = new Date();
  const rows = input.records.map((record) => ({
    provider: record.provider,
    data_type: record.dataType,
    category: record.category ?? '',
    business_key: createHash('sha256').update(record.businessKey).digest('hex'),
    title: record.title.slice(0, 1000),
    published_at: parsePublishedAt(record.publishedAt),
    first_execution_id: input.executionId,
    last_execution_id: input.executionId,
    payload: record.payload,
    first_seen_at: now,
    last_seen_at: now,
    created_at: now,
    updated_at: now,
  }));
  const preserveReutersPayload = (row: typeof rows[number]) => {
    if (row.provider !== 'REUTERS') return false;
    const translatedTitle = (row.payload as { translatedTitle?: unknown }).translatedTitle;
    const sourceTitle = (row.payload as { title?: unknown }).title;
    return typeof translatedTitle !== 'string' || !translatedTitle.trim() || translatedTitle.trim() === String(sourceTitle ?? '').trim();
  };
  try {
    for (const preservePayload of [false, true]) {
      const selectedRows = rows.filter((row) => preserveReutersPayload(row) === preservePayload);
      const updateOnDuplicate: Array<keyof ExternalDataRecordAttributes> = ['data_type', 'category', 'title', 'published_at', 'last_execution_id', 'last_seen_at', 'updated_at'];
      if (!preservePayload) updateOnDuplicate.push('payload');
      for (let index = 0; index < selectedRows.length; index += 500) {
        await ExternalDataRecord.bulkCreate(selectedRows.slice(index, index + 500) as never[], { updateOnDuplicate });
      }
    }
    return rows.length;
  } catch (error) {
    writeFailure('external data upsert', error);
    return 0;
  }
}

export async function cleanupExpiredTaskData(options: {
  executionDays?: number;
  dataDays?: number;
} = {}): Promise<{ executions: number; stockResults: number; klines: number; externalRecords: number }> {
  if (!ENABLE_DATABASE_STORAGE) return { executions: 0, stockResults: 0, klines: 0, externalRecords: 0 };
  const executionDays = Math.max(1, Number(options.executionDays ?? process.env.TASK_EXECUTION_RETENTION_DAYS ?? 180));
  const dataDays = Math.max(1, Number(options.dataDays ?? process.env.STOCK_DATA_RETENTION_DAYS ?? 730));
  const executionCutoff = new Date(Date.now() - executionDays * 86400000);
  const dataCutoff = new Date(Date.now() - dataDays * 86400000);
  const result = { executions: 0, stockResults: 0, klines: 0, externalRecords: 0 };
  try {
    result.executions = await TaskExecution.destroy({ where: { created_at: { [Op.lt]: executionCutoff }, status: { [Op.ne]: 'RUNNING' } } });
    result.stockResults = await StockTaskResult.destroy({ where: { created_at: { [Op.lt]: dataCutoff } } });
    result.klines = await StockKline.destroy({ where: { fetched_at: { [Op.lt]: dataCutoff } } });
    result.externalRecords = await ExternalDataRecord.destroy({ where: { last_seen_at: { [Op.lt]: dataCutoff } } });
  } catch (error) {
    writeFailure('retention cleanup', error);
  }
  return result;
}

export const taskDataModels = { TaskExecution, StockTaskResult, StockKline, StockKlineTaskExecution, ExternalDataRecord };
