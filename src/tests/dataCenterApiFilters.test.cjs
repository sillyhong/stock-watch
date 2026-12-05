const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const ts = require('typescript');
const { Op } = require('sequelize');

function loadHandler() {
  const file = path.resolve(__dirname, '../pages/api/data-center.api.ts');
  const captured = {};
  const database = {
    where: (expression, condition) => ({ expression, condition }),
    cast: (expression, type) => ({ expression, type }),
    col: (name) => ({ name }),
  };
  const models = {
    TaskExecution: { findAndCountAll: async (options) => { captured.executions = options; return { rows: [], count: 0 }; } },
    StockTaskResult: { findAndCountAll: async (options) => { captured.stocks = options; return { rows: [], count: 0 }; } },
    StockKline: {},
    ExternalDataRecord: {},
  };
  const mocks = {
    '@/pages/utils/config': { ENABLE_DATABASE_STORAGE: true },
    '@/services/lib/database': { __esModule: true, default: database },
    '@/services/taskDataStore': { taskDataModels: models },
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
    const output = ts.transpileModule(require('node:fs').readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    }).outputText;
    loaded._compile(output, file);
  } finally {
    Module._load = originalLoad;
  }
  return { handler: loaded.exports.default, captured };
}

async function request(handler, query) {
  const result = {};
  const response = {
    setHeader() {},
    status(code) { result.status = code; return this; },
    json(body) { result.body = body; return this; },
  };
  await handler({ method: 'GET', query }, response);
  return result;
}

test('data-center applies execution-source and stock-category filters only to valid columns', async () => {
  const { handler, captured } = loadHandler();
  await request(handler, { view: 'executions', category: 'cpo', stock: '300001', taskType: 'RSI', triggerType: 'manual' });
  const executionWhere = captured.executions.where;
  assert.equal(executionWhere[Op.and].expression.expression.name, 'pool_sources');
  assert.equal(executionWhere[Op.or], undefined);
  assert.equal(executionWhere.task_type, 'RSI');
  assert.equal(executionWhere.trigger_type, 'manual');

  await request(handler, { view: 'stocks', category: 'cpo', stock: '300001' });
  const stockWhere = captured.stocks.where;
  assert.equal(stockWhere[Op.and].expression.expression.name, 'pool_categories');
  assert.ok(stockWhere[Op.or]);
});

test('data-center date end is exclusive next midnight so final milliseconds are included', async () => {
  const { handler, captured } = loadHandler();
  await request(handler, { view: 'executions', startDate: '2026-12-05', endDate: '2026-12-05' });

  const range = captured.executions.where.started_at;
  assert.equal(range[Op.gte], '2026-12-05 00:00:00');
  assert.equal(range[Op.lt], '2026-12-06 00:00:00');
  assert.ok('2026-12-05 23:59:59.999' < range[Op.lt], 'the last millisecond of endDate must be included');
  assert.equal('2026-12-06 00:00:00' < range[Op.lt], false, 'the following day must be excluded');
});
