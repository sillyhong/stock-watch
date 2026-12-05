const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const ts = require('typescript');

function loadGuard() {
  const file = path.resolve(__dirname, '../pages/utils/latestRequestGuard.ts');
  const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const loaded = new Module(file, module);
  loaded.filename = file;
  loaded.paths = Module._nodeModulePaths(path.dirname(file));
  loaded._compile(output, file);
  return loaded.exports.LatestRequestGuard;
}

test('latest request guard rejects stale responses, stale failures, and closed drawers', async () => {
  const LatestRequestGuard = loadGuard();
  const guard = new LatestRequestGuard();
  const applied = [];
  let resolveOld;
  let resolveNew;
  const oldResponse = new Promise(resolve => { resolveOld = resolve; });
  const newResponse = new Promise(resolve => { resolveNew = resolve; });

  const oldId = guard.begin();
  const oldRequest = oldResponse.then(value => { if (guard.isCurrent(oldId)) applied.push(value); });
  const newId = guard.begin();
  const newRequest = newResponse.then(value => { if (guard.isCurrent(newId)) applied.push(value); });
  resolveNew('new stock');
  await newRequest;
  resolveOld('old stock');
  await oldRequest;
  assert.deepEqual(applied, ['new stock'], 'a slower earlier response cannot replace the selected stock');

  const failedId = guard.begin();
  const nextId = guard.begin();
  assert.equal(guard.isCurrent(failedId), false, 'a stale request failure must not clear or message over current state');
  assert.equal(guard.isCurrent(nextId), true);
  guard.invalidate();
  assert.equal(guard.isCurrent(nextId), false, 'closing the drawer invalidates pending requests');
});
