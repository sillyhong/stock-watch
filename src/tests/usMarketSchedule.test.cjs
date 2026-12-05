const assert = require('assert').strict;
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const filename = path.join(process.cwd(), 'src/services/usMarketSchedule.ts');
const loaded = new Module(filename, module);
loaded.filename = filename;
loaded.paths = Module._nodeModulePaths(path.dirname(filename));
loaded._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
}).outputText, filename);

const { getUSMarketSession, isUSMarketTradingDay, isUSRegularSessionOpen, isUS23HourSessionOpen, isUS30Or60MonitorOpen, shouldRequestUSAllSessions } = loaded.exports;
const instant = (value) => new Date(value);

assert.equal(isUSRegularSessionOpen(instant('2026-12-03T14:29:00.000Z')), false, 'before the winter core open');
assert.equal(isUSRegularSessionOpen(instant('2026-12-03T14:30:00.000Z')), true, 'winter core open is 9:30 ET');
assert.equal(isUSRegularSessionOpen(instant('2026-12-03T20:59:00.000Z')), true, 'the final core-session minute is included');
assert.equal(isUSRegularSessionOpen(instant('2026-12-03T21:00:00.000Z')), false, 'the exact winter core close is excluded');
assert.equal(isUSRegularSessionOpen(instant('2026-03-09T13:30:00.000Z')), true, 'DST is resolved by the New York timezone');

assert.equal(isUSMarketTradingDay(instant('2026-11-26T16:00:00.000Z')), false, 'Thanksgiving is closed');
assert.equal(isUSMarketTradingDay(instant('2026-04-03T15:00:00.000Z')), false, 'Good Friday is closed');
assert.equal(isUSMarketTradingDay(instant('2026-10-12T15:00:00.000Z')), true, 'Columbus Day remains a trading day');

const dayAfterThanksgiving = getUSMarketSession(instant('2026-11-27T17:59:00.000Z'));
assert.equal(dayAfterThanksgiving.isEarlyClose, true);
assert.equal(dayAfterThanksgiving.closeMinute, 13 * 60);
assert.equal(isUSRegularSessionOpen(instant('2026-11-27T17:59:00.000Z')), true, 'early-close session includes its final minute');
assert.equal(isUSRegularSessionOpen(instant('2026-11-27T18:00:00.000Z')), false, 'the exact 13:00 early close is excluded');

assert.equal(getUSMarketSession(instant('2026-07-02T16:00:00.000Z')).isEarlyClose, true, 'the last session before a Saturday Independence Day closes early');
assert.equal(isUSMarketTradingDay(instant('2026-07-03T16:00:00.000Z')), false, 'the observed Independence Day is closed');

assert.equal(isUSRegularSessionOpen(instant('2026-12-07T02:00:00.000Z')), false, 'the new overnight session remains excluded from 5/15-minute monitors');
assert.equal(isUS30Or60MonitorOpen(instant('2026-12-04T15:00:00.000Z')), true, '30/60-minute monitors remain core-only before launch');
assert.equal(isUS23HourSessionOpen(instant('2026-12-07T01:59:00.000Z')), false, '23/5 monitoring does not start early');
assert.equal(isUS23HourSessionOpen(instant('2026-12-07T02:00:00.000Z')), true, '23/5 opens Sunday at 21:00 ET for Monday trade date');
assert.equal(isUS23HourSessionOpen(instant('2026-12-07T07:30:00.000Z')), true, 'Monday overnight remains active before 4:00 ET');
assert.equal(isUS23HourSessionOpen(instant('2026-12-08T01:00:00.000Z')), false, 'the 20:00-21:00 ET maintenance break is excluded');
assert.equal(isUS23HourSessionOpen(instant('2026-12-08T02:00:00.000Z')), true, 'the overnight session resumes at 21:00 ET');
assert.equal(isUS23HourSessionOpen(instant('2026-12-12T02:00:00.000Z')), false, 'no Friday-night session starts for Saturday');
assert.equal(shouldRequestUSAllSessions(105, 30, instant('2026-12-07T02:00:00.000Z')), true);
assert.equal(shouldRequestUSAllSessions(105, 60, instant('2026-12-07T02:00:00.000Z')), true);
assert.equal(shouldRequestUSAllSessions(105, 15, instant('2026-12-07T02:00:00.000Z')), false);
assert.equal(shouldRequestUSAllSessions(105, 30, instant('2026-12-04T15:00:00.000Z')), false);
console.log('US regular-session preservation and 23/5 activation tests passed');
