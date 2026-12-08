const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const ts = require('typescript');

function loadTs(relative, mocks = {}) {
  const file = path.resolve(__dirname, relative);
  const javascript = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
  const loaded = new Module(file, module);
  loaded.filename = file;
  loaded.paths = Module._nodeModulePaths(path.dirname(file));
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (Object.prototype.hasOwnProperty.call(mocks, request)) return mocks[request];
    return originalLoad.call(this, request, parent, isMain);
  };
  try { loaded._compile(javascript, file); } finally { Module._load = originalLoad; }
  return loaded.exports;
}

const dailyPriceChange = loadTs('../pages/utils/dailyPriceChange.ts');
const format = loadTs('../pages/utils/format.ts');
const emailNotifier = loadTs('../pages/utils/emailNotifier.ts', {
  '../interface': { EStockType: {}, EKLT: {}, getEKLTDesc: () => '' },
  '@/services/mailConfiguration': {
    getMailAddresses: () => [],
    getMailTransportOptions: () => ({}),
    sanitizeMailError: error => error,
  },
  './config': {
    EReqType: {},
    ERSISuggestion: {
      BUY: '建议买入',
      MUST_BUY: '立即买入',
      MUST_SELL: '立即卖出',
    },
    generateEmailTables: () => '',
  },
  './sort': {
    normalSortByStockName: items => items,
    sortByStockName: items => items,
    sortListBySuggestion: items => items,
  },
});
const config = loadTs('../pages/utils/config.ts', {
  '../interface': {
    EStockType: { A: 'A', HK: 'HK', US: 'US' },
    EKLT: { '5M': 5, '15M': 15, '30M': 30, '60M': 60, DAY: 101 },
  },
  '@/modules/tools/indicator/cyq': { CYQCalculator: class {} },
  axios: {},
  '../data/astock/beijiaosuo': { a_beijiaosuo: [], a_beijiaosuo_cn: [] },
  '../data/astock/xiaofeidanzi': { a_xiaofeidianzi: [] },
  './dailyPriceChange': dailyPriceChange,
});

test('daily return percent uses close versus previous close and preserves sign', () => {
  assert.deepEqual(dailyPriceChange.calculateDailyPriceChange(101.25, 100, 99), { percent: '1.25', isUp: true });
  assert.deepEqual(dailyPriceChange.calculateDailyPriceChange(98.25, 100, 99), { percent: '-1.75', isUp: false });
  assert.deepEqual(dailyPriceChange.calculateDailyPriceChange(100, 100, 99), { percent: '0.00', isUp: true });
});

test('daily return percent falls back to the previous candle and rejects invalid closes', () => {
  assert.deepEqual(dailyPriceChange.calculateDailyPriceChange(101, 0, 100), { percent: '1.00', isUp: true });
  assert.equal(dailyPriceChange.calculateDailyPriceChange(100, 0, 0), undefined);
  assert.equal(dailyPriceChange.calculateDailyPriceChange(Number.NaN, 100, 99), undefined);
  assert.equal(dailyPriceChange.calculateDailyPriceChange(0, 100, 99), undefined);
  assert.equal(dailyPriceChange.calculateDailyPriceChange(-1, 100, 99), undefined);
});

test('email percentage formatting retains positive and negative signs', () => {
  assert.equal(format.formatPriceChange('1.25'), '+1.25%');
  assert.equal(format.formatPriceChange('-1.75'), '-1.75%');
});

test('actual RSI email row renders close-to-close percent and direction correctly', () => {
  const up = dailyPriceChange.calculateDailyPriceChange(101.25, 100, 99);
  const down = dailyPriceChange.calculateDailyPriceChange(98.25, 100, 99);
  const suggestion = '建议买入';

  const upRow = emailNotifier.createEmailItem(
    ['2026-12-04', 35.079], 'DAYRSI', '/stock', 'Sample', suggestion, '',
    format.formatPriceChange(up.percent), format.formatTradeDirection(up.isUp),
  );
  const downRow = emailNotifier.createEmailItem(
    ['2026-12-04', 41.109], 'DAYRSI', '/stock', 'Sample', suggestion, '',
    format.formatPriceChange(down.percent), format.formatTradeDirection(down.isUp),
  );

  assert.match(upRow, /35\.079 \[\+1\.25%\]/);
  assert.doesNotMatch(upRow, /⬇️/);
  assert.match(downRow, /41\.109 \[-1\.75%\]/);
  assert.match(downRow, /⬇️/);
});

test('direction display only marks an explicitly negative move', () => {
  assert.equal(format.formatTradeDirection(false), '⬇️');
  assert.equal(format.formatTradeDirection(true), '');
  assert.equal(format.formatTradeDirection(undefined), '');
});

test('daily RSI price changes are based on close-to-close returns rather than large volumes', () => {
  const result = config.calculatePriceChangeData({ full_klines: [
    { date: '2026-12-03', close: 100, volume: 7536611, pre_close: 98 },
    { date: '2026-12-04', close: 101.25, volume: 28213238, pre_close: 100 },
    { date: '2026-12-07', close: 99.5, volume: 345830899, pre_close: 101.25 },
  ] }, 'US', 101);

  assert.equal(result.priceChange['2026-12-04 00:00'], '1.25');
  assert.equal(result.tradeDirection['2026-12-04 00:00'], true);
  assert.equal(result.priceChange['2026-12-07 00:00'], '-1.73');
  assert.equal(result.tradeDirection['2026-12-07 00:00'], false);
});
