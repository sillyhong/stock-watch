const fs = require('fs');
const path = require('path');

const CONFIG_KEYS = new Set([
  'STOCK_ADMIN_TOKEN',
  'STOCK_SMTP_SERVICE',
  'STOCK_SENDER_EMAIL',
  'STOCK_RECIPIENT_EMAIL',
  'STOCK_SMTP_USER',
  'STOCK_SMTP_PASSWORD',
  'REUTERS_SMTP_SERVICE',
  'REUTERS_SENDER_EMAIL',
  'REUTERS_SMTP_USER',
  'REUTERS_SMTP_PASSWORD',
  'REUTERS_RECIPIENT_EMAIL',
  'MYSQL_HOST',
  'MYSQL_PORT',
  'MYSQL_DATABASE',
  'MYSQL_USER',
  'MYSQL_PASSWORD',
  'EASTMONEY_BROWSER_PATH',
  'FUTU_FALLBACK_ENABLED',
  'FUTU_QUOTE_PROVIDER',
  'FUTU_CLIENT_ID',
  'FUTU_REFRESH_TOKEN',
  'FUTU_ACCESS_TOKEN',
]);
const DATABASE_CONFIG_KEYS = new Set([
  'MYSQL_HOST',
  'MYSQL_PORT',
  'MYSQL_DATABASE',
  'MYSQL_USER',
  'MYSQL_PASSWORD',
]);

function parseValue(raw, file, lineNumber) {
  const value = raw.trim();
  if (value.startsWith('"') || value.startsWith("'")) {
    const quote = value[0];
    let end = 1;
    let escaped = false;
    for (; end < value.length; end += 1) {
      if (value[end] === quote && !escaped) break;
      escaped = value[end] === '\\' && !escaped;
    }
    if (end === value.length || !/^(?:\s*(?:#.*)?)$/.test(value.slice(end + 1))) {
      throw new Error(`Invalid environment value in ${file} at line ${lineNumber}.`);
    }
    const content = value.slice(1, end);
    return quote === '"'
      ? content.replace(/\\([\\"$nrt])/g, (_, character) => ({ n: '\n', r: '\r', t: '\t' }[character] ?? character))
      : content;
  }
  return value.replace(/\s+#.*$/, '').trimEnd();
}

function loadEnvironmentFile(projectRoot, environment, options = {}) {
  const file = path.join(projectRoot, 'config', `.env.${environment}.local`);
  const allowedKeys = options.allowedKeys || CONFIG_KEYS;
  let content;
  try {
    content = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT' && !options.required) return new Set();
    if (error.code === 'ENOENT') throw new Error(`Required environment file not found: ${file}`);
    throw error;
  }

  const shouldLoad = options.shouldLoad || ((key) => process.env[key] === undefined);
  const loadedKeys = new Set();
  for (const [index, line] of content.replace(/^\uFEFF/, '').split(/\r?\n/).entries()) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match || !allowedKeys.has(match[1]) || !shouldLoad(match[1])) continue;
    process.env[match[1]] = parseValue(match[2], file, index + 1);
    loadedKeys.add(match[1]);
  }
  return loadedKeys;
}

function loadPlatformEnvironment(projectRoot = process.cwd()) {
  const isProduction = process.env.NODE_ENV === 'production';
  const originalDatabaseEnvironment = new Set(
    [...DATABASE_CONFIG_KEYS].filter((key) => process.env[key] !== undefined),
  );
  const environment = isProduction ? 'production' : 'development';
  loadEnvironmentFile(projectRoot, environment, {
    shouldLoad: (key) => process.env[key] === undefined,
  });

  if (!isProduction && process.env.STOCK_WATCH_DB_ENV === 'production') {
    const loadedProductionDatabaseKeys = loadEnvironmentFile(projectRoot, 'production', {
      allowedKeys: DATABASE_CONFIG_KEYS,
      required: true,
      shouldLoad: (key) => !originalDatabaseEnvironment.has(key),
    });
    const missingKeys = ['MYSQL_HOST', 'MYSQL_DATABASE', 'MYSQL_USER'].filter(
      (key) => !originalDatabaseEnvironment.has(key) && !loadedProductionDatabaseKeys.has(key),
    );
    if (missingKeys.length) {
      throw new Error(`Production database configuration is missing: ${missingKeys.join(', ')}`);
    }
  }
}

module.exports = { loadPlatformEnvironment };
