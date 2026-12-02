/** Invalid settings fall back to safe defaults rather than breaking other tasks. */
const warned = new Set<string>();
function integerSetting(key: string, fallback: number, min: number, max: number): number {
  const raw = process.env[key];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (/^\d+$/.test(raw.trim()) && Number.isSafeInteger(value) && value >= min && value <= max) return value;
  if (!warned.has(key)) {
    warned.add(key);
    console.warn(`[eastmoney] Invalid ${key}; using default ${fallback}.`);
  }
  return fallback;
}

export function getEastmoneyBrowserSettings() {
  return {
    idleMs: integerSetting('EASTMONEY_BROWSER_IDLE_MS', 15_000, 0, 3_600_000),
    pageConcurrency: integerSetting('EASTMONEY_BROWSER_PAGE_CONCURRENCY', 1, 1, 8),
    queueTimeoutMs: integerSetting('EASTMONEY_BROWSER_QUEUE_TIMEOUT_MS', 300_000, 1_000, 3_600_000),
  };
}

export function getEastmoneyStockBatchSize(): number {
  return integerSetting('EASTMONEY_STOCK_BATCH_SIZE', 8, 1, 50);
}
