const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const ts = require('typescript');

function loadBuilder() {
  const file = path.resolve(__dirname, '../services/reuters/reutersPersistence.ts');
  const mocks = {
    './reutersStorage': { normalizeReutersTitle: (value) => value.replace(/\s+/g, ' ').trim().toLowerCase() },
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
  return loaded.exports.buildReutersExternalRecords;
}

test('Reuters storage upserts all fetched entries and retains translations from daily files', () => {
  const buildRecords = loadBuilder();
  const dailyFile = {
    date: '2026-12-04',
    latestRunAt: '2026-12-04 08:00:00',
    items: {
      '2026-12-04 08:00:00': {
        us: [
          { publishedAt: '2026-12-04 07:00:00', en: 'Existing Reuters headline', zh: '已有译文', url: 'https://example.test/old' },
          { publishedAt: '2026-12-04 06:00:00', en: 'Untranslated headline', zh: 'Untranslated headline' },
        ],
        china: [],
        iran: [],
      },
    },
  };
  const records = buildRecords({
    us: [
      { title: 'Existing Reuters headline', publishedAt: '2026-12-04 07:00:00', url: 'https://example.test/old' },
      { title: 'New Reuters headline', publishedAt: '2026-12-04 09:00:00', url: 'https://example.test/new' },
      { title: 'Untranslated headline', publishedAt: '2026-12-04 06:00:00' },
    ],
    china: [{ title: 'China headline', publishedAt: '2026-12-04 09:10:00' }],
    iran: [],
  }, dailyFile, {
    us: [{ en: 'New Reuters headline', zh: '新译文', publishedAt: '2026-12-04 09:00:00' }],
    china: [],
    iran: [],
  });

  assert.equal(records.length, 4);
  assert.equal(records.find((row) => row.title === 'Existing Reuters headline').payload.translatedTitle, '已有译文');
  assert.equal(records.find((row) => row.title === 'New Reuters headline').payload.translatedTitle, '新译文');
  assert.equal(records.find((row) => row.title === 'Untranslated headline').payload.translatedTitle, null);
  assert.equal(records.find((row) => row.title === 'China headline').businessKey.startsWith('china:'), true);
});
