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

const tick = () => new Promise(resolve => setImmediate(resolve));

test('同一市场的定时工作串行，失败后队列继续，不同市场互不阻塞', async () => {
  const { runScheduledSerial } = loadTs('src/services/scheduledWorkQueue.ts');
  const events = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const first = runScheduledSerial('backtest:A', async () => { events.push('first'); await gate; throw new Error('fixture failure'); });
  const rejected = assert.rejects(first, /fixture failure/);
  const second = runScheduledSerial('backtest:A', async () => { events.push('second'); return 2; });
  const independent = runScheduledSerial('backtest:US', async () => { events.push('independent'); });
  await independent;
  assert.deepEqual(events, ['first', 'independent']);
  release();
  await rejected;
  assert.equal(await second, 2);
  assert.deepEqual(events, ['first', 'independent', 'second']);
});

test('启动清单覆盖全部目录任务并只重试失败的注册', async () => {
  const catalog = loadTs('src/config/apiCatalog.ts').apiCatalog;
  const timers = [];
  const calls = [];
  const recorded = [];
  const old = { setTimeout: global.setTimeout, clearTimeout: global.clearTimeout, fetch: global.fetch, info: console.info, error: console.error,
    state: global.__stockWatchProductionSchedulerBootstrap, nodeEnv: process.env.NODE_ENV, base: process.env.NEXT_PUBLIC_BASE_PATH,
    enabled: process.env.ENABLE_PRODUCTION_SCHEDULERS, internal: process.env.INTERNAL_SCHEDULER_BASE_URL };
  try {
    delete global.__stockWatchProductionSchedulerBootstrap;
    process.env.NODE_ENV = 'production';
    process.env.NEXT_PUBLIC_BASE_PATH = '/stock';
    process.env.ENABLE_PRODUCTION_SCHEDULERS = 'true';
    delete process.env.INTERNAL_SCHEDULER_BASE_URL;
    global.setTimeout = (fn, delay) => { const timer = { fn, delay, cleared: false }; timers.push(timer); return timer; };
    global.clearTimeout = timer => { timer.cleared = true; };
    global.fetch = async url => { calls.push(url); const failed = url.endsWith('/api/backtrend/60-rsi/us') && calls.filter(x => x === url).length === 1; return { ok: !failed, status: failed ? 503 : 200 }; };
    console.info = () => {}; console.error = () => {};
    const bootstrap = loadTs('src/services/productionSchedulerBootstrap.ts', {
      '@/config/apiCatalog': { apiCatalog: catalog },
      '@/services/schedulerRegistry': { recordSchedulerAction: event => recorded.push(event) },
    });
    const endpoints = bootstrap.productionSchedulerEndpoints;
    assert.equal(endpoints.length, 35);
    assert.equal(new Set(endpoints).size, 35);
    for (const endpoint of endpoints) assert.equal(catalog.filter(task => task.endpoint === endpoint).length, 1, endpoint);
    bootstrap.startProductionSchedulerBootstrap(); bootstrap.startProductionSchedulerBootstrap();
    assert.equal(timers.filter(t => t.delay === 3000).length, 1);
    timers.find(t => t.delay === 3000).fn();
    for (let i = 0; i < 100 && !timers.some(t => t.delay === 15000); i++) await tick();
    assert.equal(calls.length, 35);
    assert.equal(recorded.length, 34);
    assert.ok(calls.every(url => url.startsWith('http://127.0.0.1:3008/stock/api/') && !url.includes('?')));
    const retry = timers.find(t => t.delay === 15000);
    assert.ok(retry);
    retry.fn();
    for (let i = 0; i < 100 && recorded.length < 35; i++) await tick();
    assert.equal(recorded.length, 35);
    assert.equal(calls.length, 36);
    assert.equal(calls.at(-1), 'http://127.0.0.1:3008/stock/api/backtrend/60-rsi/us');
  } finally {
    global.setTimeout = old.setTimeout; global.clearTimeout = old.clearTimeout; global.fetch = old.fetch;
    console.info = old.info; console.error = old.error;
    if (old.state === undefined) delete global.__stockWatchProductionSchedulerBootstrap; else global.__stockWatchProductionSchedulerBootstrap = old.state;
    for (const [key, value] of Object.entries({ NODE_ENV: old.nodeEnv, NEXT_PUBLIC_BASE_PATH: old.base, ENABLE_PRODUCTION_SCHEDULERS: old.enabled, INTERNAL_SCHEDULER_BASE_URL: old.internal })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

function routeFixture(file, overrides = {}) {
  const scheduled = [], requests = [], contexts = [], history = [];
  const fetcher = overrides.fetcher || (async options => { requests.push(options); return { ok: true }; });
  const cron = { schedule: (expression, callback, options) => {
    const task = { expression, callback, options, stops: 0, stop() { this.stops++; } }; scheduled.push(task); return task;
  } };
  const service = { generateJobName: (job, market) => `${job}:${market}`, getCronDescription: x => x,
    executeWithLogging: async (context, work) => { contexts.push(context); return work(); } };
  const mock = {
    'node-cron': cron,
    'lodash/isEmpty': value => value == null,
    '@/pages/utils/fetchRSIAndSendEmail': { fetchARSI: fetcher, fetchHKRSI: fetcher, fetchUSRSI: fetcher },
    '@/pages/interface': { EKLT: { '5M': 5, '15M': 15, '30M': 30, '60M': 60, DAY: 101 } },
    '@/pages/utils/config': { EReqType: { EASY_MONEY: 'EASY_MONEY', FU_TU: 'FU_TU' } },
    '@/services/schedulerService': { __esModule: true, default: service },
    '@/services/models/SchedulerLog': { EJobType: { BACKTREND_30RSI: 'BACKTREND_30RSI', BACKTREND_60RSI: 'BACKTREND_60RSI' }, EMarketType: { A:'A', HK:'HK', US:'US' } },
    '@/services/scheduledWorkQueue': { runScheduledSerial: (_key, work) => work() },
    '@/services/manualRsiResult': { saveManualRsiResult: async () => {} },
    '@/services/schedulerHistory': { appendSchedulerHistory: async event => { history.push(event); }, historyFailureReason: () => 'fixture failure' },
    '@/services/usMarketSchedule': {
      US_MARKET_TIMEZONE: 'America/New_York',
      isUSRegularSessionOpen: () => true,
      isUS30Or60MonitorOpen: () => true,
      isUSMarketTradingDay: () => true,
    },
    '@/services/taskDataStore': { startTaskExecution: async () => null, finishTaskExecution: async () => {}, saveStockTaskResults: async () => 0 },
    '@/services/taskDataContext': { withTaskDataContext: async (_context, work) => work(), getTaskDataContext: () => null },
  };
  const handler = loadTs(file, mock).default;
  async function call(method, query = {}) {
    const result = {};
    const response = { status(code) { result.code = code; return this; }, json(data) { result.data = data; return this; }, setHeader() {}, end() {} };
    await handler({ method, query, headers: {}, connection: {} }, response);
    return result;
  }
  return { scheduled, requests, contexts, history, call };
}

test('A 股 60 分钟 RSI 注册和停止两个定时器，并跳过重叠触发', async () => {
  let resolveFetch, started = 0;
  const task = routeFixture('src/pages/api/60-rsi-watch/a.api.ts', { fetcher: () => { started++; return new Promise(resolve => { resolveFetch = resolve; }); } });
  assert.equal((await task.call('GET', { isImmediately: 'false' })).code, 200);
  await task.call('GET');
  assert.equal(task.scheduled.length, 2);
  assert.equal(started, 0);
  const first = task.scheduled[0].callback();
  await task.scheduled[1].callback();
  assert.equal(started, 1);
  resolveFetch({}); await first;
  assert.equal((await task.call('DELETE')).code, 200);
  assert.deepEqual(task.scheduled.map(x => x.stops), [1, 1]);
  await task.call('GET');
  assert.equal(task.scheduled.length, 4);
});

test('恢复的回测接口只注册任务，按正确市场与周期执行', async () => {
  const cases = [
    ['30-rsi/hk', 30, 'HK'], ['30-rsi/us', 30, 'US'],
    ['60-rsi/a', 60, 'A'], ['60-rsi/hk', 60, 'HK'], ['60-rsi/us', 60, 'US'],
  ];
  for (const [route, period, market] of cases) {
    const task = routeFixture(`src/pages/api/backtrend/${route}.api.ts`);
    assert.equal((await task.call('GET', { isImmediately: 'false' })).code, 200, route);
    assert.equal(task.requests.length, 0, route);
    assert.equal(task.scheduled.length, 1, route);
    await task.scheduled[0].callback();
    assert.ok(task.requests.length > 0, route);
    assert.equal(task.requests[0].klt, period, route);
    assert.equal(task.contexts[0].jobType, `BACKTREND_${period}RSI`, route);
    assert.equal(task.contexts[0].marketType, market, route);
    assert.equal(task.contexts[0].apiPath, `/api/backtrend/${route}`, route);
    assert.equal(task.contexts[0].isManual, false, route);
  }
});

test('美股短周期 RSI 防止重复运行并处理采集失败', async () => {
  for (const interval of ['5', '30']) {
    let started = 0, rejectFetch;
    const task = routeFixture(`src/pages/api/${interval}-rsi-watch/us.api.ts`, { fetcher: () => {
      started++; return new Promise((_resolve, reject) => { rejectFetch = reject; });
    } });
    assert.equal((await task.call('GET', { isImmediately: 'false' })).code, 200);
    assert.equal(started, 0);
    const first = task.scheduled[0].callback();
    await task.scheduled[0].callback();
    assert.equal(started, 1);
    rejectFetch(new Error('fixture failure'));
    await first;
    assert.equal((await task.call('DELETE')).code, 200);
    assert.equal(task.scheduled[0].stops, 1);
  }
});


test('A 股 30/60 分钟定时任务记录执行、重叠跳过和异常，并可完全停止', async () => {
  for (const interval of ['30', '60']) {
    let release;
    const task = routeFixture(`src/pages/api/${interval}-rsi-watch/a.api.ts`, { fetcher: () => new Promise(resolve => { release = resolve; }) });
    assert.equal((await task.call('GET', { isImmediately: 'false' })).code, 200);
    await task.call('GET');
    assert.equal(task.scheduled.length, 2);
    const running = task.scheduled[0].callback();
    await task.scheduled[1].callback();
    release([]); await running;
    assert.deepEqual(task.history.map(x => x.outcome), ['started', 'skipped', 'success']);
    assert.ok(task.history.every(x => x.taskId === `rsi-watch-${interval}m-a`));
    await task.call('DELETE');
    assert.deepEqual(task.scheduled.map(x => x.stops), [1, 1]);
    const failed = routeFixture(`src/pages/api/${interval}-rsi-watch/a.api.ts`, { fetcher: async () => { throw new Error('fixture'); } });
    await failed.call('GET'); await failed.scheduled[0].callback();
    assert.deepEqual(failed.history.map(x => x.outcome), ['started', 'failure']);
    assert.equal(failed.history[1].reason, 'fixture failure');
  }
});


test('定时任务保留行情请求统计并标识部分失败', async () => {
  for (const interval of ['30', '60']) {
    const task = routeFixture(`src/pages/api/${interval}-rsi-watch/a.api.ts`, { fetcher: async options => { options.onRequestStats({ total: 10, successful: 8, failed: 2 }); return []; } });
    await task.call('GET'); await task.scheduled[0].callback();
    assert.equal(task.history[1].outcome, 'partial');
    assert.deepEqual(task.history[1].requestStats, { total: 10, successful: 8, failed: 2 });
  }
});

test('RSI 处理把实际行情统计传给定时历史，回调失败不影响采集', async () => {
  const config = { EReqType: { EASY_MONEY: 'EASY' }, ENABLE_DATABASE_STORAGE: false, BATCH_DELAY_RANGE: { min: 0, max: 0 }, PrePullDayConfig: { A: { 30: 5 } } };
  const executionStarts = [];
  const mod = loadTs('src/pages/utils/fetchRSIAndSendEmail.ts', {
    '../interface': { EStockType: { A: 'A' }, EKLT: { DAY: 101, '15M': 15 } },
    './stockList': { FutuStockLists: {} },
    '@/services/stockPoolService': { getTaskStockSnapshot: async () => ({ stocks: ['fixture'], sources: [], version: 1, categoriesByCode: {} }) },
    './config': config,
    './sort': { sortByStockName: value => value },
    './dataFetcher': { batchFetchStockData: async () => ({ results: [], totalRequestCount: 3, successfulRequestCount: 2, requestFailures: [{}] }), logRequestStatistics: () => {} },
    './rsiProcessor': { processRSIDataAsync: async () => ({ rsiDataList: [], buyList: [], sellList: [], stockResults: [] }) },
    './emailNotifier': { sendRSIEmailNotification: async () => {} },
    './rsiDatabaseSaver': { RSIDatabaseSaver: {} },
    '@/services/taskDataStore': { startTaskExecution: async input => { executionStarts.push(input); return null; }, finishTaskExecution: async () => {}, saveStockTaskResults: async () => 0 },
    '@/services/taskDataContext': { withTaskDataContext: async (_context, work) => work() },
    '@/services/taskTriggerContext': { getTaskTriggerType: () => null },
  });
  let actual;
  await mod.fetchARSI({ klt: 30, sendEmail: false, onRequestStats: stats => { actual = stats; } });
  assert.deepEqual(actual, { total: 3, successful: 2, failed: 1 });
  assert.equal(executionStarts[0].triggerType, 'api');
  await assert.doesNotReject(mod.fetchARSI({ klt: 30, sendEmail: false, onRequestStats: () => { throw new Error('fixture'); } }));
});

test('RSI analysis failures are visible in execution counts and saved stock status', async () => {
  const completions = [];
  let savedRows;
  const mod = loadTs('src/pages/utils/fetchRSIAndSendEmail.ts', {
    '../interface': { EStockType: { US: 'US' }, EKLT: { DAY: 101, '15M': 15 } },
    './stockList': { FutuStockLists: {} },
    './config': { EReqType: { EASY_MONEY: 'EASY' }, BATCH_DELAY_RANGE: { min: 0, max: 0 }, PrePullDayConfig: { US: { 15: 2 } } },
    '@/services/stockPoolService': { getTaskStockSnapshot: async () => ({ stocks: ['105.AAPL'], sources: ['test'], version: 1, categoriesByCode: {} }) },
    './sort': { sortByStockName: value => value },
    './dataFetcher': {
      batchFetchStockData: async () => ({ results: [{ requestedStock: '105.AAPL', source: 'eastmoney' }], totalRequestCount: 1, successfulRequestCount: 1, requestFailures: [] }),
      logRequestStatistics: () => {},
    },
    './rsiProcessor': { processRSIDataAsync: async () => ({
      rsiDataList: [], buyList: [], sellList: [], processingFailureCount: 1,
      processingErrorSummary: 'indicator fixture failure (1)',
      stockResults: [{ stockCode: '105.AAPL', stockName: 'Fixture', sourceProvider: 'EASTMONEY', sourceStatus: 'ANALYSIS_FAILED', signal: null }],
    }) },
    './emailNotifier': { sendRSIEmailNotification: async () => {} },
    './rsiDatabaseSaver': { RSIDatabaseSaver: {} },
    '@/services/taskDataStore': {
      startTaskExecution: async () => 41,
      finishTaskExecution: async input => completions.push(input),
      saveStockTaskResults: async input => { savedRows = input.rows; return input.rows.length; },
    },
    '@/services/taskDataContext': { withTaskDataContext: async (_context, work) => work() },
    '@/services/taskTriggerContext': { getTaskTriggerType: () => null },
  });

  await mod.fetchUSRSI({ klt: 15, sendEmail: false });
  assert.equal(completions[0].status, 'FAILED');
  assert.equal(completions[0].successCount, 0);
  assert.equal(completions[0].failureCount, 1);
  assert.match(completions[0].errorSummary, /indicator fixture failure/);
  assert.equal(savedRows[0].sourceStatus, 'ANALYSIS_FAILED');
});

test('legacy A 股 15 分钟 RSI distinguishes manual and scheduled executions', async () => {
  const scheduled = [];
  const fetchCalls = [];
  const handler = loadTs('src/pages/api/15-rsi-watch/a.api.ts', {
    'node-cron': { schedule: (expression, callback) => { const task = { expression, callback, stop() {} }; scheduled.push(task); return task; } },
    'lodash/isEmpty': value => value == null,
    '@/pages/utils/fetchRSIAndSendEmail': { fetchARSI: async options => { fetchCalls.push(options); return []; } },
    '@/pages/interface': { EKLT: { '15M': 15 } },
    '@/pages/utils/config': { EReqType: { EASY_MONEY: 'EASY' } },
  }).default;
  const result = {};
  const response = { status(code) { result.status = code; return this; }, json(value) { result.body = value; return this; }, setHeader() {}, end() {} };
  await handler({ method: 'GET', query: { isImmediately: 'true' } }, response);
  assert.equal(result.status, 200);
  assert.equal(fetchCalls[0].triggerType, 'manual');
  await scheduled[0].callback();
  assert.equal(fetchCalls[1].triggerType, 'scheduled');
});

test('HK/US minute RSI routes label immediate and cron executions correctly', async () => {
  const cases = [
    ['15-rsi-watch/hk', '15M'],
    ['15-rsi-watch/us', '15M'],
    ['30-rsi-watch/hk', '30M'],
    ['30-rsi-watch/us', '30M'],
  ];
  for (const [route, interval] of cases) {
    const task = routeFixture(`src/pages/api/${route}.api.ts`);
    assert.equal((await task.call('GET')).code, 200, route);
    assert.equal(task.requests.length, 0, route);
    assert.equal((await task.call('GET', { isImmediately: 'true' })).code, 200, route);
    assert.equal(task.requests[0].triggerType, 'manual', route);
    await task.scheduled[0].callback();
    assert.equal(task.requests[1].triggerType, 'scheduled', route);
    assert.equal(task.requests[0].klt, interval === '15M' ? 15 : 30, route);
  }

});

test('A 股长时间手动任务后台执行，返回 202，禁止重复并记录完成结果', async () => {
  for (const interval of ['30', '60']) {
    let release, options;
    const task = routeFixture(`src/pages/api/${interval}-rsi-watch/a.api.ts`, { fetcher: input => { options = input; return new Promise(resolve => { release = resolve; }); } });
    const result = await task.call('GET', { isImmediately: 'true', background: 'true' });
    assert.equal(result.code, 202);
    assert.equal(result.data.accepted, true);
    assert.equal(options.sendEmail, false);
    assert.equal((await task.call('GET', { isImmediately: 'true', background: 'true' })).code, 409);
    await task.scheduled[0].callback();
    assert.deepEqual(task.history.map(x => x.outcome), ['started', 'skipped']);
    options.onRequestStats({ total: 10, successful: 8, failed: 2 });
    release([]); await tick();
    assert.equal(task.history[2].action, 'manual-run');
    assert.equal(task.history[2].outcome, 'partial');
    assert.deepEqual(task.history[2].requestStats, { total: 10, successful: 8, failed: 2 });
  }
});

test('后台采集失败后释放运行锁，并记录脱敏后的错误', async () => {
  const task = routeFixture('src/pages/api/30-rsi-watch/a.api.ts', { fetcher: async () => { throw new Error('fixture'); } });
  assert.equal((await task.call('GET', { isImmediately: 'true', background: 'true' })).code, 202);
  await tick();
  assert.equal(task.history[1].outcome, 'failure');
  assert.equal(task.history[1].reason, 'fixture failure');
  assert.equal((await task.call('GET', { isImmediately: 'true', background: 'true' })).code, 202);
  await tick();
});

test('页面对两项 A 股长任务请求后台执行，其他任务保留原有调用方式', async () => {
  const oldWindow = global.window, oldFetch = global.fetch;
  const urls = [];
  try {
    global.window = { location: { origin: 'http://fixture.test' } };
    global.fetch = async url => { urls.push(new URL(url)); return { ok: true, status: 202, text: async () => '{"accepted":true}' }; };
    const client = loadTs('src/services/apiConsoleClient.ts', { '@/services/appPath': { withAppBasePath: value => value } });
    for (const id of ['rsi-watch-30m-a', 'rsi-watch-60m-a', 'rsi-watch-15m-a']) await client.invokeApiTask({ id, endpoint: '/api/fixture' }, 'immediate');
    assert.deepEqual(urls.map(url => url.searchParams.get('background')), ['true', 'true', null]);
    assert.ok(urls.every(url => url.searchParams.get('isImmediately') === 'true'));
  } finally { global.window = oldWindow; global.fetch = oldFetch; }
});
