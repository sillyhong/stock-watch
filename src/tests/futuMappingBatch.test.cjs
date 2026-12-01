const assert = require('assert').strict;
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const root = process.cwd();
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'futu-batch-test-'));
try {
  fs.mkdirSync(path.join(temp, 'src/pages/data/stock-pools/A'), { recursive: true });
  fs.mkdirSync(path.join(temp, 'src/pages/data/futu-mappings/A'), { recursive: true });
  fs.symlinkSync(path.join(root, 'src/services'), path.join(temp, 'src/services'));
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(temp, 'node_modules'));
  const codes = ['0.000001', '0.000002', '0.000003', '0.000004', '0.000005'];
  fs.writeFileSync(path.join(temp, 'src/pages/data/stock-pools/A/board.ts'), `export const stocks = ${JSON.stringify(codes)};`);
  const info = code => ({ stockCode: code, stockId: `123${code}`, name: code, marketLabel: 'SZ', marketType: 4 });
  const mapping = (name, stocks) => ({ version: 1, fileName: name, updatedAt: '2020-01-01T00:00:00Z', stocks, failures: [] });
  fs.writeFileSync(path.join(temp, 'src/pages/data/futu-mappings/A/board.json'), JSON.stringify(mapping('board', { [codes[0]]: info('000001') })));
  fs.writeFileSync(path.join(temp, 'src/pages/data/futu-mappings/A/other.json'), JSON.stringify(mapping('other', { [codes[1]]: info('000002') })));
  const preload = path.join(temp, 'mock.cjs');
  fs.writeFileSync(preload, `const axios = require(${JSON.stringify(require.resolve('axios'))});
    axios.get = async (url, opts) => {
      if (!url.includes('/search-stock/predict')) throw new Error('unexpected fallback request');
      const code = opts.params.keyword;
      if (code === '000004') { const e = new Error('limited'); e.isAxiosError = true; e.response = { status: 429 }; throw e; }
      if (code !== '000003') throw new Error('unexpected search ' + code);
      return { data: { code: 0, data: { quote: [{ stockSymbol: code, stockName: code, stockId: '123000003', market: 'sz', marketType: 4 }] } } };
    };`);
  const result = spawnSync(process.execPath, ['--require', preload, path.join(root, 'scripts/futu-map-boards.cjs')], {
    cwd: temp, encoding: 'utf8', timeout: 20000, env: { ...process.env, FUTU_MAPPING_INTERVAL_MS: '2000' },
  });
  assert.equal(result.status, 1, result.stderr);
  assert.ok(fs.existsSync(path.join(temp, 'src/pages/data/futu-mappings/.batch-state.json')), `${result.stdout}\n${result.stderr}`);
  const state = JSON.parse(fs.readFileSync(path.join(temp, 'src/pages/data/futu-mappings/.batch-state.json'), 'utf8'));
  assert.deepEqual([state.total, state.processed, state.skipped, state.reused, state.fetched, state.failed, state.requests], [5, 4, 1, 1, 1, 1, 2]);
  assert.equal(state.status, 'stopped');
  assert.equal(state.restricted, true);
  const board = JSON.parse(fs.readFileSync(path.join(temp, 'src/pages/data/futu-mappings/A/board.json'), 'utf8'));
  assert.ok(board.stocks[codes[1]] && board.stocks[codes[2]]);
  assert.equal(board.failures[0].secid, codes[3]);
  assert.ok(!board.stocks[codes[4]]);
  assert.ok(!fs.existsSync(path.join(temp, 'src/pages/data/futu-mappings/.bulk.lock')));
  fs.writeFileSync(preload, `const axios = require(${JSON.stringify(require.resolve('axios'))});
    axios.get = async (url, opts) => {
      const code = opts.params.keyword;
      if (!['000004', '000005'].includes(code)) throw new Error('unexpected repeated search ' + code);
      return { data: { code: 0, data: { quote: [{ stockSymbol: code, stockName: code, stockId: '123' + code, market: 'sz', marketType: 4 }] } } };
    };`);
  const retry = spawnSync(process.execPath, ['--require', preload, path.join(root, 'scripts/futu-map-boards.cjs')], {
    cwd: temp, encoding: 'utf8', timeout: 20000, env: { ...process.env, FUTU_MAPPING_INTERVAL_MS: '2000' },
  });
  assert.equal(retry.status, 0, `${retry.stdout}\n${retry.stderr}`);
  const final = JSON.parse(fs.readFileSync(path.join(temp, 'src/pages/data/futu-mappings/.batch-state.json'), 'utf8'));
  assert.deepEqual([final.processed, final.skipped, final.fetched, final.failed, final.requests], [5, 3, 2, 0, 2]);
  assert.equal(final.status, 'complete');
  const repaired = JSON.parse(fs.readFileSync(path.join(temp, 'src/pages/data/futu-mappings/A/board.json'), 'utf8'));
  assert.deepEqual(repaired.failures, []);
  assert.equal(Object.keys(repaired.stocks).length, 5);
  console.log('futu incremental batch and rate-limit test passed');
} finally { fs.rmSync(temp, { recursive: true, force: true }); }
