const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const ts = require('typescript');

function loadFormatter() {
  const file = path.resolve(__dirname, '../pages/utils/formatKlines.ts');
  const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
  const loaded = new Module(file, module);
  loaded.filename = file;
  loaded.paths = Module._nodeModulePaths(path.dirname(file));
  const mocks = { '../interface': {}, '../interface/futu': {} };
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (Object.prototype.hasOwnProperty.call(mocks, request)) return mocks[request];
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    loaded._compile(js, file);
  } finally {
    Module._load = originalLoad;
  }
  return loaded.exports.formatKlinesData;
}

test('reads volume, turnover, and amplitude from standard Eastmoney/direct Futu columns', () => {
  const formatKlinesData = loadFormatter();
  const formatted = formatKlinesData({ klines: ['2026-12-04,10,11,12,9,5738800,1448369996.29,2.14,0.02,0.22,0.5'] });
  assert.equal(formatted.full_klines[0].volume, 5738800);
  assert.equal(formatted.full_klines[0].volume_money, 1448369996.29);
  assert.equal(formatted.full_klines[0].zf, 2.14);
});

test('reads normalized 14-column Futu K lines from the standard OHLCV positions', () => {
  const formatKlinesData = loadFormatter();
  const formatted = formatKlinesData({ klines: ['2026-12-04,10,11,12,9,5738800,1448369996.29,2.14,0.02,0.22,0.5,5738800,1448369996.29,2.14'] });
  assert.equal(formatted.full_klines[0].volume, 5738800);
  assert.equal(formatted.full_klines[0].volume_money, 1448369996.29);
  assert.equal(formatted.full_klines[0].zf, 2.14);
});

test('reads 14-column Eastmoney rows from standard OHLCV positions, not trailing fields', () => {
  const formatKlinesData = loadFormatter();
  const formatted = formatKlinesData({ klines: ['2026-12-04,10,11,12,9,5738800,1448369996.29,2.14,0.02,0.22,0.5,111,222,333'] });
  assert.equal(formatted.full_klines[0].volume, 5738800);
  assert.equal(formatted.full_klines[0].volume_money, 1448369996.29);
  assert.equal(formatted.full_klines[0].zf, 2.14);
});
