const assert = require('assert').strict;
const fs = require('fs');
const Module = require('module');
const path = require('path');
const ts = require('typescript');
const dayjs = require('dayjs');
const utc = require('dayjs/plugin/utc');
const timezone = require('dayjs/plugin/timezone');
dayjs.extend(utc);
dayjs.extend(timezone);

function loadTs(file, mocks = {}) {
  const filename = path.resolve(__dirname, file);
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.paths = Module._nodeModulePaths(path.dirname(filename));
  const originalLoad = Module._load;
  Module._load = function(request, parent, isMain) {
    return Object.hasOwnProperty.call(mocks, request) ? mocks[request] : originalLoad.call(this, request, parent, isMain);
  };
  try {
    const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    }).outputText;
    loaded._compile(code, filename);
    return loaded.exports;
  } finally {
    Module._load = originalLoad;
  }
}

const { filterReutersEmailEntries, REUTERS_EMAIL_DATE_FILTER } = loadTs('../services/reuters/reutersEmailFilter.ts');
const entry = (en, publishedAt, url) => ({ en, zh: en, publishedAt, url });
const empty = () => ({ us: [], china: [], iran: [] });
const mixed = {
  us: [entry('today', '2026-11-26 00:00:00'), entry('yesterday', '2026-11-25 23:59:59'), entry('invalid', '2026-11-26 25:00:00')],
  china: [entry('today-end', '2026-11-26 23:59:59'), entry('missing', '')],
  iran: [entry('tomorrow', '2026-11-27 00:00:00'), entry('bad-date', '2026-11-31 12:00:00')],
};
const filtered = filterReutersEmailEntries(mixed, new Date('2026-11-25T16:00:00Z'));
assert.deepEqual(filtered.us.map((item) => item.en), ['today']);
assert.deepEqual(filtered.china.map((item) => item.en), ['today-end']);
assert.deepEqual(filtered.iran, []);
assert.equal(mixed.us.length, 3, 'filter must not mutate stored entries');
assert.deepEqual(filterReutersEmailEntries(mixed, new Date('2026-11-25T15:59:59Z')).us.map((item) => item.en), ['yesterday']);

let dataByRegion;
let sent;
let saved;
let mail;
let scheduledCallback;
let transportOptions;
let mockMailFailure;
const previousSmtpUser = process.env.REUTERS_SMTP_USER;
const previousSmtpPassword = process.env.REUTERS_SMTP_PASSWORD;
const mailKeys = ['REUTERS_SMTP_SERVICE', 'REUTERS_SENDER_EMAIL', 'REUTERS_RECIPIENT_EMAIL'];
const previousMailValues = Object.fromEntries(mailKeys.map((key) => [key, process.env[key]]));
process.env.REUTERS_SMTP_SERVICE = 'fixture-service';
process.env.REUTERS_SENDER_EMAIL = 'sender@example.invalid';
process.env.REUTERS_RECIPIENT_EMAIL = 'recipient@example.invalid';
process.env.REUTERS_SMTP_USER = 'fixture@example.invalid';
process.env.REUTERS_SMTP_PASSWORD = 'fixture-password';
const realMailer = loadTs('../services/reuters/reutersMailer.ts', {
  nodemailer: { createTransport: (options) => { transportOptions = options; return { sendMail: async (message) => { if (mockMailFailure) throw mockMailFailure; mail = message; } }; } },
  '../mailConfiguration': loadTs('../services/mailConfiguration.ts'),
  './reutersUrl': loadTs('../services/reuters/reutersUrl.ts'),
  '../googleSearch': loadTs('../services/googleSearch.ts'),
});
const handler = loadTs('../pages/api/reuters/index.api.ts', {
  'node-cron': { schedule: (_expression, callback) => { scheduledCallback = callback; return { stop() {} }; } },
  'date-holidays': class { isHoliday() { return false; } },
  '@/services/reuters/reutersFetcher': {
    buildEmptyFetchedEntriesByRegion: empty,
    buildEmptyTitlesByRegion: empty,
    fetchReutersRegion: async (region) => ({ entries: dataByRegion[region], titles: dataByRegion[region].map((item) => item.title) }),
  },
  '@/services/reuters/reutersMailer': { sendReutersIncrementEmail: async (time, entries) => { sent = entries; await realMailer.sendReutersIncrementEmail(time, entries); } },
  '@/services/reuters/reutersEmailFilter': { filterReutersEmailEntries, REUTERS_EMAIL_DATE_FILTER },
  '@/services/reuters/reutersStorage': {
    readReutersDailyFile: () => ({}),
    computeIncrementalTitles: (_file, titles) => titles,
    computeIncrementalFetchedEntries: (_file, entries) => entries,
    persistReutersRun: (_date, _time, fetched, translated) => {
      saved = translated;
      return { filePath: '/mock.json', incremental: Object.fromEntries(Object.entries(fetched).map(([region, items]) => [region, items.map((item) => item.title)])), incrementalTranslated: translated };
    },
  },
  '@/services/reuters/reutersTranslator': { translateReutersTitlesByRegion: async (entries) => Object.fromEntries(Object.entries(entries).map(([region, items]) => [region, items.map((item) => entry(item.title, item.publishedAt, item.url))])) },
  '@/services/reuters/reutersPersistence': { buildReutersExternalRecords: () => [] },
  '@/services/taskDataStore': {
    startTaskExecution: async () => 1,
    finishTaskExecution: async () => {},
    saveExternalDataRecords: async () => 0,
  },
}).default;

async function execute(query = {}) {
  const res = { status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; }, setHeader() {}, end() {} };
  await handler({ method: 'GET', query: { isImmediately: 'true', skipScheduler: 'true', ...query } }, res);
  assert.equal(res.statusCode, 200);
  return res.body;
}

async function run() {
  const today = dayjs().tz('Asia/Shanghai').format('YYYY-MM-DD');
  const yesterday = dayjs().tz('Asia/Shanghai').subtract(1, 'day').format('YYYY-MM-DD');
  dataByRegion = {
    us: [{ title: 'new today', publishedAt: `${today} 12:00:00`, url: 'https://www.reuters.com/world/us/new-today' }, { title: 'old', publishedAt: `${yesterday} 12:00:00` }],
    china: [{ title: 'no date', publishedAt: '' }], iran: [],
  };
  let response = await execute();
  assert.equal(response.emailSent, true);
  assert.deepEqual(transportOptions.auth, { user: 'fixture@example.invalid', pass: 'fixture-password' });
  assert.equal(transportOptions.service, 'fixture-service');
  assert.equal(mail.from, '[Reuters][Increment]<sender@example.invalid>');
  assert.equal(mail.to, 'recipient@example.invalid');
  assert.deepEqual(sent.us.map((item) => item.en), ['new today']);
  assert.equal(sent.china.length, 0);
  assert.match(mail.html, /new today/);
  const emailLinks = [...mail.html.matchAll(/<a href="([^"]+)"[^>]*>(查看原文|外链)<\/a>/g)];
  assert.deepEqual(emailLinks.map((match) => match[2]), ['查看原文', '外链']);
  assert.equal(
    new URL(emailLinks[1][1]).searchParams.get('q'),
    "new today 'www" + String.fromCharCode(92) + ".straitstimes.com'",
  );
  assert.doesNotMatch(mail.html, />old</);
  assert.doesNotMatch(mail.html, /no date/);
  assert.match(mail.subject, /new titles 1$/);
  assert.equal(saved.us.length, 2, 'old entries remain persisted');
  assert.equal(response.lastRun.incrementalTranslated.china.length, 1);
  sent = undefined;
  dataByRegion.us = [{ title: 'old', publishedAt: `${yesterday} 12:00:00` }];
  response = await execute();
  assert.equal(response.emailSent, false);
  assert.equal(response.emailSkippedReason, 'No incremental titles published today');
  assert.equal(sent, undefined);
  response = await execute({ sendEmail: 'false' });
  assert.equal(response.emailSkippedReason, 'Email disabled by request');
  assert.equal(sent, undefined);
  const status = { status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  await handler({ method: 'GET', query: { statusOnly: 'true' } }, status);
  assert.equal(status.body.emailDateFilter, 'publishedAt:Asia/Shanghai:current-day:v1');
  const RealDate = Date;
  let fixedNow = new RealDate('2026-11-27T01:30:00Z');
  const originalTimezone = process.env.TZ;
  process.env.TZ = 'Asia/Shanghai';
  global.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [fixedNow.getTime()])); }
    static now() { return fixedNow.getTime(); }
  };
  try {
    dataByRegion = {
      us: [{ title: 'scheduled today', publishedAt: '2026-11-27 06:57:41' }, { title: 'scheduled old', publishedAt: '2026-11-26 11:38:00' }],
      china: [], iran: [],
    };
    const registration = { status() { return this; }, json() { return this; } };
    await handler({ method: 'GET', query: {} }, registration);
    sent = undefined;
    await scheduledCallback();
    assert.deepEqual(sent.us.map((item) => item.en), ['scheduled today']);
    assert.match(mail.html, /scheduled today/);
    assert.doesNotMatch(mail.html, /scheduled old/);

    fixedNow = new RealDate('2026-11-27T22:00:00Z');
    dataByRegion = {
      us: Array.from({ length: 42 }, (_, i) => ({ title: `old us ${i}`, publishedAt: '2026-11-27 06:57:41' })),
      china: Array.from({ length: 68 }, (_, i) => ({ title: `old china ${i}`, publishedAt: '2026-11-26 11:38:00' })),
      iran: [{ title: 'old iran', publishedAt: '2026-11-25 10:00:00' }],
    };
    sent = undefined;
    await scheduledCallback();
    assert.equal(sent, undefined, 'weekend run with only old news must not send mail');
    const weekendStatus = { status() { return this; }, json(body) { this.body = body; return this; } };
    await handler({ method: 'GET', query: { statusOnly: 'true' } }, weekendStatus);
    assert.equal(weekendStatus.body.lastRun.emailSent, false);
    assert.equal(weekendStatus.body.lastRun.emailSkippedReason, 'No incremental titles published today');
    assert.equal(weekendStatus.body.lastRun.incremental.us.length, 42);
  } finally {
    global.Date = RealDate;
    if (originalTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = originalTimezone;
  }
  mockMailFailure = Object.assign(new Error('recipient@example.invalid fixture-secret'), { code: 'EAUTH', response: 'recipient@example.invalid fixture-secret' });
  await assert.rejects(realMailer.sendReutersIncrementEmail('test', { us: [], china: [], iran: [] }), (error) => {
    assert.match(error.message, /EAUTH/);
    assert.doesNotMatch(error.message + error.stack + JSON.stringify(error), /recipient@example\.invalid|fixture-secret/);
    return true;
  });
  console.log('Reuters email date filtering tests passed');
}

run().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => {
  if (previousSmtpUser === undefined) delete process.env.REUTERS_SMTP_USER; else process.env.REUTERS_SMTP_USER = previousSmtpUser;
  if (previousSmtpPassword === undefined) delete process.env.REUTERS_SMTP_PASSWORD; else process.env.REUTERS_SMTP_PASSWORD = previousSmtpPassword;
  for (const key of mailKeys) { if (previousMailValues[key] === undefined) delete process.env[key]; else process.env[key] = previousMailValues[key]; }
});
