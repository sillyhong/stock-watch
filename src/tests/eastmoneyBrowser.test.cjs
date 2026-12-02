const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const ts = require('typescript');

test('browser operations are serialized and reused, then closed on idle; failures and disconnects recover', async () => {
  const previousState = global.__stockWatchEastmoneyBrowser;
  const realSetTimeout = global.setTimeout;
  const realClearTimeout = global.clearTimeout;
  const timers = [];
  let launches = 0, closes = 0, active = 0, maxActive = 0, disconnect;
  let firstRelease;
  const firstGate = new Promise(resolve => { firstRelease = resolve; });
  delete global.__stockWatchEastmoneyBrowser;
  global.setTimeout = (fn, ms) => { const timer = { fn, ms, cleared: false, unref() {} }; timers.push(timer); return timer; };
  global.clearTimeout = timer => { timer.cleared = true; };
  const fakeChromium = { launch: async () => {
    launches++;
    let connected = true;
    return {
      isConnected: () => connected,
      on: (event, fn) => { if (event === 'disconnected') disconnect = () => { connected = false; fn(); }; },
      close: async () => { closes++; connected = false; },
    };
  } };
  try {
    const file = path.resolve(__dirname, '../services/eastmoneyBrowser.ts');
    const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
    const mod = new Module(file, module); mod.filename = file; mod.paths = Module._nodeModulePaths(path.dirname(file));
    mod.require = function(request) { return request === 'playwright-core' ? { chromium: fakeChromium } : Module.prototype.require.call(this, request); };
    mod._compile(js, file);
    const { withEastmoneyBrowser } = mod.exports;
    const work = Array.from({length: 8}, (_, index) => withEastmoneyBrowser('/fixture', async () => {
      active++; maxActive = Math.max(maxActive, active);
      if (index === 0) await firstGate;
      active--; return index;
    }));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(launches, 1); assert.equal(active, 1);
    firstRelease();
    assert.deepEqual(await Promise.all(work), [0,1,2,3,4,5,6,7]);
    assert.equal(maxActive, 1); assert.equal(launches, 1);
    await assert.rejects(withEastmoneyBrowser('/fixture', async () => { throw new Error('fixture'); }), /fixture/);
    assert.equal(await withEastmoneyBrowser('/fixture', async () => 'recovered'), 'recovered');
    assert.equal(launches, 1);
    disconnect();
    await withEastmoneyBrowser('/fixture', async () => {});
    assert.equal(launches, 2);
    const idle = timers.filter(t => !t.cleared).at(-1);
    assert.equal(idle.ms, 15000); idle.fn();
    await global.__stockWatchEastmoneyBrowser.tail;
    assert.equal(closes, 1);
    await withEastmoneyBrowser('/fixture', async () => {});
    assert.equal(launches, 3);
    const last = timers.filter(t => !t.cleared).at(-1); last.fn();
    await global.__stockWatchEastmoneyBrowser.tail;
    assert.equal(closes, 2);
  } finally {
    global.setTimeout = realSetTimeout; global.clearTimeout = realClearTimeout;
    if (previousState === undefined) delete global.__stockWatchEastmoneyBrowser;
    else global.__stockWatchEastmoneyBrowser = previousState;
  }
});

test('low Linux memory rejects before launching Chrome and the queue recovers', async () => {
  const previousState = global.__stockWatchEastmoneyBrowser;
  delete global.__stockWatchEastmoneyBrowser;
  let memory = 'MemAvailable:    500000 kB\n', launches = 0;
  const file = path.resolve(__dirname, '../services/eastmoneyBrowser.ts');
  const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const mod = new Module(file, module); mod.filename = file; mod.paths = Module._nodeModulePaths(path.dirname(file));
  mod.require = function(request) {
    if (request === 'node:fs') return { readFileSync: () => memory };
    if (request === 'node:os') return { platform: () => 'linux' };
    if (request === 'playwright-core') return { chromium: { launch: async () => { launches++; return { isConnected: () => true, on() {}, async close() {} }; } } };
    return Module.prototype.require.call(this, request);
  };
  try {
    mod._compile(js, file);
    assert.equal(mod.exports.isBrowserMemoryInsufficient('MemAvailable: 524287 kB\n'), true);
    assert.equal(mod.exports.isBrowserMemoryInsufficient('MemAvailable: 524288 kB\n'), false);
    assert.equal(mod.exports.isBrowserMemoryInsufficient('missing'), false);
    await assert.rejects(mod.exports.withEastmoneyBrowser('/fixture', async () => {}), /EASTMONEY_BROWSER_MEMORY_LOW/);
    assert.equal(launches, 0);
    memory = 'MemAvailable:    600000 kB\n';
    assert.equal(await mod.exports.withEastmoneyBrowser('/fixture', async () => 'ok'), 'ok');
    assert.equal(launches, 1);
    clearTimeout(global.__stockWatchEastmoneyBrowser.idleTimer);
  } finally {
    if (previousState === undefined) delete global.__stockWatchEastmoneyBrowser;
    else global.__stockWatchEastmoneyBrowser = previousState;
  }
});
