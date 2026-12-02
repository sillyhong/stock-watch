export type EastmoneySettings = {
  idleMs: number;
  pageConcurrency: number;
  queueTimeoutMs: number;
  stockBatchSize: number;
};

export const EASTMONEY_SETTINGS_DEFAULTS: Readonly<EastmoneySettings> = {
  idleMs: 15_000, pageConcurrency: 1, queueTimeoutMs: 300_000, stockBatchSize: 8,
};
export const EASTMONEY_SETTINGS_LIMITS: Record<keyof EastmoneySettings, { min: number; max: number }> = {
  idleMs: { min: 0, max: 3_600_000 },
  pageConcurrency: { min: 1, max: 8 },
  queueTimeoutMs: { min: 1_000, max: 3_600_000 },
  stockBatchSize: { min: 1, max: 50 },
};

export function validateEastmoneySettings(input: unknown): EastmoneySettings | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const obj = input as Record<string, unknown>;
  const keys = Object.keys(EASTMONEY_SETTINGS_LIMITS) as Array<keyof EastmoneySettings>;
  if (Object.keys(obj).length !== keys.length) return null;
  for (const key of keys) {
    const value = obj[key]; const { min, max } = EASTMONEY_SETTINGS_LIMITS[key];
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) return null;
  }
  return { idleMs: obj.idleMs as number, pageConcurrency: obj.pageConcurrency as number,
    queueTimeoutMs: obj.queueTimeoutMs as number, stockBatchSize: obj.stockBatchSize as number };
}
