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

test('research and news tabs use their dedicated providers', () => {
  assert.equal(loaded.exports.externalProviderForView('research'), 'BAOGAO');
  assert.equal(loaded.exports.externalProviderForView('news'), 'REUTERS');
});

test('stock task filters depend on market and task type', () => {
  const options = [
    { value: 'rsi-a', label: 'A RSI', market: 'A', taskType: 'RSI' },
    { value: 'rsi-hk', label: 'HK RSI', market: 'HK', taskType: 'RSI' },
    { value: 'main-us', label: 'US main trend', market: 'US', taskType: 'MAIN_TREND' },
    { value: 'backtest-a', label: 'A backtest', market: 'A', taskType: 'BACKTREND' },
  ];

  assert.deepEqual(loaded.exports.getStockTaskTypes(options, 'A'), ['RSI', 'BACKTREND']);
  assert.deepEqual(loaded.exports.getStockTasks(options, 'A', 'RSI').map(option => option.value), ['rsi-a']);
  assert.deepEqual(loaded.exports.getStockTasks(options, 'ALL').map(option => option.value), ['rsi-a', 'rsi-hk', 'main-us', 'backtest-a']);

  const selected = { market: 'A', taskType: 'RSI', taskId: 'rsi-a' };
  assert.deepEqual(loaded.exports.reconcileStockTaskFilters(selected, 'market', 'HK', options), { market: 'HK', taskType: 'RSI', taskId: undefined });
  assert.deepEqual(loaded.exports.reconcileStockTaskFilters(selected, 'taskType', 'BACKTREND', options), { market: 'A', taskType: 'BACKTREND', taskId: undefined });
});
