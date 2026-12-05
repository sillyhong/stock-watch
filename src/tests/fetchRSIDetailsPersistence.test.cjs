const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const ts = require('typescript');

function loadFetcher({ successfulRequestCount = 1, totalRequestCount = 1, processingFailureCount = 1, processingPartialCount = 0, emailError = null, withSignal = false, requestFailures = [], processingErrorSummary = 'skipped unknown_market_type (1)' } = {}) {
  const file = path.resolve(__dirname, '../pages/utils/fetchRSIAndSendEmail.ts');
  const calls = { started: [], finished: [], saved: [], contexts: [] };
  const mocks = {
    '../interface': { EStockType: { A: 'A' }, EKLT: { DAY: 101 } },
    '../interface/futu': {},
    './stockList': { FutuStockLists: {} },
    '@/services/stockPoolService': { getTaskStockSnapshot: async () => ({
      stocks: ['0.300001'], sources: ['上证'], version: 1, categoriesByCode: { '0.300001': ['上证'] },
    }) },
    './config': { BATCH_DELAY_RANGE: { min: 0, max: 0 }, EReqType: { EASY_MONEY: 'easy' }, PrePullDayConfig: { A: { 101: 2 } } },
    './sort': { sortByStockName: (items) => items },
    './dataFetcher': {
      batchFetchStockData: async () => ({
        results: [{ source: 'eastmoney' }], requestFailures, totalRequestCount, successfulRequestCount,
      }),
      logRequestStatistics() {},
    },
    './rsiProcessor': {
      processRSIDataAsync: async () => ({
        rsiDataList: [], buyList: withSignal ? ['<tr>signal</tr>'] : [], sellList: [], processingFailureCount, processingPartialCount,
        processingErrorSummary,
        stockResults: [{ stockCode: '0.300001', stockName: 'Fixture', sourceStatus: processingPartialCount ? 'ANALYSIS_PARTIAL' : 'ANALYSIS_FAILED', resultData: {} }],
      }),
    },
    './emailNotifier': { sendRSIEmailNotification: async () => { if (emailError) throw new Error(emailError); } },
    '@/services/taskDataStore': {
      startTaskExecution: async (input) => { calls.started.push(input); return 17; },
      finishTaskExecution: async (input) => calls.finished.push(input),
      saveStockTaskResults: async (input) => calls.saved.push(input),
    },
    '@/services/taskDataContext': {
      withTaskDataContext: async (context, action) => { calls.contexts.push(context); return action(); },
    },
    '@/services/taskTriggerContext': { getTaskTriggerType: () => 'scheduled' },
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
  return { fetch: loaded.exports.fetchRSIDataWithDetails, fetchFull: loaded.exports.fetchRSIAndSendEmail, calls };
}

test('detailed RSI writes preserve task identity/categories and count analysis failures', async () => {
  const { fetch, calls } = loadFetcher();
  const taskContext = {
    taskId: 'day-rsi-watch-a-all', market: 'A', sources: ['上证'], version: 3,
    categoriesByCode: { '0.300001': ['上证'] },
  };

  await fetch({
    reqType: 'easy', stockLists: ['0.300001'], stockType: 'A', klt: 101,
    taskContext, triggerType: 'manual',
  });

  assert.equal(calls.started[0].taskId, 'day-rsi-watch-a-all');
  assert.deepEqual(calls.started[0].poolSources, ['上证']);
  assert.equal(calls.started[0].poolVersion, 3);
  assert.deepEqual(calls.saved[0].categoriesByCode, taskContext.categoriesByCode);
  assert.equal(calls.saved[0].rows[0].sourceStatus, 'ANALYSIS_FAILED');
  assert.equal(calls.finished[0].status, 'FAILED');
  assert.equal(calls.finished[0].successCount, 0);
  assert.equal(calls.finished[0].failureCount, 1);
  assert.match(calls.finished[0].errorSummary, /unknown_market_type/);
});

test('detailed RSI marks mixed successful and failed stock analysis as partial', async () => {
  const { fetch, calls } = loadFetcher({ successfulRequestCount: 2, totalRequestCount: 2 });

  await fetch({ reqType: 'easy', stockLists: ['0.300001', '0.300002'], stockType: 'A', klt: 101 });

  assert.equal(calls.finished[0].status, 'PARTIAL');
  assert.equal(calls.finished[0].successCount, 1);
  assert.equal(calls.finished[0].failureCount, 1);
});

test('detailed RSI remains partial when all analyzed stocks have usable partial results', async () => {
  const { fetch, calls } = loadFetcher({ processingFailureCount: 0, processingPartialCount: 1 });
  await fetch({ reqType: 'easy', stockLists: ['0.300001'], stockType: 'A', klt: 101 });
  assert.equal(calls.saved[0].rows[0].sourceStatus, 'ANALYSIS_PARTIAL');
  assert.equal(calls.finished[0].status, 'PARTIAL');
  assert.equal(calls.finished[0].successCount, 0);
  assert.equal(calls.finished[0].failureCount, 1);
});

test('regular RSI records aggregate email delivery failure on the execution row', async () => {
  const { fetchFull, calls } = loadFetcher({ processingFailureCount: 0, emailError: 'mail unavailable', withSignal: true });
  await fetchFull({ reqType: 'easy', stockLists: ['0.300001'], stockType: 'A', klt: 101, sendEmail: true, triggerType: 'manual' });

  assert.equal(calls.finished[0].emailSent, false);
  assert.equal(calls.finished[0].status, 'PARTIAL');
  assert.match(calls.finished[0].errorSummary, /^Email send failed: mail unavailable/);
});

test('regular RSI keeps email failure before long request and analysis summaries', async () => {
  const requestFailures = Array.from({ length: 20 }, (_, index) => ({ stockId: `stock-${index}`, errorMessage: `quote failure ${index}` }));
  const { fetchFull, calls } = loadFetcher({
    processingFailureCount: 0,
    emailError: 'mail unavailable',
    withSignal: true,
    requestFailures,
    processingErrorSummary: Array.from({ length: 40 }, (_, index) => `analysis failure ${index}`).join('\n'),
  });
  await fetchFull({ reqType: 'easy', stockLists: ['0.300001'], stockType: 'A', klt: 101, sendEmail: true, triggerType: 'manual' });

  assert.match(calls.finished[0].errorSummary, /^Email send failed: mail unavailable/);
  assert.match(calls.finished[0].errorSummary, /quote failure 0/);
});

test('detailed RSI batches can share a parent execution without creating batch rows', async () => {
  const { fetch, calls } = loadFetcher({ processingFailureCount: 0 });
  const taskContext = {
    taskId: 'day-rsi-watch-a-all', market: 'A', sources: ['上证'],
    categoriesByCode: { '0.300001': ['上证'] }, executionId: 902,
    manageExecution: false, persistenceErrors: [], persistenceFailureCount: { count: 0 },
  };

  await fetch({ reqType: 'easy', stockLists: ['0.300001'], stockType: 'A', klt: 101, taskContext });
  await fetch({ reqType: 'easy', stockLists: ['0.300002'], stockType: 'A', klt: 101, taskContext });

  assert.equal(calls.started.length, 0);
  assert.equal(calls.finished.length, 0);
  assert.ok(calls.saved.length >= 2);
  assert.ok(calls.saved.every(batch => batch.executionId === 902));
  assert.ok(calls.contexts.length >= 2);
  assert.ok(calls.contexts.every(context => context.executionId === 902));
});
