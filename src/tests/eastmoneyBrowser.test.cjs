const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const ts = require('typescript');
const tick = () => new Promise(resolve => setImmediate(resolve));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function loadTs(relative, mocks = {}) {
  const file = path.resolve(__dirname, '../..', relative);
  const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const mod = new Module(file, module); mod.filename = file; mod.paths = Module._nodeModulePaths(path.dirname(file));
  mod.require = function(request) { return Object.prototype.hasOwnProperty.call(mocks, request) ? mocks[request] : Module.prototype.require.call(this, request); };
  mod._compile(js, file);
  return mod.exports;
}
function fixture(settings) {
  delete global.__stockWatchEastmoneyBrowser;
  let launches = 0, closes = 0, disconnect;
  const fake = { chromium: { launch: async () => {
    launches++;
    let connected = true;
    return { isConnected: () => connected, on: (event, fn) => { if (event === 'disconnected') disconnect = () => { connected = false; fn(); }; }, close: async () => { closes++; connected = false; } };
  } } };
  const mod = loadTs('src/services/eastmoneyBrowser.ts', { 'playwright-core': fake, './eastmoneyConfig': { getEastmoneyBrowserSettings: () => settings, refreshEastmoneySettings: async () => settings } });
  return { run: mod.withEastmoneyBrowser, launches: () => launches, closes: () => closes, disconnect: () => disconnect() };
}
function cleanup() {
  const state = global.__stockWatchEastmoneyBrowser;
  if (state?.idleTimer) clearTimeout(state.idleTimer);
  delete global.__stockWatchEastmoneyBrowser;
}

test('default one-page limit reuses one browser, isolates failures and closes on idle', async () => {
  const f = fixture({ idleMs: 20, pageConcurrency: 1, queueTimeoutMs: 1000 });
  let release, active = 0, peak = 0;
  const gate = new Promise(resolve => { release = resolve; });
  try {
    const items = Array.from({ length: 8 }, (_, i) => f.run('/fixture', async () => { active++; peak = Math.max(peak, active); if (!i) await gate; active--; return i; }));
    await tick(); assert.equal(active, 1); assert.equal(f.launches(), 1);
    release(); assert.deepEqual(await Promise.all(items), [0,1,2,3,4,5,6,7]);
    assert.equal(peak, 1); assert.equal(f.launches(), 1);
    await assert.rejects(f.run('/fixture', async () => { throw new Error('fixture'); }), /fixture/);
    assert.equal(await f.run('/fixture', async () => 'recovered'), 'recovered');
    await sleep(40); assert.equal(f.closes(), 1);
    await f.run('/fixture', async () => {}); assert.equal(f.launches(), 2);
    f.disconnect(); await f.run('/fixture', async () => {}); assert.equal(f.launches(), 3);
  } finally { cleanup(); }
});

test('configured parallel pages share one launch and obey the limit', async () => {
  const f = fixture({ idleMs: 1000, pageConcurrency: 2, queueTimeoutMs: 1000 });
  let release, active = 0, peak = 0; const gate = new Promise(resolve => { release = resolve; });
  try {
    const tasks = Array.from({ length: 5 }, (_, i) => f.run('/fixture', async () => { active++; peak = Math.max(peak, active); await gate; active--; return i; }));
    await tick(); assert.equal(active, 2); assert.equal(f.launches(), 1);
    release(); assert.deepEqual(await Promise.all(tasks), [0,1,2,3,4]);
    assert.equal(peak, 2); assert.equal(f.launches(), 1);
  } finally { cleanup(); }
});

test('queue timeout removes waiting work and never executes it later', async () => {
  const f = fixture({ idleMs: 1000, pageConcurrency: 1, queueTimeoutMs: 30 });
  let release, ran = false; const gate = new Promise(resolve => { release = resolve; });
  try {
    const first = f.run('/fixture', async () => { await gate; return 'first'; });
    const timed = f.run('/fixture', async () => { ran = true; });
    await assert.rejects(timed, /EASTMONEY_BROWSER_QUEUE_TIMEOUT/);
    release(); assert.equal(await first, 'first');
    assert.equal(await f.run('/fixture', async () => 'after'), 'after');
    assert.equal(ran, false); assert.equal(f.launches(), 1);
  } finally { release?.(); cleanup(); }
});

test('a different browser executable waits for current work before replacement', async () => {
  const f = fixture({ idleMs: 1000, pageConcurrency: 2, queueTimeoutMs: 1000 });
  let release; const gate = new Promise(resolve => { release = resolve; });
  try {
    const first = f.run('/first', async () => { await gate; return 1; });
    const second = f.run('/second', async () => 2);
    await tick(); assert.equal(f.launches(), 1); assert.equal(f.closes(), 0);
    release(); assert.deepEqual(await Promise.all([first,second]), [1,2]);
    assert.equal(f.launches(), 2); assert.equal(f.closes(), 1);
  } finally { release?.(); cleanup(); }
});

test('new work waits for an idle browser to finish closing before launching another', async () => {
  delete global.__stockWatchEastmoneyBrowser;
  let launches = 0, releaseClose, notifyClose;
  const closeStarted = new Promise(resolve => { notifyClose = resolve; });
  const closeGate = new Promise(resolve => { releaseClose = resolve; });
  const fake = { chromium: { launch: async () => {
    launches++;
    return { isConnected: () => true, on() {}, close: async () => { notifyClose(); await closeGate; } };
  } } };
  const { withEastmoneyBrowser } = loadTs('src/services/eastmoneyBrowser.ts', { 'playwright-core': fake, './eastmoneyConfig': { getEastmoneyBrowserSettings: () => ({ idleMs: 10, pageConcurrency: 1, queueTimeoutMs: 1000 }), refreshEastmoneySettings: async () => {} } });
  try {
    await withEastmoneyBrowser('/fixture', async () => {});
    await closeStarted;
    const second = withEastmoneyBrowser('/fixture', async () => 'ok');
    await tick(); assert.equal(launches, 1);
    releaseClose(); assert.equal(await second, 'ok'); assert.equal(launches, 2);
  } finally { releaseClose(); cleanup(); }
});

test('a failed close never starts a second live browser', async () => {
  delete global.__stockWatchEastmoneyBrowser;
  let launches = 0, shouldFail = true;
  const fake = { chromium: { launch: async () => {
    launches++;
    return { isConnected: () => true, on() {}, close: async () => { if (shouldFail) throw new Error('close failed'); } };
  } } };
  const { withEastmoneyBrowser } = loadTs('src/services/eastmoneyBrowser.ts', { 'playwright-core': fake, './eastmoneyConfig': { getEastmoneyBrowserSettings: () => ({ idleMs: 1000, pageConcurrency: 1, queueTimeoutMs: 1000 }), refreshEastmoneySettings: async () => {} } });
  try {
    await withEastmoneyBrowser('/first', async () => {});
    await assert.rejects(withEastmoneyBrowser('/second', async () => {}), /close failed/);
    assert.equal(launches, 1);
    shouldFail = false;
    assert.equal(await withEastmoneyBrowser('/second', async () => 'ok'), 'ok');
    assert.equal(launches, 2);
  } finally { cleanup(); }
});
