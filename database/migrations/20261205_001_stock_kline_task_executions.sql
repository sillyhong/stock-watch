CREATE TABLE IF NOT EXISTS stock_kline_task_executions (
  execution_id BIGINT UNSIGNED NOT NULL,
  kline_id BIGINT UNSIGNED NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (execution_id, kline_id),
  KEY idx_kline_task_execution_kline (kline_id),
  CONSTRAINT fk_kline_task_execution_run FOREIGN KEY (execution_id)
    REFERENCES task_executions (id) ON DELETE CASCADE,
  CONSTRAINT fk_kline_task_execution_kline FOREIGN KEY (kline_id)
    REFERENCES stock_klines (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
