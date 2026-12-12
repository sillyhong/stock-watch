const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const ts = require('typescript');

const file = path.resolve(__dirname, '../pages/utils/dataCenterFormatting.ts');
const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const loaded = new Module(file, module);
loaded.filename = file;
loaded.paths = Module._nodeModulePaths(path.dirname(file));
loaded._compile(output, file);

const { formatStockPrice } = loaded.exports;

test('stock prices display exactly two decimals without changing source data', () => {
  assert.equal(formatStockPrice(10), '10.00');
  assert.equal(formatStockPrice('10.236'), '10.24');
  assert.equal(formatStockPrice('0.5'), '0.50');
  assert.equal(formatStockPrice(null), '-');
  assert.equal(formatStockPrice('not-a-price'), 'not-a-price');
});
