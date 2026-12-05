const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const ts = require('typescript');
const { Op } = require('sequelize');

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

function setupStore({ storageEnabled = true } = {}) {
  const state = { klines: [], klineExecutionLinks: [], stockResults: [], externalRecords: [], externalRecordOptions: [], executions: [] };
  let nextKlineId = 100;
  let missingExecution = false;
  let failExecutionUpdate = false;
  const execution = {
    id: 27,
    started_at: new Date('2026-12-04T01:00:00Z'),
  };
  const models = {
    ExternalDataRecord: { bulkCreate: async (rows, options) => { state.externalRecords.push(...rows); state.externalRecordOptions.push({ rows, options }); } },
    StockKline: {
      bulkCreate: async (rows, options) => {
        const savedRows = rows.map(row => {
          const existing = state.klines.flatMap(chunk => chunk.rows).find(saved =>
            saved.market_type === row.market_type && saved.stock_code === row.stock_code
            && saved.interval_code === row.interval_code && saved.bar_time === row.bar_time);
          if (existing) return Object.assign(existing, row);
          return { ...row, id: nextKlineId++ };
        });
        state.klines.push({ rows: savedRows, options });
      },
      findAll: async ({ where }) => {
        const keys = where[Op.or] ?? [];
        const matches = state.klines.flatMap(chunk => chunk.rows)
          .filter(row => keys.some(key => key.market_type === row.market_type && key.stock_code === row.stock_code && key.interval_code === row.interval_code && key.bar_time === row.bar_time));
        return [...new Map(matches.map(row => [row.id, {
          id: row.id,
          market_type: row.market_type,
          stock_code: row.stock_code,
          interval_code: row.interval_code,
          bar_time_key: new Date(row.bar_time.replace(' ', 'T')),
        }])).values()];
      },
    },
    StockKlineTaskExecution: { bulkCreate: async (rows, options) => {
      for (const row of rows) {
        const existing = state.klineExecutionLinks.find(link => link.execution_id === row.execution_id && link.kline_id === row.kline_id);
        if (existing) Object.assign(existing, row);
        else state.klineExecutionLinks.push(row);
      }
      state.klineExecutionLinkOptions ??= [];
      state.klineExecutionLinkOptions.push(options);
    } },
    StockTaskResult: { bulkCreate: async (rows, options) => { state.stockResults.push({ rows, options }); } },
    TaskExecution: {
      create: async values => { state.executions.push(values); return { id: 27, started_at: values.started_at }; },
      findByPk: async () => missingExecution ? null : execution,
      update: async values => {
        if (failExecutionUpdate) throw new Error('database write rejected');
        if (missingExecution) return [0];
        Object.assign(execution, values);
        return [1];
      },
      destroy: async () => 0,
    },
  };
  let context = null;
  const store = loadTs('src/services/taskDataStore.ts', {
    '@/pages/utils/config': { ENABLE_DATABASE_STORAGE: storageEnabled },
    './models/ExternalDataRecord': { __esModule: true, default: models.ExternalDataRecord },
    './models/StockKline': { __esModule: true, default: models.StockKline },
    './models/StockKlineTaskExecution': { __esModule: true, default: models.StockKlineTaskExecution },
    './models/StockTaskResult': { __esModule: true, default: models.StockTaskResult },
    './models/TaskExecution': { __esModule: true, default: models.TaskExecution },
    './taskDataContext': { getTaskDataContext: () => context },
  });
  return {
    store, state, execution, getContext: () => context, setContext: value => { context = value; },
    setMissingExecution: value => { missingExecution = value; },
    setExecutionUpdateFailure: value => { failExecutionUpdate = value; },
  };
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
  assert.equal(state.klineExecutionLinks[0].execution_id, executionId);
  assert.equal(state.klineExecutionLinks[0].kline_id, state.klines[0].rows[0].id);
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

test('execution error truncation preserves mail failure before noisy details', async () => {
  const { store, execution } = setupStore();
  const noisyDetails = Array.from({ length: 500 }, (_, index) => `quote failure ${index}`).join('\n');
  await store.finishTaskExecution({
    executionId: 27,
    status: 'PARTIAL',
    errorSummary: `${noisyDetails}\nEmail send failed: SMTP unavailable`,
  });

  assert.match(execution.error_summary, /^Email send failed: SMTP unavailable/);
  assert.ok(execution.error_summary.length <= 4000);
});

test('completion persistence reports missing execution rows and database update failures', async () => {
  const { store, setMissingExecution, setExecutionUpdateFailure } = setupStore();
  setMissingExecution(true);
  const missing = await store.finishTaskExecution({ executionId: 27, status: 'SUCCESS' });
  assert.deepEqual(missing, { persisted: false, storageEnabled: true, reason: 'record_not_found' });

  setMissingExecution(false);
  setExecutionUpdateFailure(true);
  const logged = [];
  const originalError = console.error;
  console.error = (...args) => logged.push(args.join(' '));
  try {
    const failed = await store.finishTaskExecution({ executionId: 27, status: 'SUCCESS' });
    assert.deepEqual(failed, {
      persisted: false,
      storageEnabled: true,
      reason: 'update_failed',
      error: 'database write rejected',
    });
  } finally {
    console.error = originalError;
  }
  assert.match(logged[0], /completion failed/);
});

test('completion persistence identifies intentionally disabled database storage', async () => {
  const { store } = setupStore({ storageEnabled: false });
  const result = await store.finishTaskExecution({ executionId: 27, status: 'SUCCESS' });
  assert.deepEqual(result, { persisted: false, storageEnabled: false, reason: 'storage_disabled' });
});

test('execution error truncation preserves aggregated invalid-kline counts', async () => {
  const { store, execution } = setupStore();
  const noisyDetails = Array.from({ length: 700 }, (_, index) => `quote failure ${index}`).join('\n');
  await store.finishTaskExecution({
    executionId: 27,
    status: 'PARTIAL',
    errorSummary: noisyDetails,
    persistenceErrors: ['day-rsi-watch-a kline normalization: 7 invalid bar(s); invalid time=2, insufficient fields=5; samples: 0.300001'],
  });

  assert.ok(execution.error_summary.includes('kline normalization: 7 invalid bar(s)'));
  assert.ok(execution.error_summary.includes('samples: 0.300001'));
  assert.ok(execution.error_summary.length <= 4000);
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
      time: new Date(2026, 11, 5, 9, 30).getTime() / 1000,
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
  assert.equal(state.klineExecutionLinks.length, 2);
  assert.ok(state.klineExecutionLinks.every(link => link.execution_id === executionId));
  assert.deepEqual(state.klineExecutionLinks.map(link => link.kline_id), state.klines[0].rows.map(row => row.id));
  assert.match(getContext().persistenceErrors[0], /3 invalid bar\(s\)/);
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

test('preserves complete per-execution Futu and Eastmoney raw bars when normalized K-lines are upserted', async () => {
  const { store, state, setContext } = setupStore();
  const commonContext = {
    taskId: 'main-trend-5m-us', taskType: 'MAIN_TREND', marketType: 'US', intervalCode: '5M',
    categoriesByCode: { '105.AAPL': ['market:US/technology'] }, sourceByStock: {}, persistenceErrors: [],
  };

  setContext({ ...commonContext, executionId: 101 });
  await store.persistFetchedKlines([{
    requestedStock: { stockCode: '105.AAPL', name: 'Apple' },
    source: 'futu',
    response: { data: { data: { code: 'AAPL', market: 105, list: [null, {
      time: new Date(2026, 11, 5, 9, 30).getTime() / 1000,
      open: 100, cc_price: 101, high: 102, low: 99, volume: 1000, turnover: 101000,
      vendorSequence: 9981, vendorExtension: { oddLot: true },
    }] } } },
  }]);
  const normalized = state.klines[0].rows[0];
  const futuLink = state.klineExecutionLinks.find(link => link.execution_id === 101);
  assert.equal(futuLink.kline_id, normalized.id);
  assert.equal(futuLink.raw_bar.provider, 'FUTU');
  assert.equal(futuLink.raw_bar.format, 'futu-list');
  assert.equal(futuLink.raw_bar.value.vendorSequence, 9981);
  assert.deepEqual(futuLink.raw_bar.value.vendorExtension, { oddLot: true });
  assert.equal(futuLink.normalized_bar.close_price, 101);

  setContext({ ...commonContext, executionId: 102 });
  await store.persistFetchedKlines([{
    requestedStock: '105.AAPL',
    source: 'eastmoney',
    response: { data: { data: {
      code: 'AAPL', name: 'Apple', market: 105,
      klines: ['2026-12-05 09:30,100,103,104,99,1200,123600'],
    } } },
  }]);

  assert.equal(normalized.close_price, 103, 'the chart table keeps the latest upserted projection');
  const eastmoneyLink = state.klineExecutionLinks.find(link => link.execution_id === 102);
  assert.equal(eastmoneyLink.kline_id, normalized.id, 'both runs associate with the deduplicated K-line row');
  assert.deepEqual(eastmoneyLink.raw_bar, {
    provider: 'EASTMONEY', format: 'kline-line', value: '2026-12-05 09:30,100,103,104,99,1200,123600',
  });
  assert.equal(eastmoneyLink.normalized_bar.close_price, 103);
  assert.equal(eastmoneyLink.normalized_bar.bar_time, '2026-12-05 09:30:00');
  assert.equal(futuLink.raw_bar.value.cc_price, 101, 'the earlier Futu snapshot remains unchanged');
  assert.deepEqual(state.klineExecutionLinkOptions.at(-1), { updateOnDuplicate: ['raw_bar', 'normalized_bar'] });
});

test('counts invalid Eastmoney kline rows once and persists valid rows from the same response', async () => {
  const { store, state, execution, setContext, getContext } = setupStore();
  const executionId = await store.startTaskExecution({ taskId: 'day-rsi-watch-a', taskType: 'RSI', marketType: 'A', intervalCode: 'DAY', requestedCount: 1 });
  setContext({
    executionId, taskId: 'day-rsi-watch-a', taskType: 'RSI', marketType: 'A', intervalCode: 'DAY',
    categoriesByCode: { '0.300001': ['cpo'] }, sourceByStock: {}, persistenceErrors: [], persistenceFailureCount: { count: 0 },
  });
  const failures = [];
  const oldError = console.error;
  console.error = (...args) => failures.push(args.join(' '));
  try {
    const saved = await store.persistFetchedKlines([{
      requestedStock: '0.300001',
      source: 'eastmoney',
      response: { data: { data: {
        code: '300001', name: '测试股票', market: 0,
        klines: [
          '2026-12-04 09:45,10,11,12,9,100,1000',
          'malformed,row',
          '2026-02-31 09:45,10,11,12,9,100,1000',
          '2026-12-04 10:00,not-a-price,11,12,9,100,1000',
          '2026-12-04 10:15,10,11,12,9,unknown,1000',
        ],
      } } },
    }, {
      requestedStock: '0.300002',
      source: 'eastmoney',
      response: { data: { data: { code: '300002', name: '另一只股票', market: 0, klines: ['bad,row'] } } },
    }]);

    assert.equal(saved, 2, 'bad rows are skipped while a row with only invalid optional volume is retained as NULL');
    const secondBatchSaved = await store.persistFetchedKlines([{
      requestedStock: '0.300002',
      source: 'eastmoney',
      response: { data: { data: { code: '300002', name: '另一只股票', market: 0, klines: ['bad,row', 'bad,row'] } } },
    }]);
    assert.equal(secondBatchSaved, 0);
  } finally {
    console.error = oldError;
  }

  assert.equal(state.klines[0].rows.length, 2);
  assert.equal(state.klines[0].rows[1].volume, null);
  assert.equal(getContext().persistenceErrors.length, 1, 'all row errors are consolidated into one task error');
  assert.match(getContext().persistenceErrors[0], /7 invalid bar\(s\)/, 'the summary aggregates errors across separate fetch batches');
  assert.match(getContext().persistenceErrors[0], /insufficient fields=4/);
  assert.match(getContext().persistenceErrors[0], /0\.300002/);
  assert.equal(failures.length, 1, 'do not emit one noisy log per malformed bar');
  await store.finishTaskExecution({
    executionId,
    status: 'SUCCESS',
    successCount: 1,
    persistenceErrors: getContext().persistenceErrors,
    persistenceFailureCount: getContext().persistenceFailureCount.count,
  });
  assert.equal(execution.status, 'PARTIAL', 'invalid kline rows must be reflected in the run status');
  assert.equal(execution.failure_count, 7, 'failure count reflects invalid bars, not only one summary row');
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
      './models/StockKlineTaskExecution': { __esModule: true, default: {} },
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
