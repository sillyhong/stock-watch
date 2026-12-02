const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
function load() {
  const file = path.resolve(__dirname, '../services/manualRsiResult.ts');
  const m = new Module(file, module); m.filename = file; m.paths = Module._nodeModulePaths(path.dirname(file));
  m._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText, file);
  return m.exports;
}
test('后台结果跨重载保存并脱敏、过期隐藏、路径受限', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rsi-results-')), oldCwd = process.cwd(), oldSecret = process.env.TEST_SMTP_PASSWORD;
  try {
    process.chdir(root); process.env.TEST_SMTP_PASSWORD = 'fixture-secret-value';
    const results = load(); await results.saveManualRsiResult('rsi-watch-30m-a', ['fixture@example.test fixture-secret-value 结果']);
    const again = load(), item = await again.readManualRsiResult('rsi-watch-30m-a');
    assert.ok(item.data[0].includes('[已隐藏]'));
    assert.ok(!JSON.stringify(item).includes('fixture@example.test'));
    assert.ok(!JSON.stringify(item).includes('fixture-secret-value'));
    const file = path.join(root, 'var/scheduler-results/rsi-watch-30m-a.json');
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    fs.writeFileSync(file, JSON.stringify({ ...item, finishedAt: new Date(Date.now() - 25 * 3600000).toISOString() }));
    assert.equal(await again.readManualRsiResult('rsi-watch-30m-a'), null);
    await assert.rejects(again.readManualRsiResult('../secret'), /Unknown/);
    await assert.rejects(results.saveManualRsiResult('rsi-watch-30m-a', [{ secret: 'no' }]), /Unexpected/);
  } finally { process.chdir(oldCwd); if (oldSecret === undefined) delete process.env.TEST_SMTP_PASSWORD; else process.env.TEST_SMTP_PASSWORD = oldSecret; fs.rmSync(root, { recursive: true, force: true }); }
});
