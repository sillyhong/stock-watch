const assert = require('assert').strict;
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const root = process.cwd();
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-all-market-'));
const directory = path.join(temp, 'src/pages/data/astock');
fs.mkdirSync(directory, { recursive: true });
fs.writeFileSync(path.join(directory, 'shangzheng.json'), JSON.stringify([{ f12: '600000', f14: '浦发银行' }, { f12: '600001', f14: '其他' }]));
fs.writeFileSync(path.join(directory, 'shenzheng.json'), JSON.stringify([{ f12: '000002', f14: '万科' }, { f12: '000003', f14: 'ST股票' }]));
fs.writeFileSync(path.join(directory, 'beijiaosuo.json'), JSON.stringify([{ f12: '872392', f14: '北交所一' }, { f12: '920060', f14: '北交所二' }]));
let selected = ['1.600000', '0.872392'];
let failDatabase = false;
let failExecutionStart = false;
let finishFailureMode = null;
let returnSignal = false;
let failEmail = false;
let partialOnly = false;
let analysisFailureOnly = false;
let longAnalysisSummary = false;
let failBatches = false;
const processed = [];
const taskContexts = [];
const persistenceCalls = { started: [], finished: [], emails: 0 };
const file = path.join(root, 'src/pages/api/day-rsi-watch/a-all.api.ts');
const loaded = new Module(file, module);
loaded.filename = file;
loaded.paths = Module._nodeModulePaths(path.dirname(file));
const originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === '../../utils/fetchRSIAndSendEmail') return { fetchRSIDataWithDetails: async ({ stockLists, taskContext }) => {
    processed.push(...stockLists);
    taskContexts.push(taskContext);
    if (failBatches) throw new Error('fixture batch failure');
    return {
      buyList: returnSignal ? ['<tr>买入</tr>'] : [],
      sellList: [],
      taskMetrics: {
        successCount: partialOnly || analysisFailureOnly ? 0 : stockLists.length,
        failureCount: partialOnly || analysisFailureOnly ? stockLists.length : 0,
        partialCount: partialOnly ? stockLists.length : 0,
        resultCount: stockLists.length,
        sourceSummary: { EASTMONEY: stockLists.length },
        errorSummary: longAnalysisSummary
          ? Array.from({ length: 500 }, (_, index) => `indicator failure ${index}`).join('\n')
          : partialOnly || analysisFailureOnly ? 'indicator failures' : null,
      },
    };
  } };
  if (request === '../../interface') return { EStockType: { A: 'A' }, EKLT: { DAY: 101 } };
  if (request === '../../utils/config') return { EReqType: { EASY_MONEY: 'EASY_MONEY' }, ENABLE_DATABASE_STORAGE: true };
  if (request === '../../utils/emailNotifier') return { sendRSIEmailNotification: async () => { persistenceCalls.emails++; if (failEmail) throw new Error('mail unavailable'); } };
  if (request === '@/services/taskDataStore') return {
    startTaskExecution: async input => { persistenceCalls.started.push(input); return failExecutionStart ? null : 88; },
    finishTaskExecution: async input => {
      persistenceCalls.finished.push(input);
      return finishFailureMode
        ? { persisted: false, storageEnabled: true, reason: finishFailureMode, error: finishFailureMode === 'update_failed' ? 'db write rejected' : undefined }
        : { persisted: true, storageEnabled: true };
    },
  };
  if (request === '@/services/taskTriggerContext') return { getTaskTriggerType: () => 'scheduled' };
  if (request === '@/services/stockPoolService') return { getTaskStocks: async (taskId, options) => { assert.equal(taskId, 'day-rsi-watch-a'); assert.equal(options.allowEmpty, true); if (failDatabase) throw new Error('数据库不可用'); return selected; } };
  return originalLoad.call(this, request, parent, isMain);
};
try { loaded._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText, file); }
finally { Module._load = originalLoad; }

function response() { return { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } }; }
async function run() {
  process.chdir(temp);
  const res = response();
  await loaded.exports.default({ method: 'GET', query: { sendEmail: 'false' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.status, 'SUCCESS');
  assert.equal(res.body.success, true);
  assert.equal(res.body.partialSuccess, false);
  assert.deepEqual({ success: res.body.statistics.successCount, failed: res.body.statistics.failureCount }, { success: 3, failed: 0 });
  assert.deepEqual(processed.sort(), ['0.000002', '0.920060', '1.600001']);
  assert.equal(taskContexts[0].taskId, 'day-rsi-watch-a-all');
  assert.deepEqual(taskContexts[0].categoriesByCode['1.600001'], ['上证']);
  assert.deepEqual(taskContexts[0].categoriesByCode['0.000002'], ['深证']);
  assert.deepEqual(taskContexts[0].categoriesByCode['0.920060'], ['北交所']);
  assert.equal(persistenceCalls.started.length, 1, 'a multi-batch all-market task owns one execution record');
  assert.equal(persistenceCalls.started[0].taskId, 'day-rsi-watch-a-all');
  assert.equal(persistenceCalls.started[0].requestedCount, 3);
  assert.equal(taskContexts[0].executionId, 88);
  assert.equal(taskContexts[0].manageExecution, false, 'batch processors must reuse the parent execution');
  assert.equal(persistenceCalls.finished[0].emailSent, false);
  assert.equal(persistenceCalls.finished[0].successCount, 3);

  const shanghaiFile = path.join(directory, 'shangzheng.json');
  const validShanghaiFile = fs.readFileSync(shanghaiFile, 'utf8');
  fs.writeFileSync(shanghaiFile, '{invalid json');
  processed.length = 0;
  const oneMarketUnavailable = response();
  await loaded.exports.default({ method: 'GET', query: { sendEmail: 'false' } }, oneMarketUnavailable);
  assert.equal(oneMarketUnavailable.statusCode, 200, 'other markets can finish when one market source is unreadable');
  assert.equal(oneMarketUnavailable.body.status, 'PARTIAL');
  assert.equal(oneMarketUnavailable.body.partialSuccess, true);
  assert.equal(persistenceCalls.finished.at(-1).status, 'PARTIAL');
  assert.match(persistenceCalls.finished.at(-1).errorSummary, /上证/);
  assert.ok(processed.length > 0, 'stocks from readable markets still run');
  fs.writeFileSync(shanghaiFile, validShanghaiFile);

  returnSignal = true;
  const withEmail = response();
  await loaded.exports.default({ method: 'GET', query: { sendEmail: 'true' } }, withEmail);
  assert.equal(withEmail.statusCode, 200);
  assert.equal(withEmail.body.status, 'SUCCESS');
  assert.equal(persistenceCalls.emails, 1);
  assert.equal(persistenceCalls.finished.at(-1).emailSent, true, 'successful aggregate email is recorded on the task execution');

  failEmail = true;
  const failedEmail = response();
  await loaded.exports.default({ method: 'GET', query: { sendEmail: 'true' } }, failedEmail);
  assert.equal(failedEmail.statusCode, 200, 'email failure does not fail the API run');
  assert.equal(failedEmail.body.status, 'PARTIAL');
  assert.equal(persistenceCalls.finished.at(-1).emailSent, false);
  assert.equal(persistenceCalls.finished.at(-1).status, 'PARTIAL');
  assert.match(persistenceCalls.finished.at(-1).errorSummary, /mail unavailable/);

  returnSignal = true;
  longAnalysisSummary = true;
  const failedMailWithLongSummary = response();
  await loaded.exports.default({ method: 'GET', query: { sendEmail: 'true' } }, failedMailWithLongSummary);
  assert.match(persistenceCalls.finished.at(-1).errorSummary, /^Email send failed: mail unavailable/);
  longAnalysisSummary = false;

  failEmail = false;
  returnSignal = false;
  partialOnly = true;
  const partial = response();
  await loaded.exports.default({ method: 'GET', query: { sendEmail: 'false' } }, partial);
  assert.equal(partial.statusCode, 200);
  assert.equal(partial.body.status, 'PARTIAL');
  assert.equal(partial.body.partialSuccess, true);
  assert.equal(partial.body.statistics.successCount, 0);
  assert.equal(partial.body.statistics.failureCount, 3);
  assert.equal(partial.body.statistics.resultCount, 3);
  assert.equal(persistenceCalls.finished.at(-1).status, 'PARTIAL', 'usable partial results are not mislabeled as total failure');
  assert.equal(persistenceCalls.finished.at(-1).resultCount, 3);
  assert.equal(persistenceCalls.finished.at(-1).failureCount, 3);

  partialOnly = false;
  failExecutionStart = true;
  const executionStartFailed = response();
  await loaded.exports.default({ method: 'GET', query: { sendEmail: 'false' } }, executionStartFailed);
  assert.equal(executionStartFailed.statusCode, 200);
  assert.equal(executionStartFailed.body.status, 'PARTIAL', 'database-enabled runs without an execution row must not report success');
  assert.equal(executionStartFailed.body.statistics.failureCount, 1);
  assert.match(executionStartFailed.body.errorSummary, /execution start failed/);
  assert.equal(persistenceCalls.finished.at(-1).status, 'PARTIAL');
  failExecutionStart = false;

  finishFailureMode = 'update_failed';
  const completionUpdateFailed = response();
  await loaded.exports.default({ method: 'GET', query: { sendEmail: 'false' } }, completionUpdateFailed);
  assert.equal(completionUpdateFailed.statusCode, 200);
  assert.equal(completionUpdateFailed.body.status, 'PARTIAL', 'completion update failures must not be reported as successful runs');
  assert.equal(completionUpdateFailed.body.statistics.failureCount, 1);
  assert.match(completionUpdateFailed.body.errorSummary, /completion persistence failed \(update_failed\): db write rejected/);

  finishFailureMode = 'record_not_found';
  const completionRecordMissing = response();
  await loaded.exports.default({ method: 'GET', query: { sendEmail: 'false' } }, completionRecordMissing);
  assert.equal(completionRecordMissing.statusCode, 200);
  assert.equal(completionRecordMissing.body.status, 'PARTIAL', 'missing execution rows must be reflected in the API result');
  assert.equal(completionRecordMissing.body.statistics.failureCount, 1);
  assert.match(completionRecordMissing.body.errorSummary, /completion persistence failed \(record_not_found\)/);
  finishFailureMode = null;

  partialOnly = false;
  analysisFailureOnly = true;
  const analysisFailed = response();
  await loaded.exports.default({ method: 'GET', query: { sendEmail: 'false' } }, analysisFailed);
  assert.equal(analysisFailed.statusCode, 500);
  assert.equal(analysisFailed.body.status, 'FAILED');
  assert.equal(analysisFailed.body.success, false);
  assert.equal(analysisFailed.body.statistics.successCount, 0);
  assert.equal(analysisFailed.body.statistics.failureCount, 3);
  assert.equal(persistenceCalls.finished.at(-1).status, 'FAILED', 'failed stock rows do not count as partial usable data');
  assert.equal(persistenceCalls.finished.at(-1).resultCount, 3);

  analysisFailureOnly = false;
  partialOnly = false;
  const largePool = Array.from({ length: 45 }, (_, index) => ({ f12: String(300001 + index), f14: `测试股票${index + 1}` }));
  fs.writeFileSync(path.join(directory, 'shangzheng.json'), '[]');
  fs.writeFileSync(path.join(directory, 'beijiaosuo.json'), '[]');
  fs.writeFileSync(path.join(directory, 'shenzheng.json'), JSON.stringify(largePool));
  selected = [];
  taskContexts.length = 0;
  const multiBatch = response();
  await loaded.exports.default({ method: 'GET', query: { sendEmail: 'false' } }, multiBatch);
  assert.equal(multiBatch.statusCode, 200);
  assert.equal(multiBatch.body.status, 'SUCCESS');
  assert.equal(taskContexts.length, 3, 'the fixture crosses a batch boundary');
  assert.equal(taskContexts[0].invalidKlineSummary, taskContexts[1].invalidKlineSummary, 'invalid K line aggregation is shared across batches');
  assert.equal(taskContexts[1].invalidKlineSummary, taskContexts[2].invalidKlineSummary);

  taskContexts.length = 0;
  failBatches = true;
  const bailedOut = response();
  await loaded.exports.default({ method: 'GET', query: { sendEmail: 'false' } }, bailedOut);
  assert.equal(bailedOut.statusCode, 500, 'a run with zero successful stocks returns a failed status');
  assert.equal(bailedOut.body.status, 'FAILED');
  assert.equal(persistenceCalls.started.at(-1).requestedCount, 45);
  assert.equal(persistenceCalls.finished.at(-1).failureCount, 45, 'failed and not-yet-processed stocks are both counted');
  assert.match(persistenceCalls.finished.at(-1).errorSummary, /stopped before 25 stocks/);
  failBatches = false;
  fs.writeFileSync(path.join(directory, 'shangzheng.json'), JSON.stringify([{ f12: '600000', f14: '浦发银行' }, { f12: '600001', f14: '其他' }]));
  fs.writeFileSync(path.join(directory, 'shenzheng.json'), JSON.stringify([{ f12: '000002', f14: '万科' }, { f12: '000003', f14: 'ST股票' }]));
  fs.writeFileSync(path.join(directory, 'beijiaosuo.json'), JSON.stringify([{ f12: '872392', f14: '北交所一' }, { f12: '920060', f14: '北交所二' }]));

  returnSignal = false;
  failEmail = false;
  processed.length = 0;
  taskContexts.length = 0;
  selected = [];
  const empty = response();
  await loaded.exports.default({ method: 'GET', query: { markets: 'beijing', sendEmail: 'false' } }, empty);
  assert.equal(empty.statusCode, 200);
  assert.equal(empty.body.status, 'SUCCESS');
  assert.deepEqual(processed.sort(), ['0.872392', '0.920060']);
  processed.length = 0;
  failDatabase = true;
  const failed = response();
  await loaded.exports.default({ method: 'GET', query: { sendEmail: 'false' } }, failed);
  assert.equal(failed.statusCode, 500);
  assert.equal(failed.body.status, 'FAILED');
  assert.equal(processed.length, 0);
  assert.equal(persistenceCalls.started.at(-1).taskId, 'day-rsi-watch-a-all', 'pool initialization failures still create a task execution');
  assert.equal(persistenceCalls.started.at(-1).requestedCount, 0);
  assert.equal(persistenceCalls.finished.at(-1).status, 'FAILED');
  assert.match(persistenceCalls.finished.at(-1).errorSummary, /数据库不可用/);

  failDatabase = false;
  const marketFiles = ['shangzheng.json', 'shenzheng.json', 'beijiaosuo.json'].map(name => path.join(directory, name));
  const validMarketFiles = marketFiles.map(file => fs.readFileSync(file, 'utf8'));
  marketFiles.forEach(file => fs.writeFileSync(file, '{invalid json'));
  const noReadableMarkets = response();
  await loaded.exports.default({ method: 'GET', query: { sendEmail: 'false' } }, noReadableMarkets);
  assert.equal(noReadableMarkets.statusCode, 500);
  assert.equal(noReadableMarkets.body.status, 'FAILED');
  assert.equal(noReadableMarkets.body.success, false);
  assert.equal(noReadableMarkets.body.partialSuccess, false);
  assert.equal(noReadableMarkets.body.emailSent, false);
  assert.equal(noReadableMarkets.body.errorSummary, noReadableMarkets.body.message);
  assert.deepEqual(noReadableMarkets.body.data, []);
  assert.deepEqual({
    requestedCount: noReadableMarkets.body.statistics.requestedCount,
    successCount: noReadableMarkets.body.statistics.successCount,
    failureCount: noReadableMarkets.body.statistics.failureCount,
    resultCount: noReadableMarkets.body.statistics.resultCount,
    totalAnalyzed: noReadableMarkets.body.statistics.totalAnalyzed,
  }, { requestedCount: 0, successCount: 0, failureCount: 1, resultCount: 0, totalAnalyzed: 0 });
  assert.equal(noReadableMarkets.body.statistics.requestStats.requestType, 'EASY_MONEY');
  assert.equal(persistenceCalls.finished.at(-1).status, 'FAILED');
  for (const marketName of ['上证', '深证', '北交所']) {
    assert.ok(persistenceCalls.finished.at(-1).errorSummary.includes(marketName), `failure summary includes ${marketName} parse error`);
  }
  marketFiles.forEach((file, index) => fs.writeFileSync(file, validMarketFiles[index]));
  console.log('all-market stock pool tests passed');
}
run().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => { process.chdir(root); fs.rmSync(temp, { recursive: true, force: true }); });
