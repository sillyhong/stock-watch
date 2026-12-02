import { EASTMONEY_SETTINGS_DEFAULTS, validateEastmoneySettings, type EastmoneySettings } from '@/config/eastmoneySettings';
import { getPlatformConfigValue, setPlatformConfigValue } from '@/services/platformConfigService';

const PLATFORM = 'stock_watch';
const KEY = 'eastmoney_collection';
const CACHE_MS = 5_000;
type Cache = { value: EastmoneySettings; checkedAt: number; pending: Promise<EastmoneySettings> | null; warningAt: number; version: number };
type ConfigGlobal = typeof globalThis & { __stockWatchEastmoneySettings?: Cache };
const root = globalThis as ConfigGlobal;
const state = root.__stockWatchEastmoneySettings ?? { value: { ...EASTMONEY_SETTINGS_DEFAULTS }, checkedAt: 0, pending: null, warningAt: 0, version: 0 };
root.__stockWatchEastmoneySettings = state;

function parseStored(value: string | null): EastmoneySettings {
  if (value === null) return { ...EASTMONEY_SETTINGS_DEFAULTS };
  const parsed = validateEastmoneySettings(JSON.parse(value));
  if (!parsed) throw new Error('Invalid stored Eastmoney settings');
  return parsed;
}

export function getEastmoneyBrowserSettings() { return state.value; }
export function getEastmoneyStockBatchSize(): number { return state.value.stockBatchSize; }

/** Load at most once per five seconds; concurrent callers share one database read. */
export async function refreshEastmoneySettings(): Promise<EastmoneySettings> {
  if (state.pending) return state.pending;
  if (Date.now() - state.checkedAt < CACHE_MS) return state.value;
  const version = state.version;
  const pending = (async () => {
    try {
      const value = parseStored(await getPlatformConfigValue(PLATFORM, KEY));
      if (version === state.version) state.value = value;
    } catch {
      if (Date.now() - state.warningAt > 60_000) { state.warningAt = Date.now(); console.warn('[eastmoney] Configuration unavailable; using last known settings.'); }
    }
    if (version === state.version) state.checkedAt = Date.now();
    return state.value;
  })();
  state.pending = pending;
  try { return await pending; } finally { if (state.pending === pending) state.pending = null; }
}

/** Admin reads do not hide database errors or invalid stored data. */
export async function readEastmoneySettings(): Promise<{ settings: EastmoneySettings; configured: boolean }> {
  const value = await getPlatformConfigValue(PLATFORM, KEY);
  return { settings: parseStored(value), configured: value !== null };
}

export async function saveEastmoneySettings(input: EastmoneySettings): Promise<void> {
  const value = validateEastmoneySettings(input);
  if (!value) throw new Error('Invalid Eastmoney settings');
  await setPlatformConfigValue(PLATFORM, KEY, JSON.stringify(value));
  state.version++;
  state.value = value;
  state.checkedAt = Date.now();
}
