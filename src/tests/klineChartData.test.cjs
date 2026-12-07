const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const ts = require('typescript');

const filename = path.resolve(__dirname, '../pages/utils/klineChartData.ts');
const loaded = new Module(filename, module);
loaded.filename = filename;
loaded.paths = Module._nodeModulePaths(path.dirname(filename));
loaded._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, filename);
const {
  buildKlineChartPoints,
  buildVisibleKlineChartPoints,
  formatKlineDateTime,
  formatKlineTime,
  getKlinePriceBounds,
} = loaded.exports;

test('chart points use execution snapshots and are sorted oldest first', () => {
  const points = buildKlineChartPoints([
    { bar_time: '2026-12-07 10:00:00', open_price: 2, high_price: 3, low_price: 1, close_price: 2.5, volume: 20 },
    { bar_time: '2026-12-07 09:00:00', open_price: 8, high_price: 9, low_price: 7, close_price: 8.5, volume: 50,
      execution_bar: JSON.stringify({ bar_time: '2026-12-07 09:00:00', open_price: 4, high_price: 5, low_price: 3, close_price: 4.5, volume: 40 }) },
  ]);

  assert.deepEqual(points.map((point) => point.time), ['2026-12-07 09:00:00', '2026-12-07 10:00:00']);
  assert.equal(points[0].close, 4.5);
  assert.equal(points[0].volume, 40);
});

test('mixed SQL-local and ISO UTC timestamps sort by Shanghai instant before moving averages', () => {
  const points = buildKlineChartPoints([
    { bar_time: '2026-12-07T01:00:00.000Z', open_price: 99, high_price: 101, low_price: 98, close_price: 100, volume: 1 },
    { bar_time: 'fallback-time', open_price: 89, high_price: 91, low_price: 88, close_price: 90, volume: 2,
      execution_bar: JSON.stringify({ bar_time: '2026-12-07 09:30:00', open_price: 109, high_price: 111, low_price: 108, close_price: 110, volume: 3 }) },
    { bar_time: '2026-12-07T01:15:00.000Z', open_price: 104, high_price: 106, low_price: 103, close_price: 105, volume: 4 },
    { bar_time: '2026-12-07 09:45:00', open_price: 119, high_price: 121, low_price: 118, close_price: 120, volume: 5 },
    { bar_time: '2026-12-07 10:00:00', open_price: 129, high_price: 131, low_price: 128, close_price: 130, volume: 6 },
    { bar_time: '2026-12-07 10:15:00', open_price: 139, high_price: 141, low_price: 138, close_price: 140, volume: 7 },
  ]);

  assert.deepEqual(points.map((point) => point.close), [100, 105, 110, 120, 130, 140]);
  assert.equal(points[4].ma5, 113);
  assert.equal(points[5].ma5, 121);
});

test('chart axis and hover labels normalize timestamps to Shanghai time', () => {
  assert.equal(formatKlineTime('2026-12-07T01:00:00.000Z', '60M'), '12-07 09:00');
  assert.equal(formatKlineTime('2026-12-07 09:30:00', '60M'), '12-07 09:30');
  assert.equal(formatKlineDateTime('2026-12-07T01:00:00.000Z'), '2026-12-07 09:00:00');
  assert.equal(formatKlineDateTime('2026-12-07 09:30:00'), '2026-12-07 09:30:00');
});

test('visible page moving averages use preceding rows without rendering them', () => {
  const makeRow = (day, close) => ({
    bar_time: new Date(Date.UTC(2026, 9, day)).toISOString().slice(0, 10),
    open_price: close, high_price: close + 1, low_price: close - 1, close_price: close, volume: 1,
  });
  const precedingRows = Array.from({ length: 19 }, (_, index) => makeRow(index + 1, index + 1));
  const visibleRows = Array.from({ length: 100 }, (_, index) => makeRow(index + 20, index + 20));
  const pagePoints = buildVisibleKlineChartPoints(visibleRows, precedingRows);

  assert.equal(pagePoints.length, 100);
  assert.equal(pagePoints[0].time, visibleRows[0].bar_time);
  assert.equal(pagePoints[0].ma20, 10.5);
});

test('chart price bounds include moving averages warmed from older pages', () => {
  const bounds = getKlinePriceBounds([{
    time: '2026-12-07', open: 99, high: 101, low: 98, close: 100, volume: 1,
    ma5: 100, ma10: 100, ma20: 10.5,
  }]);

  assert.equal(bounds.min, 10.5);
  assert.equal(bounds.max, 101);
});

test('chart points calculate moving averages and omit malformed OHLC bars', () => {
  const rows = Array.from({ length: 20 }, (_, index) => {
    const time = new Date(Date.UTC(2026, 11, 1 + index)).toISOString().slice(0, 10);
    return { bar_time: time, open_price: index + 1, high_price: index + 2, low_price: index, close_price: index + 1, volume: index * 10 };
  });
  rows.push({ bar_time: 'invalid-date', open_price: 1, high_price: 1, low_price: 1, close_price: 1, volume: 0 });
  rows.push({ bar_time: '2026-12-30', open_price: 1, high_price: null, low_price: 1, close_price: 1, volume: 0 });
  const points = buildKlineChartPoints(rows);

  assert.equal(points.length, 20);
  assert.equal(points[3].ma5, undefined);
  assert.equal(points[4].ma5, 3);
  assert.equal(points[9].ma10, 5.5);
  assert.equal(points[18].ma20, undefined);
  assert.equal(points[19].ma20, 10.5);
});

test('chart data becomes empty when rows have no drawable OHLC values', () => {
  assert.deepEqual(buildKlineChartPoints([
    { bar_time: '2026-12-07 10:00:00', open_price: null, high_price: null, low_price: null, close_price: null, volume: 0 },
  ]), []);
});
