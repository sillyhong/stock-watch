const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const ts = require('typescript');
const dayjs = require('dayjs');

function loadTs(relative, mocks = {}) {
  const filename = path.resolve(__dirname, relative);
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.paths = Module._nodeModulePaths(path.dirname(filename));
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    return Object.hasOwn(mocks, request) ? mocks[request] : originalLoad.call(this, request, parent, isMain);
  };
  try {
    loaded._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    }).outputText, filename);
    return loaded.exports;
  } finally { Module._load = originalLoad; }
}

test('stock mail failure does not log or propagate SMTP addresses or credentials', async () => {
  const keys = ['STOCK_SMTP_SERVICE', 'STOCK_SMTP_USER', 'STOCK_SMTP_PASSWORD', 'STOCK_SENDER_EMAIL', 'STOCK_RECIPIENT_EMAIL'];
  const before = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const originalError = console.error;
  const originalLog = console.log;
  const logs = [];
  const sensitive = 'recipient@example.invalid fixture-secret';
  try {
    Object.assign(process.env, { STOCK_SMTP_SERVICE: 'fixture', STOCK_SMTP_USER: 'sender@example.invalid', STOCK_SMTP_PASSWORD: 'fixture-secret', STOCK_SENDER_EMAIL: 'sender@example.invalid', STOCK_RECIPIENT_EMAIL: 'recipient@example.invalid' });
    console.error = (...args) => logs.push(args.map(String).join(' '));
    console.log = (...args) => logs.push(args.map(String).join(' '));
    const config = loadTs('../services/mailConfiguration.ts');
    const smtpError = Object.assign(new Error(sensitive), { code: 'EAUTH', response: sensitive });
    const notifier = loadTs('../pages/utils/emailNotifier.ts', {
      '@/services/mailConfiguration': config,
      nodemailer: { createTransport: () => ({ sendMail: (_message, callback) => callback(smtpError) }) },
      '../interface': { EKLT: { DAY: 101 }, getEKLTDesc: () => 'test' },
      './config': { EReqType: { FU_TU: 'FU_TU' }, ERSISuggestion: { MUST_BUY: 'buy', MUST_SELL: 'sell' }, generateEmailTables: () => '<p>test</p>' },
      './sort': { normalSortByStockName: () => {}, sortByStockName: (x) => x, sortListBySuggestion: () => {} },
    });
    await assert.rejects(notifier.sendRSIEmailNotification({ buyList: ['test'], sellList: [], stockType: 'test', reqType: 'EASY_MONEY', klt: 5, currentDate: dayjs(), isBacktesting: false, isOptimizeEmailList: false }), (error) => {
      assert.match(error.message, /EAUTH/);
      assert.doesNotMatch(error.message + error.stack + JSON.stringify(error), /recipient@example\.invalid|fixture-secret/);
      return true;
    });
    assert.ok(logs.some((line) => line.includes('EAUTH')));
    assert.doesNotMatch(logs.join('\n'), /recipient@example\.invalid|fixture-secret/);
  } finally {
    console.error = originalError;
    console.log = originalLog;
    for (const key of keys) if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key];
  }
});
