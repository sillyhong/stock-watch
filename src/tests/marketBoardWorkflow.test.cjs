const assert = require('assert').strict;
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const ts = require('typescript');
const root = process.cwd();
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'market-board-workflow-'));
const originalLoad = Module._load;
const originalFetch = global.fetch;
function compile(file, mocks = {}) {
  const filename = path.join(root, file);
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.paths = Module._nodeModulePaths(path.dirname(filename));
  Module._load = function(request, parent, main) {
    return Object.prototype.hasOwnProperty.call(mocks, request) ? mocks[request] : originalLoad.call(this, request, parent, main);
  };
  try { loaded._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText, filename); }
  finally { Module._load = originalLoad; }
  return loaded.exports;
}
function response() { return { statusCode: 200, setHeader() {}, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } }; }
const rows = new Map();
const database = { async query(sql, options = {}) {
  const p = options.replacements || {};
  if (sql.startsWith('CREATE')) return [];
  if (sql.startsWith('SHOW')) return [{ Field: 'market' }];
  if (sql.startsWith('INSERT')) { if (!rows.has(p.taskId)) rows.set(p.taskId, { task_id: p.taskId, market: p.market, sources: p.sources, version: 1 }); return []; }
  if (sql.startsWith('SELECT')) return rows.has(p.taskId) ? [{ ...rows.get(p.taskId) }] : [];
  if (sql.startsWith('UPDATE')) { const row = rows.get(p.taskId); if (!row || row.version !== p.version) return [null, { affectedRows: 0 }]; row.sources = p.sources; row.version++; return [null, { affectedRows: 1 }]; }
  throw new Error('Unexpected SQL');
} };
async function run() {
  fs.mkdirSync(path.join(temp, 'src/pages/data'), { recursive: true });
  fs.cpSync(path.join(root, 'src/pages/data/stock-pools'), path.join(temp, 'src/pages/data/stock-pools'), { recursive: true });
  fs.cpSync(path.join(root, 'src/pages/data/astock'), path.join(temp, 'src/pages/data/astock'), { recursive: true });
  fs.mkdirSync(path.join(temp, 'src/pages/utils'), { recursive: true });
  fs.copyFileSync(path.join(root, 'src/pages/utils/stockList.ts'), path.join(temp, 'src/pages/utils/stockList.ts'));
  process.chdir(temp);
  const definitions = compile('src/config/eastmoneyMarketBoards.ts');
  const boardsHandler = compile('src/pages/api/eastmoney/boards.api.ts', {
    '@/config/eastmoneyMarketBoards': definitions,
    '@/services/eastmoneyBoardFallback': { loadFallbackBoards: async () => { throw new Error('not used'); } },
    '@/services/eastmoneyBoardCache': { readBoardCache: async () => null, writeBoardCache: async () => {} },
  }).default;
  for (const [market, code] of [['HK', 'MK0105'], ['US', 'MK0216']]) {
    const list = response(); await boardsHandler({ method: 'GET', query: { market } }, list);
    assert.equal(list.statusCode, 200); assert.ok(list.body.boards.some((board) => board.code === code));
  }
  const invalidList = response(); await boardsHandler({ method: 'GET', query: { market: 'invalid' } }, invalidList);
  assert.equal(invalidList.statusCode, 400);
  const calls = [];
  const mapping = { startFutuMappingJob: (fileName, codes, scope) => { calls.push({ fileName, codes, scope }); return { fileName, status: 'running', total: codes.length }; }, getFutuMappingStatus: async () => null };
  const handler = compile('src/pages/api/eastmoney/board-stocks.api.ts', {
    '@/config/eastmoneyMarketBoards': definitions,
    '@/services/futuMappingService': mapping,
    '@/services/futuStockPoolLocator': { invalidateFutuStockPoolIndex: () => {} },
    '@/services/eastmoneyBoardFallback': { loadFallbackBoardStocks: async () => ({ boardName: 'CPO概念', stocks: [{ code: '000070', market: 0, name: '特发信息', price: null, changePercent: null }] }) },
    '@/services/tencentBoardQuotes': { addTencentBoardQuotes: async (stocks) => ({ stocks: stocks.map((stock) => ({ ...stock, quoteTime: null })), quoteCount: 0 }) },
  }).default;
  let fail = false;
  let invalid = false;
  let incomplete = false;
  let limited = false;
  let socketFailure = false;
  let gatewayFailure = false;
  let requestCount = 0;
  global.fetch = async (url) => {
    requestCount++;
    const parsed = new URL(String(url));
    const filter = parsed.searchParams.get('fs');
    if (limited) return { ok: false, status: 429 };
    if (socketFailure) throw Object.assign(new Error('fetch failed'), { cause: { code: 'UND_ERR_SOCKET' } });
    if (gatewayFailure) {
      if (parsed.hostname === 'push2.eastmoney.com') return { ok: false, status: 502 };
      throw Object.assign(new Error('fetch failed'), { cause: { code: 'UND_ERR_SOCKET' } });
    }
    if (fail) throw new Error('offline');
    if (filter === 'b:MK0105') return { ok: true, text: async () => JSON.stringify({ rc: 0, data: null }) };
    const stocks = filter === 'b:DLMK0105'
      ? [{ f12: '00700', f13: 128, f14: '腾讯控股', f2: 450, f3: 1 }]
      : filter === 'b:MK0216'
        ? [{ f12: 'AAPL', f13: invalid ? 116 : 105, f14: '苹果', f2: 200, f3: 2 }, { f12: 'TEST', f13: 107, f14: '美股测试', f2: 10, f3: -1 }]
        : [];
    return { ok: true, text: async () => JSON.stringify({ rc: 0, data: { total: stocks.length + (incomplete && filter === 'b:MK0216' ? 1 : 0), diff: stocks } }) };
  };
  async function request(query) { const res = response(); await handler({ method: 'GET', query }, res); return res; }
  const hkPreview = await request({ market: 'HK', bkCode: 'MK0105', preview: 'true' });
  assert.equal(hkPreview.statusCode, 200); assert.equal(hkPreview.body.quoteSource, 'eastmoney-delayed'); assert.deepEqual(hkPreview.body.codes, ['116.00700']);
  assert.equal(calls.length, 0, 'preview must not write or start mapping');
  const hk = await request({ market: 'HK', bkCode: 'MK0105', fileName: 'test_hk_mk0105' });
  assert.equal(hk.statusCode, 200); assert.equal(hk.body.filePath, 'src/pages/data/stock-pools/HK/test_hk_mk0105.ts');
  assert.deepEqual(calls.pop(), { fileName: 'test_hk_mk0105', codes: ['116.00700'], scope: 'HK' });
  const us = await request({ market: 'US', bkCode: 'MK0216', fileName: 'test_us_mk0216' });
  assert.equal(us.statusCode, 200); assert.deepEqual(us.body.codes, ['105.AAPL', '107.TEST']);
  assert.deepEqual(calls.pop(), { fileName: 'test_us_mk0216', codes: ['105.AAPL', '107.TEST'], scope: 'US' });
  let requestedScope;
  const statusHandler = compile('src/pages/api/eastmoney/futu-mapping.api.ts', { '@/services/futuMappingService': { getFutuMappingStatus: async (_name, scope) => { requestedScope = scope; return { status: 'running' }; } } }).default;
  for (const scope of ['HK', 'US']) {
    const status = response(); await statusHandler({ method: 'GET', query: { fileName: 'test', market: scope } }, status);
    assert.equal(status.statusCode, 200); assert.equal(requestedScope, scope);
  }
  const usPath = path.join(temp, us.body.filePath); const saved = fs.readFileSync(usPath, 'utf8');
  const hkPath = path.join(temp, hk.body.filePath); const hkSaved = fs.readFileSync(hkPath, 'utf8');
  limited = true; requestCount = 0;
  const rateLimited = await request({ market: 'HK', bkCode: 'MK0105', fileName: 'test_hk_mk0105' });
  assert.equal(rateLimited.statusCode, 502); assert.equal(requestCount, 1, 'rate limiting must not trigger alternate or delayed requests');
  assert.equal(fs.readFileSync(hkPath, 'utf8'), hkSaved); limited = false;
  socketFailure = true; requestCount = 0;
  const aFallback = await request({ market: 'A', bkCode: 'BK1128', preview: 'true' });
  assert.equal(aFallback.statusCode, 200); assert.equal(aFallback.body.degraded, true); assert.equal(aFallback.body.source, 'eastmoney-f10');
  assert.equal(requestCount, 1, 'A fallback must not retry push2 after a socket failure');
  assert.equal(calls.length, 0, 'degraded A preview must not start a Futu mapping job');
  requestCount = 0;
  const socketClosed = await request({ market: 'HK', bkCode: 'MK0105', fileName: 'test_hk_mk0105' });
  assert.equal(socketClosed.statusCode, 502); assert.equal(requestCount, 1, 'socket hang up must trip the circuit without mirror or delayed-source retries');
  assert.match(socketClosed.body.error, /UND_ERR_SOCKET/);
  assert.equal(fs.readFileSync(hkPath, 'utf8'), hkSaved); socketFailure = false;
  gatewayFailure = true; requestCount = 0;
  const failedMirror = await request({ market: 'HK', bkCode: 'MK0105', fileName: 'test_hk_mk0105' });
  assert.equal(failedMirror.statusCode, 502); assert.equal(requestCount, 2, 'a 502 may try one mirror, then must stop');
  assert.match(failedMirror.body.error, /HTTP 502.*备用节点连接失败.*UND_ERR_SOCKET/);
  assert.equal(fs.readFileSync(hkPath, 'utf8'), hkSaved); gatewayFailure = false;
  invalid = true; const wrongMarket = await request({ market: 'US', bkCode: 'MK0216', fileName: 'test_us_mk0216' });
  assert.equal(wrongMarket.statusCode, 502); assert.equal(fs.readFileSync(usPath, 'utf8'), saved); invalid = false;
  incomplete = true; const partial = await request({ market: 'US', bkCode: 'MK0216', fileName: 'test_us_mk0216' });
  assert.equal(partial.statusCode, 502); assert.equal(fs.readFileSync(usPath, 'utf8'), saved); incomplete = false;
  fail = true; const offline = await request({ market: 'US', bkCode: 'MK0216', fileName: 'test_us_mk0216' });
  assert.equal(offline.statusCode, 502); assert.equal(fs.readFileSync(usPath, 'utf8'), saved); fail = false;
  const conflict = await request({ market: 'US', bkCode: 'MK0217', fileName: 'test_us_mk0216' });
  // This board's fixture is empty, so use the existing board to test a protected user file.
  assert.equal(conflict.statusCode, 502);
  const custom = path.join(temp, 'src/pages/data/stock-pools/US/custom.ts'); fs.writeFileSync(custom, 'export const stocks = ["105.AAPL"];\n');
  const protectedFile = await request({ market: 'US', bkCode: 'MK0216', fileName: 'custom' });
  assert.equal(protectedFile.statusCode, 409); assert.equal(fs.readFileSync(custom, 'utf8'), 'export const stocks = ["105.AAPL"];\n');
  assert.equal((await request({ market: 'HK', bkCode: 'MK0216' })).statusCode, 400);
  const catalog = compile('src/config/apiCatalog.ts');
  const service = compile('src/services/stockPoolService.ts', { '@/config/apiCatalog': catalog, '@/services/lib/database': { __esModule: true, default: database }, '@/services/futuMappingService': mapping, '@/services/futuStockPoolLocator': { invalidateFutuStockPoolIndex: () => {} } });
  const sources = await service.listStockSources();
  assert.ok(sources.some((s) => s.id === 'sector:HK/test_hk_mk0105' && s.boardCode === 'MK0105' && s.scope === 'snapshot'));
  assert.ok(sources.some((s) => s.id === 'sector:US/test_us_mk0216' && s.boardCode === 'MK0216' && s.scope === 'snapshot'));
  for (const [taskId, source, expected] of [
    ['rsi-watch-15m-hk', 'sector:HK/test_hk_mk0105', ['116.00700']],
    ['rsi-watch-30m-us', 'sector:US/test_us_mk0216', ['105.AAPL', '107.TEST']],
  ]) {
    const pool = await service.getTaskPool(taskId);
    await service.updateTaskPool(taskId, [source], pool.version);
    assert.deepEqual(await service.getTaskStocks(taskId), expected);
  }
  await assert.rejects(service.updateTaskPool('rsi-watch-15m-hk', ['sector:US/test_us_mk0216'], (await service.getTaskPool('rsi-watch-15m-hk')).version));
  console.log('HK and US board preview, save, mapping scope and task workflow tests passed');
}
run().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => { global.fetch = originalFetch; process.chdir(root); fs.rmSync(temp, { recursive: true, force: true }); });
