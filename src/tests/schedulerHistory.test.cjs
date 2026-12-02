const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

function loadTs(file, mocks = {}) {
  const filename = path.resolve(__dirname, '../..', file);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText;
  const m = new Module(filename, module); m.filename = filename; m.paths = Module._nodeModulePaths(path.dirname(filename));
  m.require = function (key) { return Object.hasOwn(mocks, key) ? mocks[key] : Module.prototype.require.call(this, key); };
  m._compile(source, filename); return m.exports;
}

test('任务历史跨模块重载保留，隔离任务并限制为最近 30 天、100 条', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'scheduler-history-'));
  const oldCwd = process.cwd();
  try {
    process.chdir(home);
    delete global.__stockWatchHistoryPending; delete global.__stockWatchHistoryLastPrune;
    const h = loadTs('src/services/schedulerHistory.ts');
    const now = new Date();
    await Promise.all(Array.from({ length: 104 }, (_, i) => h.appendSchedulerHistory({ taskId: 'rsi-watch-30m-a', action: 'scheduled', outcome: 'success', durationMs: i })));
    await h.appendSchedulerHistory({ taskId: 'rsi-watch-60m-a', action: 'scheduled', outcome: 'started' });
    const dir = path.join(home, 'var/scheduler-history');
    assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
    const file = path.join(dir, `${now.toISOString().slice(0, 10)}.jsonl`);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    fs.appendFileSync(file, '{incomplete\n');
    const restarted = loadTs('src/services/schedulerHistory.ts');
    const result = await restarted.listSchedulerHistory('rsi-watch-30m-a', new Date(Date.now() + 1000));
    assert.equal(result.length, 100);
    assert.ok(result.every(e => e.taskId === 'rsi-watch-30m-a'));
    assert.equal((await restarted.listSchedulerHistory('rsi-watch-60m-a', new Date(Date.now() + 1000))).length, 1);
    assert.equal((await restarted.listSchedulerHistory('rsi-watch-30m-a', new Date(Date.now() + 31 * 86400000))).length, 0);
    assert.equal(h.historyFailureReason(new Error('SMTP secret person@example.test')), '执行失败，请检查服务端日志');
    assert.equal(h.historyFailureReason(new Error('request ETIMEDOUT person@example.test')), '错误代码：ETIMEDOUT');
  } finally { process.chdir(oldCwd); fs.rmSync(home, { recursive: true, force: true }); delete global.__stockWatchHistoryPending; delete global.__stockWatchHistoryLastPrune; }
});

test('历史接口只接受已知任务并限制 GET', async () => {
  const h = loadTs('src/pages/api/scheduler/history.api.ts', {
    '@/config/apiCatalog': { apiCatalog: [{ id: 'safe-task' }] },
    '@/services/schedulerHistory': { listSchedulerHistory: async () => [], SCHEDULER_HISTORY_DAYS: 30, SCHEDULER_HISTORY_LIMIT: 100 },
  }).default;
  async function invoke(method, taskId) { const out = {}; const res = { status(code) { out.status = code; return this; }, json(body) { out.body = body; return this; }, setHeader() {} }; await h({ method, query: { taskId } }, res); return out; }
  assert.equal((await invoke('POST', 'safe-task')).status, 405);
  assert.equal((await invoke('GET', '../../secret')).status, 400);
  assert.equal((await invoke('GET', 'safe-task')).body.retentionDays, 30);
});


test('历史文件设置每日上限，防止持续写入占满磁盘', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scheduler-history-limit-'));
  const oldCwd = process.cwd(), oldError = console.error;
  try {
    process.chdir(dir); console.error = () => {};
    delete global.__stockWatchHistoryPending; delete global.__stockWatchHistoryLastPrune; delete global.__stockWatchHistoryLastWriteWarning;
    const history = loadTs('src/services/schedulerHistory.ts');
    const logDir = path.join(dir, 'var/scheduler-history'); fs.mkdirSync(logDir, { recursive: true });
    const log = path.join(logDir, `${new Date().toISOString().slice(0, 10)}.jsonl`);
    fs.writeFileSync(log, Buffer.alloc(1024 * 1024, 32));
    await assert.rejects(history.appendSchedulerHistory({ taskId: 'task', action: 'start', outcome: 'success' }), /daily limit/);
    assert.equal(fs.statSync(log).size, 1024 * 1024);
  } finally { process.chdir(oldCwd); console.error = oldError; fs.rmSync(dir, { recursive: true, force: true }); delete global.__stockWatchHistoryPending; delete global.__stockWatchHistoryLastPrune; delete global.__stockWatchHistoryLastWriteWarning; }
});
