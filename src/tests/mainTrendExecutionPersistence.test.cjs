const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const ts = require('typescript');

function loadCoordinator({ analysisStatus = 'FAILED', emailError = null, analysisErrorCount = 1 } = {}) {
  const file = path.resolve(__dirname, '../pages/utils/fetchMainTrendAndSendEmail.ts');
  const calls = { executions: [], results: [], finished: [] };
  const failedRow = {
    stockCode: '0.300001', stockName: 'Fixture', currentPrice: 0, checkTime: '2026-12-05 09:30:00',
    macdGoldenCross: false, macdDiff: '--', macdDea: '--', macdDescription: 'MACD',
    aboveMA: false, maValue: '--', maDescription: 'MA',
    aboveBollMid: false, bollMid: '--', bollCurrent: '--', bollDescription: 'BOLL',
    dailyChipConcentration: '--', dailyChipConcentrationIncreasing: false, dailyChipConcentrationTrend: [],
    isMainTrend: analysisStatus === 'PARTIAL', configName: 'fixture', analysisStatus,
    analysisError: analysisStatus === 'PARTIAL' ? 'daily chip data unavailable' : 'fixture quote failure',
  };
  const mocks = {
    './mainTrendProcessor': {
      detectMainTrendBatch: async (_stocks, _config, onAnalyzed) => {
        const rows = Array.from({ length: analysisErrorCount }, (_, index) => ({
          ...failedRow,
          stockCode: `0.${300001 + index}`,
          analysisError: `fixture quote failure ${index + 1}`,
        }));
        await onAnalyzed(rows);
        return rows.filter((row) => row.isMainTrend);
      },
    },
    '../interface': { EStockType: { A: 'A', HK: 'HK', US: 'US' }, EKLT: { DAY: 101, '15M': 15 } },
    '@/services/stockPoolService': { getTaskStockSnapshot: async () => ({ taskId: 'main-trend-15m-a', market: 'A', stocks: ['0.300001'], sources: ['sector:A/cpo'], version: 2, categoriesByCode: { '0.300001': ['sector:A/cpo'] } }) },
    './config': { EReqType: { EASY_MONEY: 'easy' } },
    './emailNotifier': { getStockMailer: () => ({ sendMail: async () => { if (emailError) throw new Error(emailError); } }) },
    '@/services/mailConfiguration': { getMailAddresses: () => [], sanitizeMailError: (error) => String(error) },
    './mainTrendConfig': { DEFAULT_MAIN_TREND_CONFIG: { A: {} } },
    '@/services/taskDataStore': {
      startTaskExecution: async (input) => { calls.executions.push(input); return 91; },
      saveStockTaskResults: async (input) => calls.results.push(input),
      finishTaskExecution: async (input) => calls.finished.push(input),
    },
    '@/services/taskDataContext': { withTaskDataContext: async (_context, action) => action() },
    '@/services/taskTriggerContext': { getTaskTriggerType: () => 'scheduled' },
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
  return { fetch: loaded.exports.fetchAMainTrend, calls };
}

test('main trend analysis failures persist per-stock status and fail the execution', async () => {
  const { fetch, calls } = loadCoordinator();
  const config = {
    name: 'fixture', marketType: 'A', eltConfig: 15,
    macd: { description: 'MACD' }, ma: { description: 'MA' }, boll: { description: 'BOLL' },
  };
  const result = await fetch({ config, stockType: 'A', reqType: 'easy', sendEmail: false, triggerType: 'manual' });

  assert.deepEqual(result, []);
  assert.equal(calls.executions[0].taskId, 'main-trend-15m-a');
  assert.equal(calls.results[0].rows[0].sourceStatus, 'ANALYSIS_FAILED');
  assert.match(calls.results[0].rows[0].resultData.analysisError, /fixture quote failure/);
  assert.equal(calls.finished[0].status, 'FAILED');
  assert.equal(calls.finished[0].successCount, 0);
  assert.equal(calls.finished[0].failureCount, 1);
  assert.match(calls.finished[0].errorSummary, /fixture quote failure/);
});

test('main trend marks all-partial usable results as partial, not failed', async () => {
  const { fetch, calls } = loadCoordinator({ analysisStatus: 'PARTIAL' });
  const config = {
    name: 'fixture', marketType: 'A', eltConfig: 15,
    macd: { description: 'MACD' }, ma: { description: 'MA' }, boll: { description: 'BOLL' },
  };
  const result = await fetch({ config, stockType: 'A', reqType: 'easy', sendEmail: false, triggerType: 'manual' });

  assert.equal(result.length, 1, 'a valid signal should survive missing ancillary chip data');
  assert.equal(calls.results[0].rows[0].sourceStatus, 'ANALYSIS_PARTIAL');
  assert.equal(calls.finished[0].status, 'PARTIAL');
  assert.equal(calls.finished[0].successCount, 0);
  assert.equal(calls.finished[0].failureCount, 1);
});

test('main trend records email delivery failure in execution history', async () => {
  const { fetch, calls } = loadCoordinator({ analysisStatus: 'PARTIAL', emailError: 'mail unavailable' });
  const config = {
    name: 'fixture', marketType: 'A', eltConfig: 15,
    macd: { description: 'MACD' }, ma: { description: 'MA' }, boll: { description: 'BOLL' },
  };
  await fetch({ config, stockType: 'A', reqType: 'easy', sendEmail: true, triggerType: 'manual' });

  assert.equal(calls.finished[0].emailSent, false);
  assert.equal(calls.finished[0].status, 'PARTIAL');
  assert.match(calls.finished[0].errorSummary, /Email send failed:.*mail unavailable/);
});

test('main trend preserves email error when analysis summary has many entries', async () => {
  const { fetch, calls } = loadCoordinator({ analysisStatus: 'PARTIAL', emailError: 'mail unavailable', analysisErrorCount: 12 });
  const config = {
    name: 'fixture', marketType: 'A', eltConfig: 15,
    macd: { description: 'MACD' }, ma: { description: 'MA' }, boll: { description: 'BOLL' },
  };
  await fetch({ config, stockType: 'A', reqType: 'easy', sendEmail: true, triggerType: 'manual' });

  assert.equal(calls.finished[0].emailSent, false);
  assert.match(calls.finished[0].errorSummary, /^Email send failed: Error: mail unavailable/);
  assert.doesNotMatch(calls.finished[0].errorSummary, /fixture quote failure 12/);
});
