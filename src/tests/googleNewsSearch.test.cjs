const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const ts = require('typescript');

const filename = path.resolve(__dirname, '../services/googleSearch.ts');
const loaded = new Module(filename, module);
loaded.filename = filename;
loaded.paths = Module._nodeModulePaths(path.dirname(filename));
loaded._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, filename);
const { buildGoogleNewsSearchUrl } = loaded.exports;

test('Google news query preserves the quoted, escaped domain suffix', () => {
  const title = 'Morning Bid: Great, now we have to watch Nvidia 23 hours a day';
  const url = buildGoogleNewsSearchUrl(title);

  const query = new URL(url).searchParams.get('q');
  const expectedQuery = title + " 'www" + String.fromCharCode(92) + ".straitstimes.com'";
  assert.equal(query, expectedQuery);
  assert.equal(query.split(String.fromCharCode(92)).length - 1, 1);
  assert.match(url, /%5C/i);
});

test('Google news query is omitted when the title is empty', () => {
  assert.equal(buildGoogleNewsSearchUrl('  '), undefined);
});
