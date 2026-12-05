const assert = require('assert').strict;
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const filename = path.join(process.cwd(), 'src/app/boards/boardDirectoryCache.ts');
const loaded = new Module(filename, module);
loaded.filename = filename;
loaded.paths = Module._nodeModulePaths(path.dirname(filename));
loaded._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, filename);

const { BOARD_DIRECTORY_TTL_MS, isBoardDirectoryCacheFresh, readBoardDirectoryCache, writeBoardDirectoryCache } = loaded.exports;
const data = new Map();
const storage = {
  getItem: (key) => data.get(key) ?? null,
  setItem: (key, value) => data.set(key, value),
};
const now = Date.UTC(2026, 11, 3);

for (const [market, code] of [['A', 'BK1128'], ['HK', 'MK0105'], ['US', 'MK0216']]) {
  const cache = { version: 1, market, fetchedAt: now, boards: [{ code, name: '示例板块', categories: ['市场分类'] }] };
  assert.equal(writeBoardDirectoryCache(cache, storage), true);
  assert.deepEqual(readBoardDirectoryCache(market, storage), cache);
  assert.equal(isBoardDirectoryCacheFresh(cache, now + BOARD_DIRECTORY_TTL_MS - 1), true);
  assert.equal(isBoardDirectoryCacheFresh(cache, now + BOARD_DIRECTORY_TTL_MS), false);
}

data.set('stock-watch:board-directory:v1:HK', JSON.stringify({ version: 1, market: 'HK', fetchedAt: now, boards: [{ code: 'BK1128', name: '错市场', categories: [] }] }));
assert.equal(readBoardDirectoryCache('HK', storage), null, 'ignore a cache entry with codes from another market');
assert.equal(writeBoardDirectoryCache({ version: 1, market: 'US', fetchedAt: now, boards: [] }, storage), false);
assert.equal(readBoardDirectoryCache('A', { getItem() { throw new Error('storage disabled'); }, setItem() {} }), null);
assert.equal(writeBoardDirectoryCache({ version: 1, market: 'A', fetchedAt: now, boards: [{ code: 'BK1128', name: '示例', categories: [] }] }, { getItem() { return null; }, setItem() { throw new Error('quota exceeded'); } }), false);

console.log('Board directory cache market isolation, TTL and storage failure tests passed');
