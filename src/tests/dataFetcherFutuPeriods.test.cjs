const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const ts = require('typescript');

function loadBatchFetcher(fetchFutuKlines) {
  const file = path.resolve(__dirname, '../pages/utils/dataFetcher.ts');
  const persisted = [];
  const requests = [];
  const mocks = {
    './config': {
      EReqType: { EASY_MONEY: 'EASY_MONEY', FU_TU: 'FU_TU' },
      BATCH_DELAY_RANGE: { min: 0, max: 0 },
      createBatches: (stocks) => [stocks],
      createEastmoneyRequest: async () => { throw new Error('Eastmoney must not be called'); },
      getStockIdentifier: (stock) => stock.stockCode,
      getStockName: (stock) => stock.name,
      getSimplifiedErrorMessage: (error) => ({ type: 'API_ERROR', message: String(error) }),
    },
    './header': {
      ACCEPT_LANGUAGES: ['en'], ACCEPTS: ['application/json'], COOKIES: ['fixture'], REFERERS: ['https://example.test'],
      getRandomUserAgent: () => 'fixture', randomDelay: async () => {}, randomFromArray: (values) => values[0],
      randomIP: () => '127.0.0.1',
    },
    '../interface': {},
    '../interface/futu': {},
    '@/services/futuQuoteService': {
      fetchFutuKlines: async (...args) => { requests.push(args); return fetchFutuKlines(...args); },
      futuFallbackEnabled: () => true,
    },
    '@/services/taskDataStore': {
      intervalForKlt: (klt) => ({ 5: '5M', 15: '15M', 30: '30M', 60: '60M', 101: 'DAY' })[klt],
      persistFetchedKlines: async (rows, options) => { persisted.push({ rows, options }); },
    },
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
    const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    }).outputText;
    loaded._compile(js, file);
  } finally {
    Module._load = originalLoad;
  }
  return { batchFetchStockData: loaded.exports.batchFetchStockData, requests, persisted };
}

test('direct Futu tasks request period-specific K lines and persist normalized data', async (t) => {
  for (const klt of [5, 15, 30, 60, 101]) {
    await t.test(`klt=${klt}`, async () => {
      const data = { market: 105, code: 'AAPL', name: 'Apple', preKPrice: 99, klines: ['2026-12-04 10:00,99,100,101,98,50,5000,3,1,1,0.2'] };
      const fetcher = loadBatchFetcher(async () => data);
      const stock = { stockCode: '105.AAPL', name: 'Apple', stockId: '9001', quoteToken: 'fixture' };
      const result = await fetcher.batchFetchStockData({
        reqType: 'FU_TU', stockLists: [stock], stockType: 'US', klt,
        startFormatDay: '20261201', endFormatDay: '2026-12-05', batchDelayRange: { min: 0, max: 0 },
      });

      assert.equal(fetcher.requests.length, 1);
      assert.deepEqual(fetcher.requests[0], ['105.AAPL', klt, { start: '2026-12-01', end: '2026-12-05' }]);
      assert.equal(result.successfulRequestCount, 1);
      assert.deepEqual(result.results[0].response.data, { ...data, stockId: '9001' });
      assert.equal(result.results[0].source, 'futu');
      assert.equal(fetcher.persisted[0].rows[0], result.results[0]);
      assert.equal(fetcher.persisted[0].options.marketType, 'US');
    });
  }
});
