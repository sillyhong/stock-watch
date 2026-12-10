const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const ts = require('typescript');
const { Op } = require('sequelize');

function loadHandler() {
  const file = path.resolve(__dirname, '../pages/api/data-center.api.ts');
  const captured = { exactTotal: 1, legacyTotal: 1, queries: [] };
  const database = {
    where: (expression, condition) => ({ expression, condition }),
    cast: (expression, type) => ({ expression, type }),
    col: (name) => ({ name }),
    query: async (sql, options) => {
      captured.queries.push({ sql, options });
      if (sql.includes('COUNT(DISTINCT')) {
        return [{ total: sql.includes('stock_task_results') ? captured.legacyTotal : captured.exactTotal }];
      }
      const total = sql.includes('stock_task_results') ? captured.legacyTotal : captured.exactTotal;
      const offset = options.replacements.offset ?? 0;
      const limit = options.replacements.limit ?? 100;
      return Array.from({ length: Math.max(0, Math.min(limit, total - offset)) }, (_, index) => ({ id: offset + index + 1 }));
    },
  };
  const models = {
    TaskExecution: {
      findAndCountAll: async (options) => { captured.executions = options; return { rows: [], count: 0 }; },
      findAll: async (options) => { captured.executionLookup = options; return [{ id: 41 }]; },
    },
    StockTaskResult: { findAndCountAll: async (options) => { captured.stocks = options; return { rows: [], count: 0 }; } },
    StockKline: { findAndCountAll: async (options) => { captured.klines = options; return { rows: [], count: 0 }; } },
    StockKlineTaskExecution: { findAll: async (options) => { captured.klineLinkLookup = options; return [{ kline_id: 97 }]; } },
    ExternalDataRecord: {
      findAndCountAll: async options => { captured.external = options; return { rows: [], count: 0 }; },
    },
  };
  const mocks = {
    '@/pages/utils/config': { ENABLE_DATABASE_STORAGE: true },
    '@/services/lib/database': { __esModule: true, default: database },
    '@/services/taskDataStore': {
      taskDataModels: models,
      serializeKlineDateTime: value => new Date(value.replace(' ', 'T')).toISOString().slice(0, 19).replace('T', ' '),
    },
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
  await request(handler, { view: 'executions', taskId: 'main-trend-day-a', category: 'cpo', stock: '300001', taskType: 'RSI', triggerType: 'manual' });
  const executionWhere = captured.executions.where;
  assert.equal(executionWhere.task_id, 'main-trend-day-a', 'task id is an exact match, not a partial label/search match');
  assert.equal(executionWhere[Op.and].expression.expression.name, 'pool_sources');
  assert.equal(executionWhere[Op.or], undefined);
  assert.equal(executionWhere.task_type, 'RSI');
  assert.equal(executionWhere.trigger_type, 'manual');

  await request(handler, { view: 'stocks', taskId: 'day-rsi-watch-a-all', category: 'cpo', stock: '300001' });
  const stockWhere = captured.stocks.where;
  assert.equal(stockWhere.task_id, 'day-rsi-watch-a-all');
  assert.equal(stockWhere[Op.and].expression.expression.name, 'pool_categories');
  assert.ok(stockWhere[Op.or]);
  assert.deepEqual(stockWhere.task_type[Op.in], ['RSI', 'BACKTREND', 'MAIN_TREND']);

  await request(handler, { view: 'stocks', taskType: 'BACKTREND' });
  assert.equal(captured.stocks.where.task_type, 'BACKTREND');

  await request(handler, { view: 'stocks', market: 'ALL' });
  assert.equal(captured.stocks.where.market_type, undefined, 'all markets means no market restriction');

  const invalidStockType = await request(handler, { view: 'stocks', taskType: 'REUTERS' });
  assert.equal(invalidStockType.status, 400);
  const reportTaskType = await request(handler, { view: 'stocks', taskType: 'RESEARCH_REPORT' });
  assert.equal(reportTaskType.status, 400);
});

test('data-center date end is exclusive next midnight so final milliseconds are included', async () => {
  const { handler, captured } = loadHandler();
  await request(handler, { view: 'executions', startDate: '2026-12-05', endDate: '2026-12-05' });

  const range = captured.executions.where.started_at;
  assert.equal(range[Op.gte], '2026-12-05 00:00:00');
  assert.equal(range[Op.lt], '2026-12-06 00:00:00');
  const lastMillisecond = new Date('2026-12-05T23:59:59.999Z');
  const exclusiveEnd = new Date(`${range[Op.lt].replace(' ', 'T')}.000Z`);
  assert.ok(lastMillisecond.getTime() < exclusiveEnd.getTime(), 'the last millisecond of endDate must be included');
  assert.equal(new Date('2026-12-06T00:00:00.000Z').getTime() < exclusiveEnd.getTime(), false, 'the following day must be excluded');
});

test('K-line date filters use the same local-to-database timezone conversion as persistence', async () => {
  const { handler, captured } = loadHandler();
  await request(handler, {
    view: 'klines', executionId: '77', startDate: '2026-12-05', endDate: '2026-12-05',
  });
  const query = captured.queries.find(({ sql }) => !sql.includes('COUNT(DISTINCT'));
  assert.equal(query.options.replacements.startDate, new Date('2026-12-05T00:00:00').toISOString().slice(0, 19).replace('T', ' '));
  assert.equal(query.options.replacements.endDateExclusive, new Date('2026-12-06T00:00:00').toISOString().slice(0, 19).replace('T', ' '));
});
test('Reuters news date range filters by publication date and falls back to created date only when publication date is missing', async () => {
  const { handler, captured } = loadHandler();
  await request(handler, {
    view: 'external', provider: 'REUTERS', startDate: '2026-12-10', endDate: '2026-12-10',
  });

  const newsWhere = captured.external.where;
  assert.equal(newsWhere.provider, 'REUTERS');
  const alternatives = newsWhere[Op.or];
  assert.equal(alternatives.length, 2);
  assert.deepEqual(alternatives[0].published_at, {
    [Op.gte]: '2026-12-09 16:00:00',
    [Op.lt]: '2026-12-10 16:00:00',
  });
  assert.deepEqual(alternatives[1][Op.and][0], { published_at: null });
  assert.deepEqual(alternatives[1][Op.and][1].created_at, {
    [Op.gte]: '2026-12-09 16:00:00',
    [Op.lt]: '2026-12-10 16:00:00',
  });

  await request(handler, {
    view: 'external', provider: 'BAOGAO', startDate: '2026-12-10', endDate: '2026-12-10',
  });
  const researchWhere = captured.external.where;
  assert.deepEqual(researchWhere.created_at, {
    [Op.gte]: '2026-12-10 00:00:00',
    [Op.lt]: '2026-12-11 00:00:00',
  });
  assert.equal(researchWhere[Op.or], undefined, 'research retains its created-at date filter');
});


test('data-center resolves K lines through the selected task execution', async () => {
  const { handler, captured } = loadHandler();
  const result = await request(handler, { view: 'klines', taskId: 'day-rsi-watch-a-all', market: 'A', interval: 'DAY', stock: '1.600001' });
  assert.equal(result.body.associationMode, 'exact');
  const exactQuery = captured.queries.find(({ sql }) => sql.includes('stock_kline_task_executions') && !sql.includes('COUNT(DISTINCT'));
  assert.match(exactQuery.sql, /INNER JOIN stock_kline_task_executions/);
  assert.match(exactQuery.sql, /snapshot_link\.raw_bar/);
  assert.match(exactQuery.sql, /AS execution_raw_bar/);
  assert.match(exactQuery.sql, /snapshot_link\.normalized_bar/);
  assert.match(exactQuery.sql, /AS execution_bar/);
  assert.match(exactQuery.sql, /MAX\(snapshot_execution\.id\)/, 'task-only K-line queries select one latest execution snapshot per normalized bar');
  assert.match(exactQuery.sql, /k\.stock_code = :stockCode/);
  assert.match(exactQuery.sql, /LIMIT :limit OFFSET :offset/);
  assert.equal(exactQuery.options.replacements.taskId, 'day-rsi-watch-a-all');
  assert.equal(exactQuery.options.replacements.stockCode, '1.600001');

  await request(handler, { view: 'klines', executionId: '77' });
  assert.equal(captured.queries.at(-1).options.replacements.executionId, 77);
  assert.match(captured.queries.at(-1).sql, /snapshot_execution\.id = :executionId/);
});

test('data-center labels time-window fallback for legacy unlinked K lines', async () => {
  const { handler, captured } = loadHandler();
  captured.exactTotal = 0;
  const result = await request(handler, { view: 'klines', executionId: '77', market: 'A', interval: 'DAY', stock: '1.600001' });
  assert.equal(result.body.associationMode, 'legacy-estimated');
  const legacyQuery = captured.queries.find(({ sql }) => sql.includes('stock_task_results'));
  assert.ok(legacyQuery);
  assert.match(legacyQuery.sql, /k\.fetched_at >= e\.started_at/);
  assert.match(legacyQuery.sql, /link\.kline_id IS NULL/);
  assert.equal(legacyQuery.options.replacements.stockCode, '1.600001');
});

test('data-center returns K-line pages beyond the first 100 rows', async () => {
  const { handler, captured } = loadHandler();
  captured.exactTotal = 125;
  const baseQuery = { view: 'klines', executionId: '77', market: 'A', interval: 'DAY', stock: '1.600001', limit: '100' };

  const firstPage = await request(handler, { ...baseQuery, page: '1' });
  assert.equal(firstPage.status, 200);
  assert.equal(firstPage.body.pagination.total, 125);
  assert.equal(firstPage.body.rows.length, 100);
  assert.equal(firstPage.body.rows[0].id, 1);

  const secondPage = await request(handler, { ...baseQuery, page: '2' });
  assert.equal(secondPage.status, 200);
  assert.equal(secondPage.body.pagination.total, 125);
  assert.equal(secondPage.body.rows.length, 25);
  assert.equal(secondPage.body.rows[0].id, 101);
  assert.equal(captured.queries.at(-1).options.replacements.offset, 100);
});
