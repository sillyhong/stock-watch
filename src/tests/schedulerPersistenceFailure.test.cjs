const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const ts = require('typescript');

function loadSchedulerService() {
  const file = path.resolve(__dirname, '../services/schedulerService.ts');
  class SchedulerLog {}
  SchedulerLog.create = async () => { throw new Error('database unavailable'); };
  const mocks = {
    './models/SchedulerLog': {
      __esModule: true,
      default: SchedulerLog,
      EJobType: {},
      EMarketType: {},
      EExecutionStatus: { RUNNING: 'RUNNING' },
    },
    '../pages/utils/config': { ENABLE_DATABASE_STORAGE: true },
    './taskTriggerContext': { withTaskTriggerContext: (_trigger, action) => action() },
  };
  const originalLoad = Module._load;
  const loaded = new Module(file, module);
  loaded.filename = file;
  loaded.paths = Module._nodeModulePaths(path.dirname(file));
  Module._load = function (request, parent, isMain) {
    if (Object.prototype.hasOwnProperty.call(mocks, request)) return mocks[request];
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    }).outputText;
    loaded._compile(output, file);
  } finally {
    Module._load = originalLoad;
  }
  return loaded.exports.default;
}

test('scheduler database log creation failure does not block the scheduled task', async () => {
  const service = loadSchedulerService();
  const originalError = console.error;
  const errors = [];
  let invoked = false;
  console.error = (...args) => errors.push(args.join(' '));
  try {
    const result = await service.executeWithLogging({
      jobName: 'rsi-fixture', jobType: 'RSI', marketType: 'A', apiPath: '/api/fixture', cronExpression: '* * * * *',
    }, async () => { invoked = true; return 'task-result'; });
    assert.equal(result, 'task-result');
    assert.equal(invoked, true);
    assert.match(errors[0], /继续执行任务/);
    assert.match(errors[0], /database unavailable/);
  } finally {
    console.error = originalError;
  }
});
