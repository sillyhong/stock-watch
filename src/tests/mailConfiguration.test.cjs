const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const ts = require('typescript');
const filename = path.resolve(__dirname, '../services/mailConfiguration.ts');
const loaded = new Module(filename, module);
loaded.filename = filename;
loaded.paths = Module._nodeModulePaths(path.dirname(filename));
loaded._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, filename);
const { getMailAddresses, getMailTransportOptions, sanitizeMailError } = loaded.exports;
const keys = ['STOCK_SMTP_SERVICE', 'STOCK_SMTP_USER', 'STOCK_SMTP_PASSWORD', 'STOCK_SENDER_EMAIL', 'STOCK_RECIPIENT_EMAIL'];

test('mail settings use configured values and have no address or SMTP defaults', () => {
  const original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  try {
    for (const key of keys) delete process.env[key];
    assert.throws(() => getMailTransportOptions('STOCK'), /STOCK_SMTP_SERVICE/);
    assert.throws(() => getMailAddresses('STOCK'), /STOCK_SENDER_EMAIL/);
    Object.assign(process.env, {
      STOCK_SMTP_SERVICE: ' fixture-service ', STOCK_SMTP_USER: ' sender@example.invalid ',
      STOCK_SMTP_PASSWORD: ' fixture password ', STOCK_SENDER_EMAIL: ' sender@example.invalid ',
      STOCK_RECIPIENT_EMAIL: ' receiver@example.invalid ',
    });
    assert.deepEqual(getMailTransportOptions('STOCK'), { service: 'fixture-service', auth: { user: 'sender@example.invalid', pass: ' fixture password ' } });
    assert.deepEqual(getMailAddresses('STOCK'), { from: 'sender@example.invalid', to: 'receiver@example.invalid' });
  } finally {
    for (const key of keys) if (original[key] === undefined) delete process.env[key]; else process.env[key] = original[key];
  }
});

test('server environment file loads private mail values and preserves explicit overrides', () => {
  const os = require('node:os');
  const { loadPlatformEnvironment } = require('../services/lib/loadPlatformEnvironment');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-mail-config-'));
  const keys = ['NODE_ENV', 'STOCK_SMTP_SERVICE', 'STOCK_SMTP_USER', 'STOCK_SMTP_PASSWORD', 'STOCK_SENDER_EMAIL', 'STOCK_RECIPIENT_EMAIL', 'REUTERS_SMTP_SERVICE', 'REUTERS_SENDER_EMAIL', 'REUTERS_RECIPIENT_EMAIL'];
  const original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  try {
    fs.mkdirSync(path.join(root, 'config'));
    fs.writeFileSync(path.join(root, 'config', '.env.production.local'), [
      'STOCK_SMTP_SERVICE="fixture-service"', 'STOCK_SMTP_USER="file-user"', 'STOCK_SMTP_PASSWORD="fixture password"',
      'STOCK_SENDER_EMAIL="sender@example.invalid"', 'STOCK_RECIPIENT_EMAIL="receiver@example.invalid"',
      'REUTERS_SMTP_SERVICE="other-service"', 'REUTERS_SENDER_EMAIL="sender2@example.invalid"', 'REUTERS_RECIPIENT_EMAIL="receiver2@example.invalid"',
    ].join('\n'));
    for (const key of keys) delete process.env[key];
    process.env.NODE_ENV = 'production';
    process.env.STOCK_SMTP_USER = 'inherited-user';
    loadPlatformEnvironment(root);
    assert.equal(process.env.STOCK_SMTP_USER, 'inherited-user');
    assert.equal(process.env.STOCK_SMTP_PASSWORD, 'fixture password');
    assert.equal(getMailTransportOptions('STOCK').service, 'fixture-service');
    assert.deepEqual(getMailAddresses('STOCK'), { from: 'sender@example.invalid', to: 'receiver@example.invalid' });
    assert.deepEqual(getMailAddresses('REUTERS'), { from: 'sender2@example.invalid', to: 'receiver2@example.invalid' });
  } finally {
    for (const key of keys) if (original[key] === undefined) delete process.env[key]; else process.env[key] = original[key];
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('development with production database config overrides only MySQL settings', () => {
  const os = require('node:os');
  const { loadPlatformEnvironment } = require('../services/lib/loadPlatformEnvironment');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-production-db-config-'));
  const keys = [
    'NODE_ENV', 'STOCK_WATCH_DB_ENV', 'MYSQL_HOST', 'MYSQL_PORT', 'MYSQL_DATABASE', 'MYSQL_USER', 'MYSQL_PASSWORD',
    'STOCK_SMTP_SERVICE', 'STOCK_SMTP_USER', 'STOCK_SMTP_PASSWORD',
  ];
  const original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  try {
    fs.mkdirSync(path.join(root, 'config'));
    fs.writeFileSync(path.join(root, 'config', '.env.development.local'), [
      'MYSQL_HOST=development-db', 'MYSQL_PORT=3306', 'MYSQL_DATABASE=stock_dev', 'MYSQL_USER=dev-user', 'MYSQL_PASSWORD=dev-password',
      'STOCK_SMTP_SERVICE=development-mail', 'STOCK_SMTP_USER=development-user', 'STOCK_SMTP_PASSWORD=development-password',
    ].join('\n'));
    fs.writeFileSync(path.join(root, 'config', '.env.production.local'), [
      'MYSQL_HOST=production-db', 'MYSQL_PORT=3307', 'MYSQL_DATABASE=stock_prod', 'MYSQL_USER=prod-user', 'MYSQL_PASSWORD=prod-password',
      'STOCK_SMTP_SERVICE=production-mail', 'STOCK_SMTP_USER=production-user', 'STOCK_SMTP_PASSWORD=production-password',
    ].join('\n'));
    for (const key of keys) delete process.env[key];
    process.env.NODE_ENV = 'development';
    process.env.STOCK_WATCH_DB_ENV = 'production';

    loadPlatformEnvironment(root);

    assert.equal(process.env.MYSQL_HOST, 'production-db');
    assert.equal(process.env.MYSQL_PORT, '3307');
    assert.equal(process.env.MYSQL_DATABASE, 'stock_prod');
    assert.equal(process.env.MYSQL_USER, 'prod-user');
    assert.equal(process.env.MYSQL_PASSWORD, 'prod-password');
    assert.equal(process.env.STOCK_SMTP_SERVICE, 'development-mail');
    assert.equal(process.env.STOCK_SMTP_USER, 'development-user');
    assert.equal(process.env.STOCK_SMTP_PASSWORD, 'development-password');
  } finally {
    for (const key of keys) if (original[key] === undefined) delete process.env[key]; else process.env[key] = original[key];
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test('SMTP errors never expose addresses or credentials in messages, stack or attached properties', () => {
  const input = Object.assign(new Error('recipient@example.invalid fixture-secret'), { code: 'EAUTH', response: 'recipient@example.invalid fixture-secret' });
  const safe = sanitizeMailError(input);
  assert.match(safe.message, /EAUTH/);
  for (const value of [safe.message, safe.stack, JSON.stringify(safe)]) {
    assert.doesNotMatch(value, /recipient@example\.invalid|fixture-secret/);
  }
  assert.equal(safe.cause, undefined);
  assert.equal(sanitizeMailError({ code: 'recipient@example.invalid fixture-secret' }).message, '邮件发送失败');
});
