const assert = require('assert').strict;
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { EventEmitter } = require('events');
const ts = require('typescript');
const root = process.cwd();
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'futu-batch-api-'));
const originalLoad = Module._load;
let schedules = 0;
let stops = 0;
let launches = 0;
let expression;
let options;
const mocks = {
  'node-cron': { schedule: (spec, callback, config) => { schedules++; expression = spec; options = config; return { stop: () => { stops++; } }; } },
  'child_process': { spawn: () => {
    launches++;
    const lock = path.join(temp, 'src/pages/data/futu-mappings/.bulk.lock');
    fs.mkdirSync(lock);
    fs.writeFileSync(path.join(lock, 'owner.json'), JSON.stringify({ pid: process.pid }));
    const child = new EventEmitter(); child.pid = process.pid; child.unref = () => {}; return child;
  } },
  os: { setPriority: () => {} },
};
function response() {
  return { setHeader() {}, status(code) { this.code = code; return this; }, json(value) { this.body = value; return this; } };
}
async function run() {
  process.chdir(temp);
  const file = path.join(root, 'src/pages/api/futu/mapping-batch.api.ts');
  const loaded = new Module(file, module); loaded.filename = file; loaded.paths = Module._nodeModulePaths(path.dirname(file));
  Module._load = function(request, parent, isMain) { return Object.prototype.hasOwnProperty.call(mocks, request) ? mocks[request] : originalLoad.call(this, request, parent, isMain); };
  try { loaded._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText, file); }
  finally { Module._load = originalLoad; }
  const handler = loaded.exports.default;
  let res = response(); await handler({ method: 'GET', query: { status: 'true' } }, res);
  assert.equal(res.body.initialized, false); assert.equal(schedules, 0); assert.equal(launches, 0);
  res = response(); await handler({ method: 'GET', query: {} }, res);
  assert.equal(res.body.initialized, true); assert.equal(expression, '0 3 * * 0'); assert.equal(options.timezone, 'Asia/Shanghai');
  res = response(); await handler({ method: 'GET', query: { isImmediately: 'true' } }, res);
  assert.equal(res.code, 202); assert.equal(res.body.running, true); assert.equal(launches, 1);
  res = response(); await handler({ method: 'GET', query: { isImmediately: 'true' } }, res);
  assert.equal(res.code, 409); assert.equal(launches, 1);
  res = response(); await handler({ method: 'DELETE', query: {} }, res);
  assert.equal(res.body.initialized, false); assert.equal(res.body.running, true); assert.equal(stops, 1);
  const dataDir = path.join(temp, 'src/pages/data/futu-mappings');
  fs.writeFileSync(path.join(dataDir, '.bulk.lock/owner.json'), JSON.stringify({ pid: 99999999 }));
  fs.writeFileSync(path.join(dataDir, '.batch-state.json'), JSON.stringify({ pid: 99999999, status: 'running' }));
  res = response(); await handler({ method: 'GET', query: { status: 'true' } }, res);
  assert.equal(res.body.running, false); assert.equal(res.body.lockPresent, true); assert.equal(res.body.lastRun.status, 'interrupted');
  console.log('futu mapping task API tests passed');
}
run().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { process.chdir(root); fs.rmSync(temp, { recursive: true, force: true }); });
