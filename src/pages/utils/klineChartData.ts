export type KlineChartPoint = {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  ma5?: number;
  ma10?: number;
  ma20?: number;
};

export function getKlinePriceBounds(points: KlineChartPoint[]): { min: number; max: number } {
  const values = points.flatMap((point) => [
    point.high, point.low, point.open, point.close,
    point.ma5, point.ma10, point.ma20,
  ].filter((value): value is number => value !== undefined));
  return { min: Math.min(...values), max: Math.max(...values) };
}

type RawRow = Record<string, unknown>;

function executionSnapshot(row: RawRow): RawRow | undefined {
  let snapshot = row.execution_bar;
  if (typeof snapshot === 'string') {
    try { snapshot = JSON.parse(snapshot) as unknown; } catch { return undefined; }
  }
  return snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)
    ? snapshot as RawRow
    : undefined;
}

function readField(row: RawRow, snapshot: RawRow | undefined, field: string): unknown {
  return snapshot && Object.prototype.hasOwnProperty.call(snapshot, field) ? snapshot[field] : row[field];
}

function finiteNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? number : undefined;
}

function parseBarTimestamp(time: string): number | undefined {
  const normalized = time.replace(' ', 'T');
  const hasTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized);
  const value = /^\d{4}-\d{2}-\d{2}$/.test(normalized)
    ? `${normalized}T00:00:00+08:00`
    : hasTimezone ? normalized : `${normalized}+08:00`;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : undefined;
}

function shanghaiTimeParts(time: string): Record<string, string> | undefined {
  const timestamp = parseBarTimestamp(time);
  if (timestamp === undefined) return undefined;
  return Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(timestamp).map(({ type, value }) => [type, value]));
}

export function formatKlineTime(time: string, interval: string): string {
  const parts = shanghaiTimeParts(time);
  if (!parts) return time;
  return /M$/i.test(interval)
    ? `${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`
    : `${parts.year}-${parts.month}-${parts.day}`;
}

export function formatKlineDateTime(time: string): string {
  const parts = shanghaiTimeParts(time);
  return parts
    ? `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`
    : time;
}

function movingAverage(bars: KlineChartPoint[], endIndex: number, window: number): number | undefined {
  if (endIndex + 1 < window) return undefined;
  const closes = bars.slice(endIndex - window + 1, endIndex + 1).map((bar) => bar.close);
  return closes.reduce((sum, close) => sum + close, 0) / window;
}

export function buildKlineChartPoints(rows: RawRow[]): KlineChartPoint[] {
  const bars = rows.flatMap((row) => {
    const snapshot = executionSnapshot(row);
    const time = String(readField(row, snapshot, 'bar_time') ?? '').trim();
    const timestamp = parseBarTimestamp(time);
    if (!time || timestamp === undefined) return [];

    const open = finiteNumber(readField(row, snapshot, 'open_price'));
    const high = finiteNumber(readField(row, snapshot, 'high_price'));
    const low = finiteNumber(readField(row, snapshot, 'low_price'));
    const close = finiteNumber(readField(row, snapshot, 'close_price'));
    if (open === undefined || high === undefined || low === undefined || close === undefined) return [];

    return [{
      timestamp,
      point: {
        time,
        open,
        high: Math.max(high, open, close),
        low: Math.min(low, open, close),
        close,
        volume: Math.max(0, finiteNumber(readField(row, snapshot, 'volume')) ?? 0),
      },
    }];
  }).sort((left, right) => left.timestamp - right.timestamp).map(({ point }) => point);

  return bars.map((bar, index) => ({
    ...bar,
    ma5: movingAverage(bars, index, 5),
    ma10: movingAverage(bars, index, 10),
    ma20: movingAverage(bars, index, 20),
  }));
}

export function buildVisibleKlineChartPoints(visibleRows: RawRow[], precedingRows: RawRow[] = []): KlineChartPoint[] {
  const visibleTimes = new Set(buildKlineChartPoints(visibleRows).map((point) => point.time));
  return buildKlineChartPoints([...visibleRows, ...precedingRows]).filter((point) => visibleTimes.has(point.time));
}
