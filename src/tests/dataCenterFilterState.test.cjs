const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const ts = require('typescript');

const file = path.resolve(__dirname, '../pages/utils/dataCenterFilterState.ts');
const javascript = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const loaded = new Module(file, module);
loaded.filename = file;
loaded.paths = Module._nodeModulePaths(path.dirname(file));
loaded._compile(javascript, file);

test('dashboard filter updates stay isolated by tab', () => {
  const emptyState = { overview: {}, stocks: {}, executions: {}, research: {}, news: {} };
  const withStockTask = loaded.exports.updateViewFilters(emptyState, 'stocks', current => ({ ...current, taskId: 'day-rsi-watch-a-all' }));
  const withExecutionStatus = loaded.exports.updateViewFilters(withStockTask, 'executions', current => ({ ...current, status: 'FAILED' }));

  assert.deepEqual(withExecutionStatus.stocks, { taskId: 'day-rsi-watch-a-all' });
  assert.deepEqual(withExecutionStatus.executions, { status: 'FAILED' });
  assert.deepEqual(withExecutionStatus.research, {});
  assert.deepEqual(withExecutionStatus.news, {});
  assert.deepEqual(emptyState.stocks, {}, 'updates must not mutate the previous tab state');
});

test('data tabs default to an applied start and end date of today', () => {
  const filters = loaded.exports.createDefaultDataCenterFilters('2026-12-07');
  assert.deepEqual(filters.overview, {});
  for (const view of ['stocks', 'executions', 'research', 'news']) {
    assert.deepEqual(filters[view], { startDate: '2026-12-07', endDate: '2026-12-07' });
  }
});

test('Shanghai default date handles a UTC timestamp crossing into the next local day', () => {
  assert.equal(loaded.exports.getShanghaiDate(new Date('2026-12-06T16:30:00.000Z')), '2026-12-07');
});

test('research and news tabs use their dedicated providers', () => {
  assert.equal(loaded.exports.externalProviderForView('research'), 'BAOGAO');
  assert.equal(loaded.exports.externalProviderForView('news'), 'REUTERS');
});

test('stock task filters depend on market and task type', () => {
  const options = [
    { value: 'rsi-a', label: 'A RSI', market: 'A', taskType: 'RSI', interval: 'DAY' },
    { value: 'rsi-hk', label: 'HK RSI', market: 'HK', taskType: 'RSI', interval: 'DAY' },
    { value: 'main-us', label: 'US main trend', market: 'US', taskType: 'MAIN_TREND', interval: 'DAY' },
    { value: 'backtest-a', label: 'A backtest', market: 'A', taskType: 'BACKTREND', interval: '15M' },
  ];

  assert.deepEqual(loaded.exports.getStockTaskTypes(options, 'A'), ['RSI', 'BACKTREND']);
  assert.deepEqual(loaded.exports.getStockTasks(options, 'A', 'RSI').map(option => option.value), ['rsi-a']);
  assert.deepEqual(loaded.exports.getStockTasks(options, 'ALL').map(option => option.value), ['rsi-a', 'rsi-hk', 'main-us', 'backtest-a']);
  assert.deepEqual(loaded.exports.getStockTaskIntervals(options, 'A', 'BACKTREND'), ['15M']);

  const selected = { market: 'A', taskType: 'RSI', taskId: 'rsi-a' };
  assert.deepEqual(loaded.exports.reconcileStockTaskFilters(selected, 'market', 'HK', options), { market: 'HK', taskType: 'RSI', taskId: undefined });
  assert.deepEqual(loaded.exports.reconcileStockTaskFilters(selected, 'taskType', 'BACKTREND', options), { market: 'A', taskType: 'BACKTREND', taskId: undefined });
});

test('stock task options include daily HK/US backtests and cascade interval to task', () => {
  const options = loaded.exports.buildStockTaskOptions([
    { id: 'backtrend-15m-hk', title: '港股 · 15 分钟 RSI 回测', market: 'HK', interval: 'BACKTREND', feature: 'RSI' },
    { id: 'backtrend-15m-us', title: '美股 · 15 分钟 RSI 回测', market: 'US', interval: 'BACKTREND', feature: 'RSI' },
  ]);

  assert.ok(options.some(option => option.value === 'backtrend-day-hk' && option.label === '港股 · 日线 RSI 回测' && option.market === 'HK' && option.interval === 'DAY'));
  assert.ok(options.some(option => option.value === 'backtrend-day-us' && option.label === '美股 · 日线 RSI 回测' && option.market === 'US' && option.interval === 'DAY'));
  assert.deepEqual(loaded.exports.getStockTasks(options, 'HK', 'BACKTREND', 'DAY').map(option => option.value), ['backtrend-day-hk']);
  assert.deepEqual(loaded.exports.getStockTasks(options, 'US', 'BACKTREND', 'DAY').map(option => option.value), ['backtrend-day-us']);

  const current = { market: 'HK', taskType: 'BACKTREND', interval: '15M', taskId: 'backtrend-15m-hk' };
  assert.deepEqual(loaded.exports.reconcileStockTaskFilters(current, 'interval', 'DAY', options), {
    market: 'HK', taskType: 'BACKTREND', interval: 'DAY', taskId: undefined,
  });
  assert.deepEqual(loaded.exports.reconcileStockTaskFilters(current, 'taskType', undefined, options), {
    market: 'HK', taskType: undefined, interval: undefined, taskId: undefined,
  });
});
