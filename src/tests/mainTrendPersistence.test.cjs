const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const ts = require('typescript');

function loadProcessor() {
  const file = path.resolve(__dirname, '../pages/utils/mainTrendProcessor.ts');
  const fixtureConfig = {
    name: 'fixture',
    macd: { description: 'MACD', klt: 15, lmt: 100, fqt: 1 },
    ma: { description: 'MA', period: 20, klt: 15, lmt: 100, fqt: 1 },
    boll: { description: 'BOLL', klt: 15, lmt: 100, fqt: 1 },
  };
  const axios = {
    get: async () => { throw new Error('fixture upstream failure'); },
    isAxiosError: () => false,
  };
  const mocks = {
    axios: { __esModule: true, default: axios },
    './formatKlines': { formatKlinesData: (data) => ({ full_klines: data.klines || [] }) },
    '@/modules/tools/indicator/old': { GetConvert: () => [] },
    './mainTrendConfig': {
      DEFAULT_MAIN_TREND_CONFIG: { A: fixtureConfig },
      getMAIndexByPeriod: () => 1,
      getKlineTypeDescription: () => '15 minutes',
    },
    './header': { getRandomUserAgent: () => 'fixture-agent', getRandomUserToken: () => 'fixture-token', randomDelay: async () => {} },
    './config': { calculateChipConcentrationDetails: () => ({}) },
    '../data/astock/beijiaosuo': { a_beijiaosuo_cn: [] },
    '../interface': { EStockType: { A: 'A' } },
    '@/services/futuQuoteService': { fetchFutuKlines: async () => ({}), futuFallbackEnabled: () => false },
    '@/services/eastmoneyBrowser': { withEastmoneyBrowser: async () => ({}) },
    '@/services/eastmoneyConfig': { getEastmoneyStockBatchSize: () => 10, refreshEastmoneySettings: async () => {} },
    '@/services/taskDataStore': { intervalForKlt: () => '15M', persistFetchedKlines: async () => 0 },
  };
  const originalLoad = Module._load;
  const loaded = new Module(file, module);
  loaded.filename = file;
  loaded.paths = Module._nodeModulePaths(path.dirname(file));
  Module._load = function (request, parent, isMain) {
    if (Object.prototype.hasOwnProperty.call(mocks, request)) return mocks[request];
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    }).outputText;
    loaded._compile(output, file);
  } finally {
    Module._load = originalLoad;
  }
  return { detectMainTrendBatch: loaded.exports.detectMainTrendBatch, fixtureConfig };
}

test('main trend upstream errors are persisted as failed per-stock results, not no-signal success', async () => {
  const previousCookie = process.env.EASTMONEY_COOKIE;
  process.env.EASTMONEY_COOKIE = 'fixture-cookie';
  try {
    const { detectMainTrendBatch, fixtureConfig } = loadProcessor();
    let analyzed;
    const matches = await detectMainTrendBatch([{ code: '0.300001', name: 'Fixture' }], fixtureConfig, async (rows) => { analyzed = rows; });

    assert.deepEqual(matches, []);
    assert.equal(analyzed.length, 1);
    assert.equal(analyzed[0].analysisStatus, 'FAILED');
    assert.match(analyzed[0].analysisError, /fixture upstream failure/);
  } finally {
    if (previousCookie === undefined) delete process.env.EASTMONEY_COOKIE;
    else process.env.EASTMONEY_COOKIE = previousCookie;
  }
});
