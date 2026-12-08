const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const ts = require('typescript');
const dayjs = require('dayjs');

function loadProcessor({ throwOnAnalysis = false, failSnapshotMA = false, throwOnFutu = false, futuDataProcessor, invalidLatestRsi = false, invalidLatestRsiValue = '-', missingThresholds = false, dailyAdvancedSignal = false, suppressRsiSuggestions = false, suggestInvalidRsi = false } = {}) {
  const file = path.resolve(__dirname, '../pages/utils/rsiProcessor.ts');
  const emailLinks = [];
  const bars = [
    { date: '2026-12-03 15:00', close: 10 },
    { date: '2026-12-04 15:00', close: 11 },
  ];
  const mocks = {
    './formatKlines': { formatKlinesData: () => ({ full_klines: bars }) },
    '@/modules/tools/indicator/update_old': { GetConvert: () => bars.map((bar, index) => [bar.date, invalidLatestRsi && index === bars.length - 1 ? invalidLatestRsiValue : index === 0 ? 20 : 70]) },
    '@/modules/tools/indicator/ma': { CloseMA: () => {
      if (failSnapshotMA) throw new Error('MA snapshot fixture failure');
      return bars.map((bar) => [bar.date, 1]);
    } },
    '@/modules/tools/indicator/macd': { countMACD: () => bars.map((bar) => [bar.date, 1, 1, 0]) },
    '../interface': {
      EStockType: { A: 'A', HK: 'HK', US: 'US' }, MarketType: { 0: 'sh', 1: 'sh/', 105: 'us/', 106: 'us/', 107: 'us/', 116: 'hk/' }, EKLT: { DAY: 101, '15M': 15 },
      getEKLTDesc: () => '15 分钟',
    },
    '../interface/futu': {},
    './config': {
      ERSISuggestion: { MUST_BUY: 'MUST_BUY', BUY: 'BUY', MUST_SELL: 'MUST_SELL', SELL: 'SELL' },
      EReqType: { EASY_MONEY: 'easy', FU_TU: 'futu' }, RSIThresholds: { A: missingThresholds ? {} : { 15: {}, 101: {} }, US: { 15: {}, 101: {} } }, ENABLE_ADVANCED_FEATURES: dailyAdvancedSignal,
      EGlodCrossType: { FISRT_GOLDEN_CROSS: 'FIRST_GOLDEN_CROSS', LATEST_GOLDEN_CROSS: 'LATEST_GOLDEN_CROSS' }, EMA55BreadType: {}, a_beijiaosuo_cn: [],
      calculateChipConcentration: () => false,
      calculatePriceChangeData: () => ({ priceChange: {}, tradeDirection: {} }),
      processFutuData: futuDataProcessor ?? (() => {
        if (throwOnFutu) throw new Error('futu payload mapping fixture failure');
        return {};
      }),
      processRSISuggestion: (rsi) => {
        if (throwOnAnalysis) throw new Error('indicator fixture failure');
        if (suppressRsiSuggestions) return null;
        if (suggestInvalidRsi && rsi === 0) return 'BUY';
        if (suggestInvalidRsi && rsi === Infinity) return 'SELL';
        return rsi === 20 ? 'BUY' : null;
      },
      shouldFilterByTime: () => false,
    },
    '../data/astock/beijiaosuo': { a_beijiaosuo_cn: [] },
    './backtrend': { backtestRSI: (bar) => ({ todayProfit: bar.close, todayPercentageProfit: `${bar.close}%`, nextdayProfit: 1, nextdayPercentageProfit: '1%' }) },
    './format': { formatPriceChange: () => '', formatTradeDirection: (isUp) => isUp === false ? '⬇️' : '' },
    './emailNotifier': { createEmailItem: (_item, _klt, stockLink) => { emailLinks.push(stockLink); return 'email'; } },
    './macdProcessor': { detectMACDFirstGoldenCross: () => dailyAdvancedSignal ? { macdGoldenCross: true, macdGoldenCrossStr: 'FIRST_GOLDEN_CROSS' } : ({}) },
    './maProcessor': { detectMA55FirstBreakthrough: () => ({}) },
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
    const source = fs.readFileSync(file, 'utf8');
    const output = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    }).outputText;
    loaded._compile(output, file);
  } finally {
    Module._load = originalLoad;
  }
  const processRSIDataAsync = loaded.exports.processRSIDataAsync;
  processRSIDataAsync.emailLinks = emailLinks;
  return processRSIDataAsync;
}

function loadFutuDataProcessor() {
  const file = path.resolve(__dirname, '../pages/utils/config.ts');
  const mocks = {
    '../interface': {
      EStockType: { A: 'A', HK: 'HK', US: 'US' },
      EKLT: { '5M': 5, '15M': 15, '30M': 30, '60M': 60, DAY: 101, WEEK: 102, MONTH: 103 },
    },
    '@/modules/tools/indicator/cyq': { CYQCalculator: class {} },
    '../data/astock/beijiaosuo': { a_beijiaosuo: [], a_beijiaosuo_cn: [] },
    '../data/astock/xiaofeidanzi': { a_xiaofeidianzi: [] },
    './dailyPriceChange': { calculateDailyPriceChange: (close, explicitPreviousClose, fallbackPreviousClose) => {
      const previousClose = Number.isFinite(explicitPreviousClose) && explicitPreviousClose > 0 ? explicitPreviousClose : fallbackPreviousClose;
      return Number.isFinite(close) && Number.isFinite(previousClose) && previousClose > 0
        ? { percent: (((close - previousClose) / previousClose) * 100).toFixed(2), isUp: close >= previousClose }
        : undefined;
    } },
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
  return loaded.exports.processFutuData;
}

test('RSI backtest persists every historical signal separately from the latest snapshot', async () => {
  const processRSIDataAsync = loadProcessor();
  const input = {
    allResults: [{
      kind: 'stock-fetch-result',
      requestedStock: '0.000001',
      response: { data: { data: { market: 0, code: '000001', name: 'Fixture', klines: ['raw'] } } },
    }],
    reqType: 'easy',
    stockLists: ['0.000001'],
    stockType: 'A',
    klt: 15,
    currentDate: dayjs('2026-12-04 15:00'),
  };
  const output = await processRSIDataAsync({ ...input, isBacktesting: true });

  assert.equal(output.stockResults.length, 1);
  assert.equal(output.stockResults[0].barTime, '2026-12-04 15:00');
  assert.equal(output.stockResults[0].signal, null);
  const signals = output.stockResults[0].resultData.signals;
  assert.deepEqual(signals.map((item) => item.barTime), ['2026-12-03 15:00']);
  assert.equal(signals[0].backtest.todayProfit, 10);

  const liveOutput = await processRSIDataAsync({ ...input, isBacktesting: false });
  assert.equal(liveOutput.stockResults[0].barTime, '2026-12-04 15:00');
  assert.equal(liveOutput.stockResults[0].signal, null, 'a prior bar signal must not label the latest snapshot');
  assert.deepEqual(liveOutput.stockResults[0].resultData.signals.map((item) => item.barTime), ['2026-12-03 15:00']);
});

test('RSI analysis failures are counted and persisted as failed snapshots', async () => {
  const processRSIDataAsync = loadProcessor({ throwOnAnalysis: true });
  const output = await processRSIDataAsync({
    allResults: [{
      kind: 'stock-fetch-result',
      requestedStock: '0.000001',
      response: { data: { data: { market: 0, code: '000001', name: 'Fixture', klines: ['raw'] } } },
    }],
    reqType: 'easy',
    stockLists: ['0.000001'],
    stockType: 'A',
    klt: 15,
    currentDate: dayjs('2026-12-04 15:00'),
    isBacktesting: false,
  });

  assert.equal(output.processingFailureCount, 1);
  assert.match(output.processingErrorSummary, /indicator fixture failure/);
  assert.equal(output.stockResults[0].sourceStatus, 'ANALYSIS_FAILED');
  assert.equal(output.stockResults[0].signal, null);
  assert.equal(output.stockResults[0].resultData.analysisError, 'indicator fixture failure');
});

test('unknown market skips are counted as failed and persisted as failed snapshots', async () => {
  const processRSIDataAsync = loadProcessor();
  const output = await processRSIDataAsync({
    allResults: [{
      kind: 'stock-fetch-result',
      requestedStock: '0.000001',
      response: { data: { data: { market: 4, code: '000001', name: 'Fixture', klines: ['raw'] } } },
    }],
    reqType: 'easy',
    stockLists: ['0.000001'],
    stockType: 'A',
    klt: 15,
    currentDate: dayjs('2026-12-04 15:00'),
    isBacktesting: false,
  });

  assert.equal(output.processingFailureCount, 1);
  assert.match(output.processingErrorSummary, /skipped unknown_market_type \(1\)/);
  assert.equal(output.stockResults.length, 1);
  assert.equal(output.stockResults[0].sourceStatus, 'ANALYSIS_FAILED');
  assert.equal(output.stockResults[0].resultData.analysisError, 'Analysis skipped due to invalid or unsupported stock data');
});

test('snapshot indicator errors retain signal analysis and are marked partial', async () => {
  const processRSIDataAsync = loadProcessor({ failSnapshotMA: true });
  const output = await processRSIDataAsync({
    allResults: [{
      kind: 'stock-fetch-result',
      requestedStock: '0.000001',
      response: { data: { data: { market: 0, code: '000001', name: 'Fixture', klines: ['raw'] } } },
    }],
    reqType: 'easy',
    stockLists: ['0.000001'],
    stockType: 'A',
    klt: 15,
    currentDate: dayjs('2026-12-04 15:00'),
    isBacktesting: false,
  });

  assert.equal(output.processingFailureCount, 0);
  assert.equal(output.processingPartialCount, 1);
  assert.match(output.processingErrorSummary, /MA: MA snapshot fixture failure/);
  assert.equal(output.stockResults[0].sourceStatus, 'ANALYSIS_PARTIAL');
  assert.equal(output.stockResults[0].indicators.ma, null);
  assert.deepEqual(output.stockResults[0].resultData.signals.map((item) => item.barTime), ['2026-12-03 15:00']);
  assert.match(output.stockResults[0].resultData.snapshotError, /MA: MA snapshot fixture failure/);
});

test('non-numeric latest RSI preserves valid historical signals and marks the snapshot partial', async () => {
  const processRSIDataAsync = loadProcessor({ invalidLatestRsi: true });
  const output = await processRSIDataAsync({
    allResults: [{
      kind: 'stock-fetch-result',
      requestedStock: '0.000001',
      response: { data: { data: { market: 0, code: '000001', name: 'Fixture', klines: ['raw'] } } },
    }],
    reqType: 'easy', stockLists: ['0.000001'], stockType: 'A', klt: 15,
    currentDate: dayjs('2026-12-04 15:00'), isBacktesting: false,
  });

  assert.equal(output.processingFailureCount, 0);
  assert.equal(output.processingPartialCount, 1);
  assert.match(output.processingErrorSummary, /invalid_latest_rsi_value/);
  assert.equal(output.stockResults[0].sourceStatus, 'ANALYSIS_PARTIAL');
  assert.equal(output.stockResults[0].indicators.rsi, null);
  assert.deepEqual(output.stockResults[0].resultData.signals.map((item) => item.barTime), ['2026-12-03 15:00']);
});

test('null, empty, and infinite RSI values never reach threshold evaluation as numeric signals', async () => {
  for (const invalidValue of [null, '', Infinity]) {
    const processRSIDataAsync = loadProcessor({ invalidLatestRsi: true, invalidLatestRsiValue: invalidValue, suggestInvalidRsi: true });
    const output = await processRSIDataAsync({
      allResults: [{
        kind: 'stock-fetch-result',
        requestedStock: '0.000001',
        response: { data: { data: { market: 0, code: '000001', name: 'Fixture', klines: ['raw'] } } },
      }],
      reqType: 'easy', stockLists: ['0.000001'], stockType: 'A', klt: 15,
      currentDate: dayjs('2026-12-04 15:00'), isBacktesting: false,
    });

    assert.deepEqual(output.stockResults[0].resultData.signals.map((item) => item.barTime), ['2026-12-03 15:00']);
    assert.equal(output.processingPartialCount, 1);
  }
});

test('invalid daily RSI does not block an independent MACD signal', async () => {
  const processRSIDataAsync = loadProcessor({ invalidLatestRsi: true, dailyAdvancedSignal: true, suppressRsiSuggestions: true });
  const output = await processRSIDataAsync({
    allResults: [{
      kind: 'stock-fetch-result',
      requestedStock: '0.000001',
      response: { data: { data: { market: 0, code: '000001', name: 'Fixture', klines: ['raw'] } } },
    }],
    reqType: 'easy', stockLists: ['0.000001'], stockType: 'A', klt: 101,
    currentDate: dayjs('2026-12-04 15:00'), isBacktesting: false,
  });

  assert.equal(output.processingPartialCount, 1);
  assert.equal(output.stockResults[0].sourceStatus, 'ANALYSIS_PARTIAL');
  assert.equal(output.stockResults[0].signal, 'MUST_BUY');
  assert.equal(output.stockResults[0].resultData.signals.at(-1).signal, 'MUST_BUY');
});

test('missing RSI threshold configuration is counted as a processing failure', async () => {
  const processRSIDataAsync = loadProcessor({ missingThresholds: true });
  const output = await processRSIDataAsync({
    allResults: [{
      kind: 'stock-fetch-result',
      requestedStock: '0.000001',
      response: { data: { data: { market: 0, code: '000001', name: 'Fixture', klines: ['raw'] } } },
    }],
    reqType: 'easy', stockLists: ['0.000001'], stockType: 'A', klt: 101,
    currentDate: dayjs('2026-12-04 15:00'), isBacktesting: false,
  });

  assert.equal(output.processingFailureCount, 1);
  assert.match(output.processingErrorSummary, /missing_rsi_thresholds/);
  assert.equal(output.stockResults[0].sourceStatus, 'ANALYSIS_FAILED');
});

test('Futu payload mapping errors still persist the requested stock as failed', async () => {
  const processRSIDataAsync = loadProcessor({ throwOnFutu: true });
  const output = await processRSIDataAsync({
    allResults: [{
      kind: 'stock-fetch-result',
      requestedStock: { stockCode: '116.00700', name: 'Fixture HK', stockId: '99', quoteToken: 'fixture' },
      response: { data: { data: {} } },
      source: 'futu',
    }],
    reqType: 'futu',
    stockLists: [],
    stockType: 'A',
    klt: 15,
    currentDate: dayjs('2026-12-04 15:00'),
    isBacktesting: false,
  });

  assert.equal(output.processingFailureCount, 1);
  assert.equal(output.stockResults.length, 1);
  assert.equal(output.stockResults[0].stockCode, '116.00700');
  assert.equal(output.stockResults[0].stockName, 'Fixture HK');
  assert.equal(output.stockResults[0].sourceProvider, 'FUTU');
  assert.equal(output.stockResults[0].sourceStatus, 'ANALYSIS_FAILED');
  assert.match(output.stockResults[0].resultData.analysisError, /futu payload mapping fixture failure/);
});

test('direct Futu list data uses the task market and ignores malformed bars during RSI analysis', async () => {
  const processFutuData = loadFutuDataProcessor();
  const processRSIDataAsync = loadProcessor({ futuDataProcessor: processFutuData });
  const stockInfo = { stockCode: '105.AAPL', name: 'Apple', stockId: '9001', quoteToken: 'fixture' };
  const time = (hour, minute) => new Date(2026, 11, 4, hour, minute).getTime() / 1000;
  const output = await processRSIDataAsync({
    allResults: [{
      kind: 'stock-fetch-result',
      requestedStock: stockInfo,
      response: { data: { stockId: '9001', list: [
        { time: time(22, 30), open: 10, cc_price: 11, high: 12, low: 9, volume: 100, turnover: 1100 },
        null,
        { time: '', open: 11, cc_price: 12, high: 13, low: 10 },
        { k: time(0, 0), o: 12, c: 13, h: 14, l: 11, v: 100, t: 1300 },
      ] } },
      source: 'futu',
    }],
    reqType: 'futu', stockLists: [stockInfo], stockType: 'US', klt: 15,
    currentDate: dayjs('2026-12-04 15:00'), isBacktesting: false,
  });

  assert.equal(output.processingFailureCount, 0);
  assert.equal(output.stockResults[0].stockCode, '105.AAPL', 'stored results keep the market-qualified stock key');
  assert.equal(output.stockResults[0].stockName, 'Apple');
  assert.equal(output.stockResults[0].sourceProvider, 'FUTU');
  assert.notEqual(output.stockResults[0].sourceStatus, 'ANALYSIS_FAILED');
  assert.match(processRSIDataAsync.emailLinks[0], /\/us\/AAPL\.html/);
  assert.doesNotMatch(processRSIDataAsync.emailLinks[0], /\/us\/105\.AAPL\.html/);
});

test('Futu normalization preserves US night bars, A-share 5-minute bars, and daily k/o/c/h/l/v/t bars', () => {
  const processFutuData = loadFutuDataProcessor();
  const stockInfo = { stockCode: '105.AAPL', name: 'Apple', stockId: '9001', quoteToken: 'fixture' };
  const localTime = (hour, minute) => new Date(2026, 11, 4, hour, minute).getTime() / 1000;
  const usNight = processFutuData(
    { data: { stockId: '9001', list: [{ time: localTime(22, 30), open: 10, cc_price: 11, high: 12, low: 9, volume: 1, turnover: 11 }] } },
    [stockInfo], stockInfo, 'US',
  );
  assert.equal(usNight.market, 105);
  assert.equal(usNight.code, 'AAPL');
  assert.equal(usNight.klines.length, 1);

  const aShare = { stockCode: '0.300001', name: 'Fixture A', stockId: '9002', quoteToken: 'fixture' };
  const fiveMinute = processFutuData(
    { data: { stockId: '9002', list: [{ time: localTime(10, 5), open: 10, cc_price: 11, high: 12, low: 9, volume: 1, turnover: 11 }] } },
    [aShare], aShare, 'A',
  );
  assert.equal(fiveMinute.market, 0);
  assert.equal(fiveMinute.klines[0].split(',')[0], '2026-12-04 10:05');

  const daily = processFutuData(
    { data: { stockId: '9001', list: [{ k: localTime(0, 0), o: '10', c: '11', h: '12', l: '9', v: '100', t: '1100' }] } },
    [stockInfo], stockInfo, 'US',
  );
  assert.equal(daily.klines.length, 1);
  assert.deepEqual(daily.klines[0].split(',').slice(1, 7), ['10', '11', '12', '9', '100', '1100']);
});

test('Futu processor accepts period-specific normalized K lines without losing market or stock identity', () => {
  const processFutuData = loadFutuDataProcessor();
  const stockInfo = { stockCode: '105.AAPL', name: 'Apple', stockId: '9001', quoteToken: 'fixture' };
  const bars = ['2026-12-04 10:00,99,100,101,98,50,5000,3,1,1,0.2'];
  const result = processFutuData(
    { data: { stockId: '9001', market: 105, code: 'AAPL', name: 'Apple', preKPrice: 99, klines: bars } },
    [stockInfo], stockInfo, 'US',
  );

  assert.equal(result.market, 105);
  assert.equal(result.code, 'AAPL');
  assert.equal(result.name, 'Apple');
  assert.deepEqual(result.klines, bars);
});
