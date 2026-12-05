const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const ts = require('typescript');

function loadTs(relativePath, mocks = {}) {
  const file = path.resolve(__dirname, '../..', relativePath);
  const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
  const mod = new Module(file, module);
  mod.filename = file;
  mod.paths = Module._nodeModulePaths(path.dirname(file));
  mod.require = function (request) {
    return Object.prototype.hasOwnProperty.call(mocks, request) ? mocks[request] : Module.prototype.require.call(this, request);
  };
  mod._compile(js, file);
  return mod.exports;
}

function setupStore() {
  const state = { klines: [], stockResults: [], externalRecords: [], externalRecordOptions: [], executions: [] };
  const execution = {
    id: 27,
    started_at: new Date('2026-12-04T01:00:00Z'),
    update: async values => Object.assign(execution, values),
  };
  const models = {
    ExternalDataRecord: { bulkCreate: async (rows, options) => { state.externalRecords.push(...rows); state.externalRecordOptions.push({ rows, options }); } },
    StockKline: { bulkCreate: async (rows, options) => { state.klines.push({ rows, options }); } },
    StockTaskResult: { bulkCreate: async (rows, options) => { state.stockResults.push({ rows, options }); } },
    TaskExecution: {
      create: async values => { state.executions.push(values); return { id: 27, started_at: values.started_at }; },
      findByPk: async () => execution,
      destroy: async () => 0,
    },
  };
  let context = null;
  const store = loadTs('src/services/taskDataStore.ts', {
    '@/pages/utils/config': { ENABLE_DATABASE_STORAGE: true },
    './models/ExternalDataRecord': { __esModule: true, default: models.ExternalDataRecord },
    './models/StockKline': { __esModule: true, default: models.StockKline },
    './models/StockTaskResult': { __esModule: true, default: models.StockTaskResult },
    './models/TaskExecution': { __esModule: true, default: models.TaskExecution },
    './taskDataContext': { getTaskDataContext: () => context },
  });
  return { store, state, execution, getContext: () => context, setContext: value => { context = value; } };
}

test('records task execution, upserts normalized Eastmoney/Futu bars, and saves every stock result', async () => {
  const { store, state, execution, getContext, setContext } = setupStore();
  const executionId = await store.startTaskExecution({ taskId: 'rsi-watch-15m-a', taskType: 'RSI', marketType: 'A', intervalCode: '15M', requestedCount: 1 });
  assert.equal(executionId, 27);
  const taskContext = { executionId, taskId: 'rsi-watch-15m-a', taskType: 'RSI', marketType: 'A', intervalCode: '15M', sourceByStock: {}, persistenceErrors: [] };
  setContext(taskContext);

  const barsSaved = await store.persistFetchedKlines([{
    requestedStock: '0.300001',
    source: 'futu',
    response: { data: { data: { code: '300001', name: '测试股票', market: 0, klines: ['2026-12-04 09:45,10,11,12,9,1000,11000'] } } },
  }]);
  assert.equal(barsSaved, 1);
  assert.equal(state.klines[0].rows[0].stock_code, '0.300001');
  assert.equal(state.klines[0].rows[0].interval_code, '15M');
  assert.equal(state.klines[0].rows[0].source_provider, 'FUTU');
  assert.deepEqual(getContext().sourceByStock['0.300001'], ['FUTU']);

  const saved = await store.saveStockTaskResults({
    executionId,
    taskId: 'rsi-watch-15m-a',
    taskType: 'RSI',
    marketType: 'A',
    intervalCode: '15M',
    categoriesByCode: { '0.300001': ['cpo'] },
    rows: [{ stockCode: '300001', stockName: '测试股票', sourceProvider: 'FUTU', indicators: { rsi: 35 }, signal: null }],
  });
  assert.equal(saved, 1);
  assert.equal(state.stockResults[0].rows[0].stock_code, '0.300001');
  assert.deepEqual(state.stockResults[0].rows[0].pool_categories, ['cpo']);
  assert.equal(state.stockResults[0].rows[0].signal, null);

  taskContext.persistenceErrors.push('test persistence failure');
  await store.finishTaskExecution({ executionId, status: 'SUCCESS', successCount: 1, resultCount: 1, persistenceErrors: taskContext.persistenceErrors });
  assert.equal(execution.status, 'PARTIAL');
  assert.equal(execution.failure_count, 1);
  assert.match(execution.error_summary, /test persistence failure/);
  assert.ok(execution.finished_at instanceof Date);
});

test('normalizes direct Futu data.list bars and aligns their stock code with saved task results', async () => {
  const { store, state, setContext, getContext } = setupStore();
  const executionId = await store.startTaskExecution({ taskId: 'rsi-watch-5m-us', taskType: 'RSI', marketType: 'US', intervalCode: '5M', requestedCount: 1 });
  const categoriesByCode = { '105.AAPL': ['market:US/technology'] };
  setContext({
    executionId,
    taskId: 'rsi-watch-5m-us',
    taskType: 'RSI',
    marketType: 'US',
    intervalCode: '5M',
    categoriesByCode,
    sourceByStock: {},
    persistenceErrors: [],
  });

  const savedBars = await store.persistFetchedKlines([{
    kind: 'stock-fetch-result',
    requestedStock: { stockCode: 'AAPL', name: 'Apple', stockId: '9001', quoteToken: 'fixture' },
    source: 'futu',
    response: { data: { stockId: '9001', list: [{
      time: Date.UTC(2026, 11, 5, 1, 30) / 1000,
      open: 100, cc_price: 101, high: 102, low: 99, volume: 1000, turnover: 101000,
      amplitude: 3, change: 1, ratio: 1, turnoverRate: 0.5,
    }, {
      time: Date.UTC(2026, 11, 5, 1, 35) / 1000,
      open: 101, cc_price: 102, high: 103, low: 100,
    }, null, { time: null }, { time: '' }] } },
  }]);

  await store.saveStockTaskResults({
    executionId,
    taskId: 'rsi-watch-5m-us',
    taskType: 'RSI',
    marketType: 'US',
    intervalCode: '5M',
    categoriesByCode,
    rows: [{ stockCode: 'AAPL', stockName: 'Apple', sourceProvider: 'FUTU', indicators: { rsi: 42 } }],
  });

  assert.equal(savedBars, 2);
  const kline = state.klines[0].rows[0];
  const partialKline = state.klines[0].rows[1];
  const result = state.stockResults[0].rows[0];
  assert.equal(kline.stock_code, '105.AAPL');
  assert.equal(kline.stock_code, result.stock_code);
  assert.equal(kline.market_type, 'US');
  assert.equal(kline.stock_name, 'Apple');
  assert.equal(kline.interval_code, '5M');
  assert.equal(kline.source_provider, 'FUTU');
  assert.equal(kline.close_price, 101);
  assert.equal(partialKline.volume, null, 'missing volume should persist as NULL, not drop the bar');
  assert.equal(partialKline.amount, null, 'missing turnover should persist as NULL, not drop the bar');
  assert.match(getContext().persistenceErrors[0], /3 invalid bars skipped/);
});

test('normalizes direct Futu daily k/o/c/h/l/v/t bars into the day interval', async () => {
  const { store, state, setContext } = setupStore();
  const executionId = await store.startTaskExecution({ taskId: 'day-rsi-watch-us', taskType: 'RSI', marketType: 'US', intervalCode: 'DAY', requestedCount: 1 });
  setContext({
    executionId, taskId: 'day-rsi-watch-us', taskType: 'RSI', marketType: 'US', intervalCode: 'DAY',
    categoriesByCode: { '105.AAPL': ['market:US/technology'] }, sourceByStock: {}, persistenceErrors: [],
  });

  const saved = await store.persistFetchedKlines([{
    kind: 'stock-fetch-result',
    requestedStock: { stockCode: '105.AAPL', name: 'Apple', stockId: '9001', quoteToken: 'fixture' },
    source: 'futu',
    response: { data: { stockId: '9001', list: [{
      k: Date.UTC(2026, 11, 4) / 1000, o: '10', c: '11', h: '12', l: '9', v: '100', t: '1100', lc: '1', r: '0.1',
    }] } },
  }]);

  assert.equal(saved, 1);
  const row = state.klines[0].rows[0];
  assert.equal(row.stock_code, '105.AAPL');
  assert.equal(row.interval_code, 'DAY');
  assert.equal(row.open_price, 10);
  assert.equal(row.close_price, 11);
  assert.equal(row.volume, 100);
  assert.equal(row.amount, 1100);
});

test('deduplicates external records by provider/business key and keeps storage errors non-fatal', async () => {
  const { store, state } = setupStore();
  await store.saveExternalDataRecords({ executionId: 27, records: [{ provider: 'REUTERS', dataType: 'NEWS', category: 'US', businessKey: 'story-1', title: 'News', payload: { id: 'story-1' } }] });
  assert.equal(state.externalRecords.length, 1);
  assert.match(state.externalRecords[0].business_key, /^[a-f0-9]{64}$/);

  const errors = [];
  const oldError = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  try {
    state.externalRecords.length = 0;
    const failedStore = loadTs('src/services/taskDataStore.ts', {
      '@/pages/utils/config': { ENABLE_DATABASE_STORAGE: true },
      './models/ExternalDataRecord': { __esModule: true, default: { bulkCreate: async () => { throw new Error('db unavailable'); } } },
      './models/StockKline': { __esModule: true, default: {} },
      './models/StockTaskResult': { __esModule: true, default: {} },
      './models/TaskExecution': { __esModule: true, default: {} },
      './taskDataContext': { getTaskDataContext: () => null },
    });
    await assert.doesNotReject(failedStore.saveExternalDataRecords({ executionId: null, records: [{ provider: 'REUTERS', dataType: 'NEWS', businessKey: 'story-2', title: 'News', payload: {} }] }));
    assert.match(errors[0], /task continues without retry/);
  } finally {
    console.error = oldError;
  }
});

test('Reuters English fallback does not overwrite an existing translated payload', async () => {
  const { store, state } = setupStore();
  await store.saveExternalDataRecords({ executionId: 27, records: [
    { provider: 'REUTERS', dataType: 'NEWS', businessKey: 'translated', title: 'Headline', payload: { title: 'Headline', translatedTitle: '中文标题' } },
    { provider: 'REUTERS', dataType: 'NEWS', businessKey: 'fallback', title: 'Other headline', payload: { title: 'Other headline', translatedTitle: null } },
  ] });

  const translated = state.externalRecordOptions.find(batch => batch.rows.some(row => row.title === 'Headline'));
  const fallback = state.externalRecordOptions.find(batch => batch.rows.some(row => row.title === 'Other headline'));
  assert.ok(translated.options.updateOnDuplicate.includes('payload'));
  assert.ok(!fallback.options.updateOnDuplicate.includes('payload'));
});
