const assert = require('node:assert/strict');
const Module = require('node:module');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

function loadContext() {
  const file = path.resolve(__dirname, '../services/taskTriggerContext.ts');
  const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
  const loaded = new Module(file, module);
  loaded.filename = file;
  loaded.paths = Module._nodeModulePaths(path.dirname(file));
  loaded._compile(js, file);
  return loaded.exports;
}

test('task trigger context survives async work and remains isolated across concurrent runs', async () => {
  const { getTaskTriggerType, withTaskTriggerContext } = loadContext();
  const [manual, scheduled] = await Promise.all([
    withTaskTriggerContext('manual', async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return getTaskTriggerType();
    }),
    withTaskTriggerContext('scheduled', async () => {
      await new Promise((resolve) => setTimeout(resolve, 1));
      return getTaskTriggerType();
    }),
  ]);

  assert.equal(manual, 'manual');
  assert.equal(scheduled, 'scheduled');
  assert.equal(getTaskTriggerType(), undefined);
});
