# Task Data Center

The unified task data tables are created by versioned SQL migrations. Application startup never runs `sequelize.sync({ alter: true })`.

## Production rollout

1. The migration runner loads the matching `config/.env.production.local` or `config/.env.development.local`; explicitly exported environment variables take precedence.
2. From the project root, run `pnpm db:migrate`. The runner is repeatable and skips migrations recorded in `schema_migrations`; it also upgrades the legacy scheduler log enum required by 30/60-minute jobs.
3. `pnpm deploy` applies production migrations after the server fast-forward pull and before switching the build or restarting PM2. A migration failure stops the deployment.
4. Confirm `/stock/rsi-dashboard` loads and a subsequent scheduled run appears in the Data Center.

Do not restart the production application with this feature enabled until the migration has completed. A database write failure does not stop market collection; it logs `[task-data] ... failed; task continues without retry` and marks the execution `PARTIAL`. Failed writes are not replayed automatically.

## Storage behavior

- Production enables persistence by default. Set `ENABLE_DATABASE_STORAGE=false` to explicitly disable it.
- Local development keeps persistence disabled by default; set `ENABLE_DATABASE_STORAGE=true` only when intentionally testing against a configured database.
- `stock_klines` deduplicates on market, symbol, interval, and bar time. Vendor raw responses and authorization headers are not stored.
- Every successfully analyzed stock is recorded, including stocks without a signal. Pool sources/version are snapshotted on each execution.
- Reuters and report records are normalized, whitelisted business fields and deduplicated by provider/business key.
- The existing production log-cleanup task removes finished execution records after `TASK_EXECUTION_RETENTION_DAYS` (default 180), and K-lines, stock analysis results, and external business records after `STOCK_DATA_RETENTION_DAYS` (default 730). K-lines use their latest fetch time and external records use their last-seen time for retention.

## Tables

- `task_executions`: task, market, interval, pool snapshot, source counts, status, timing, failures, and mail outcome.
- `stock_klines`: normalized OHLCV/amount bars with provider and fetch time.
- `stock_task_results`: per-execution per-stock indicators and signal/result snapshots.
- `external_data_records`: Reuters news and research report business records.
