const fs = require('node:fs');
const path = require('node:path');
const { loadPlatformEnvironment } = require('../src/services/lib/loadPlatformEnvironment');

loadPlatformEnvironment(path.resolve(__dirname, '..'));

const { Sequelize, QueryTypes } = require('sequelize');

async function main() {
  const required = ['MYSQL_HOST', 'MYSQL_DATABASE', 'MYSQL_USER'];
  const missing = required.filter((key) => !process.env[key]?.trim());
  if (missing.length) throw new Error(`Missing database configuration: ${missing.join(', ')}`);
  const port = Number(process.env.MYSQL_PORT || 3306);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('MYSQL_PORT must be a valid TCP port.');

  const sequelize = new Sequelize(
    process.env.MYSQL_DATABASE,
    process.env.MYSQL_USER,
    process.env.MYSQL_PASSWORD || '',
    {
      host: process.env.MYSQL_HOST,
      port,
      dialect: 'mysql',
      logging: false,
      pool: { max: 1, min: 0, acquire: 30000, idle: 10000 },
    },
  );

  try {
    await sequelize.authenticate();
    await sequelize.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      migration_id VARCHAR(255) NOT NULL PRIMARY KEY,
      applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

    const directory = path.join(process.cwd(), 'database', 'migrations');
    const files = fs.readdirSync(directory).filter((name) => /^\d+_[\w-]+\.sql$/.test(name)).sort();
    const appliedRows = await sequelize.query('SELECT migration_id FROM schema_migrations', { type: QueryTypes.SELECT });
    const applied = new Set(appliedRows.map((row) => row.migration_id));

    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = fs.readFileSync(path.join(directory, file), 'utf8');
      const statements = sql.split(';').map((statement) => statement.trim()).filter(Boolean);
      for (const statement of statements) await sequelize.query(statement);
      await sequelize.query('INSERT INTO schema_migrations (migration_id) VALUES (:file)', { replacements: { file } });
      process.stdout.write(`[db:migrate] applied ${file}\n`);
    }

    process.stdout.write(`[db:migrate] up to date (${files.length} migrations)\n`);
  } finally {
    await sequelize.close();
  }
}

main().catch((error) => {
  process.stderr.write(`[db:migrate] failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
