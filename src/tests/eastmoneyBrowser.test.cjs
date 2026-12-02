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
  const mod = loadTs('src/services/eastmoneyBrowser.ts', { 'playwright-core': fake, './eastmoneyConfig': { getEastmoneyBrowserSettings: () => settings } });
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

test('settings use defaults, accept bounded overrides and reject invalid values', () => {
  const keys = ['EASTMONEY_BROWSER_IDLE_MS','EASTMONEY_BROWSER_PAGE_CONCURRENCY','EASTMONEY_BROWSER_QUEUE_TIMEOUT_MS','EASTMONEY_STOCK_BATCH_SIZE'];
  const old = Object.fromEntries(keys.map(k => [k, process.env[k]])); const warn = console.warn; console.warn = () => {};
  try {
    keys.forEach(k => delete process.env[k]); const c=loadTs('src/services/eastmoneyConfig.ts');
    assert.deepEqual(c.getEastmoneyBrowserSettings(), {idleMs:15000,pageConcurrency:1,queueTimeoutMs:300000}); assert.equal(c.getEastmoneyStockBatchSize(),8);
    Object.assign(process.env,{EASTMONEY_BROWSER_IDLE_MS:'0',EASTMONEY_BROWSER_PAGE_CONCURRENCY:'3',EASTMONEY_BROWSER_QUEUE_TIMEOUT_MS:'6000',EASTMONEY_STOCK_BATCH_SIZE:'5'});
    assert.deepEqual(c.getEastmoneyBrowserSettings(), {idleMs:0,pageConcurrency:3,queueTimeoutMs:6000}); assert.equal(c.getEastmoneyStockBatchSize(),5);
    Object.assign(process.env,{EASTMONEY_BROWSER_IDLE_MS:'-1',EASTMONEY_BROWSER_PAGE_CONCURRENCY:'9',EASTMONEY_BROWSER_QUEUE_TIMEOUT_MS:'50',EASTMONEY_STOCK_BATCH_SIZE:'abc'});
    assert.deepEqual(c.getEastmoneyBrowserSettings(), {idleMs:15000,pageConcurrency:1,queueTimeoutMs:300000}); assert.equal(c.getEastmoneyStockBatchSize(),8);
  } finally { console.warn=warn; for (const k of keys) old[k]===undefined ? delete process.env[k] : process.env[k]=old[k]; }
});

test('platform environment loads browser settings and respects inherited overrides', () => {
  const os = require('node:os'); const { loadPlatformEnvironment } = require('../services/lib/loadPlatformEnvironment');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'browser-env-test-'));
  const keys=['NODE_ENV','EASTMONEY_BROWSER_PATH','EASTMONEY_BROWSER_IDLE_MS','EASTMONEY_BROWSER_PAGE_CONCURRENCY','EASTMONEY_BROWSER_QUEUE_TIMEOUT_MS','EASTMONEY_STOCK_BATCH_SIZE'];
  const old=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
  try {
    fs.mkdirSync(path.join(dir,'config')); fs.writeFileSync(path.join(dir,'config','.env.production.local'), 'EASTMONEY_BROWSER_PATH=/fixture/chrome\nEASTMONEY_BROWSER_IDLE_MS=6000\nEASTMONEY_BROWSER_PAGE_CONCURRENCY=2\nEASTMONEY_BROWSER_QUEUE_TIMEOUT_MS=7000\nEASTMONEY_STOCK_BATCH_SIZE=3\n');
    keys.forEach(k=>delete process.env[k]); process.env.NODE_ENV='production'; process.env.EASTMONEY_STOCK_BATCH_SIZE='4'; loadPlatformEnvironment(dir);
    assert.equal(process.env.EASTMONEY_BROWSER_PATH,'/fixture/chrome'); assert.equal(process.env.EASTMONEY_BROWSER_IDLE_MS,'6000'); assert.equal(process.env.EASTMONEY_BROWSER_PAGE_CONCURRENCY,'2'); assert.equal(process.env.EASTMONEY_BROWSER_QUEUE_TIMEOUT_MS,'7000'); assert.equal(process.env.EASTMONEY_STOCK_BATCH_SIZE,'4');
  } finally { for(const k of keys) old[k]===undefined ? delete process.env[k] : process.env[k]=old[k]; fs.rmSync(dir,{recursive:true,force:true}); }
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
  const { withEastmoneyBrowser } = loadTs('src/services/eastmoneyBrowser.ts', { 'playwright-core': fake, './eastmoneyConfig': { getEastmoneyBrowserSettings: () => ({ idleMs: 10, pageConcurrency: 1, queueTimeoutMs: 1000 }) } });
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
  const { withEastmoneyBrowser } = loadTs('src/services/eastmoneyBrowser.ts', { 'playwright-core': fake, './eastmoneyConfig': { getEastmoneyBrowserSettings: () => ({ idleMs: 1000, pageConcurrency: 1, queueTimeoutMs: 1000 }) } });
  try {
    await withEastmoneyBrowser('/first', async () => {});
    await assert.rejects(withEastmoneyBrowser('/second', async () => {}), /close failed/);
    assert.equal(launches, 1);
    shouldFail = false;
    assert.equal(await withEastmoneyBrowser('/second', async () => 'ok'), 'ok');
    assert.equal(launches, 2);
  } finally { cleanup(); }
});
