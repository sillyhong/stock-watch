const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const test = require('node:test');

test('database migration refuses to fall back to a default local database', () => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('MYSQL_')));
  env.NODE_ENV = 'test';
  env.MYSQL_HOST = '';
  env.MYSQL_DATABASE = '';
  env.MYSQL_USER = '';
  const result = spawnSync(process.execPath, [path.resolve(__dirname, '../../scripts/db-migrate.cjs')], {
    cwd: path.resolve(__dirname, '../..'),
    env,
    encoding: 'utf8',
  });

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Missing database configuration: MYSQL_HOST, MYSQL_DATABASE, MYSQL_USER/);
});
