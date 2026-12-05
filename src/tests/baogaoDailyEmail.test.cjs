const assert = require('assert').strict;
const fs = require('fs');
const Module = require('module');
const path = require('path');
const typescript = require('typescript');

const sourcePath = path.resolve(__dirname, '../pages/api/baogao/daily.api.ts');
const originalLoad = Module._load;
const originalFetch = global.fetch;
let sentMail;
let callCount = 0;
let providerResponses;
let savedTaskExecution;
let savedExternalRecords = [];

class QuotaExceeded extends Error {}
const mockQuota = {
  BAOGAO_DAILY_CALL_LIMIT: 7,
  BaogaoDailyQuotaExceededError: QuotaExceeded,
  reserveBaogaoDailyCalls: async (count = 1) => {
    callCount += count;
    return { date: '2026-11-25', usedCalls: callCount, limit: 7, remainingCalls: 7 - callCount };
  },
  getBaogaoDailyUsage: async () => ({ date: '2026-11-25', usedCalls: callCount, limit: 7, remainingCalls: 7 - callCount }),
};

function loadHandler() {
  const module = new Module(sourcePath, moduleParent());
  module.filename = sourcePath;
  module.paths = Module._nodeModulePaths(path.dirname(sourcePath));
  Module._load = function(request, parent, isMain) {
    if (request === 'node-cron') return { schedule: () => ({ stop() {} }) };
    if (request === '../../utils/emailNotifier') return { getStockMailer: () => ({ sendMail: async (mail) => { sentMail = mail; } }) };
    if (request === '@/services/mailConfiguration') return { getMailAddresses: () => ({ from: 'sender@example.invalid', to: 'recipient@example.invalid' }), sanitizeMailError: () => new Error('邮件发送失败') };
    if (request === '@/services/baogaoDailyQuota') return mockQuota;
    if (request === '@/services/platformConfigService') return { getBaogaoAuthorization: async () => 'Bearer mocked' };
    if (request === '@/services/taskDataStore') return {
      startTaskExecution: async () => 1,
      finishTaskExecution: async (execution) => { savedTaskExecution = execution; },
      saveExternalDataRecords: async ({ records }) => { savedExternalRecords.push(...records); return records.length; },
    };
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    const code = typescript.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
      compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2020, esModuleInterop: true },
    }).outputText;
    module._compile(code, sourcePath);
    return module.exports.default;
  } finally {
    Module._load = originalLoad;
  }
}

function moduleParent() {
  return require.main;
}

function responseMock() {
  return {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    setHeader() {},
    end() { return this; },
  };
}

global.fetch = async (url, options) => {
  const body = JSON.parse(options.body);
  assert.equal(body.pageNum, 1);
  const records = url.includes('/foreign-rt/') ? providerResponses.foreign : providerResponses.domestic;
  return { ok: true, text: async () => JSON.stringify({ code: 200, data: { records, total: records.length, pageNum: 1, pageSize: 20 } }) };
};

async function run() {
  const domesticTitle = '贵州茅台 & A/B? "增长" #1 <研报>';
  const foreignTitle = 'Goldman Sachs: AI+半导体/2026?涨幅>5% #研究';
  const maliciousTitle = '<img src=x onerror=alert(1)> & test';
  const unusualUnicodeTitle = '异常字符\uD800报告';
  providerResponses = {
    domestic: [
      { title: 'original title', titleZh: domesticTitle, securities: '<机构 & 公司>', stockCode: 'A&B', stockName: '名称' },
      { title: maliciousTitle },
      { title: '  ', titleZh: null },
    ],
    foreign: [
      { title: foreignTitle, titleZh: '   ', securities: 'Goldman Sachs' },
      { title: unusualUnicodeTitle },
    ],
  };
  const handler = loadHandler();
  const res = responseMock();
  await handler({ method: 'GET', query: { isImmediately: 'true' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.domesticCount, 3);
  assert.equal(res.body.data.foreignCount, 2);
  assert.equal(callCount, 2);
  assert.ok(sentMail && typeof sentMail.html === 'string');
  assert.equal(sentMail.from, 'sender@example.invalid');
  assert.equal(sentMail.to, 'recipient@example.invalid');
  assert.ok(sentMail.subject.startsWith('报告日报 '));

  const html = sentMail.html;
  if (process.env.BAOGAO_TEST_HTML_PATH) {
    fs.writeFileSync(process.env.BAOGAO_TEST_HTML_PATH, html, 'utf8');
  }
  assert.ok(html.includes('贵州茅台 &amp; A/B? &quot;增长&quot; #1 &lt;研报&gt;'));
  assert.ok(html.includes('&lt;机构 &amp; 公司&gt;'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt; &amp; test'));
  assert.ok(!html.includes('<img src=x onerror=alert(1)>'));
  const links = [...html.matchAll(/<a href="([^"]+)"[^>]*>查看<\/a>/g)].map((match) => new URL(match[1]));
  assert.equal(links.length, 4, 'Only nonempty titles have a search link');
  assert.deepEqual(links.map((link) => link.searchParams.get('q')), [domesticTitle, maliciousTitle, foreignTitle, '异常字符\uFFFD报告']);
  for (const link of links) {
    assert.equal(link.origin, 'https://www.google.com.hk');
    assert.equal(link.pathname, '/search');
    assert.deepEqual([...link.searchParams.keys()], ['q']);
  }
  assert.ok(links[0].href.includes('%26'));
  assert.ok(links[0].href.includes('%2F'));
  assert.ok(links[0].href.includes('%23'));
  assert.ok(links[0].href.includes('%22'));
  assert.ok(links[2].href.includes('%2B'));
  assert.ok(html.includes('target="_blank" rel="noopener noreferrer"'));

  providerResponses = { domestic: [], foreign: [] };
  sentMail = undefined;
  callCount = 0;
  const emptyRes = responseMock();
  await handler({ method: 'GET', query: { isImmediately: 'true' } }, emptyRes);
  assert.equal(emptyRes.statusCode, 200);
  assert.ok(sentMail.html.includes('暂无国内研报'));
  assert.ok(sentMail.html.includes('暂无国外机构研报'));
  assert.ok(!sentMail.html.includes('>查看</a>'));
  assert.equal(callCount, 2);
  global.fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.pageNum, 1);
    if (url.includes('/foreign-rt/')) return { ok: false, status: 502, text: async () => 'upstream unavailable' };
    const record = { id: 17, title: 'partial domestic report', securities: 'Fixture' };
    return { ok: true, text: async () => JSON.stringify({ code: 200, data: { records: [record], total: 1, pageNum: 1, pageSize: 20 } }) };
  };
  savedTaskExecution = undefined;
  savedExternalRecords = [];
  const partialRes = responseMock();
  await handler({ method: 'GET', query: { isImmediately: 'true' } }, partialRes);
  assert.equal(partialRes.statusCode, 200);
  assert.equal(partialRes.body.data.domesticCount, 1);
  assert.equal(partialRes.body.data.foreignCount, 0);
  assert.match(partialRes.body.data.errors[0], /foreign/);
  assert.equal(savedTaskExecution.status, 'PARTIAL');
  assert.equal(savedExternalRecords.length, 1, 'successful source records are persisted despite the other source failing');
  assert.match(sentMail.html, /本次为部分结果/);

  global.fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.pageNum, 1);
    const records = url.includes('/foreign-rt/') ? providerResponses.foreign : providerResponses.domestic;
    return { ok: true, text: async () => JSON.stringify({ code: 200, data: { records, total: records.length, pageNum: 1, pageSize: 20 } }) };
  };
  console.log('报告日报完整模拟验证通过：国内/国外链接、编码、HTML 转义、空标题和空结果。');
}

run().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => { global.fetch = originalFetch; });
