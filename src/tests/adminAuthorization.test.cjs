const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
const filename = require('node:path').resolve('src/services/adminAuthorization.ts');
const source = fs.readFileSync(filename, 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const moduleInstance = new Module(filename, module);
moduleInstance.filename = filename;
moduleInstance.paths = module.paths;
moduleInstance._compile(compiled, filename);
const { checkAdminAuthorization } = moduleInstance.exports;
const token = '0123456789abcdef0123456789abcdef';
test('missing or weak configured token fails closed', () => {
  assert.equal(checkAdminAuthorization('Bearer ' + token, undefined).status, 503);
  assert.equal(checkAdminAuthorization('Bearer ' + token, 'short').status, 503);
});
test('missing, malformed and incorrect credentials are rejected', () => {
  for (const header of [undefined, '', token, 'Basic ' + token, 'Bearer wrong', 'Bearer ' + token + ' ']) {
    assert.equal(checkAdminAuthorization(header, token).status, 401);
  }
});
test('valid bearer token is accepted with a case-insensitive scheme', () => {
  assert.equal(checkAdminAuthorization('Bearer ' + token, token).ok, true);
  assert.equal(checkAdminAuthorization('bearer ' + token, token).ok, true);
});
