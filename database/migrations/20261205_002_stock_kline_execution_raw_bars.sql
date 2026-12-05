ALTER TABLE stock_kline_task_executions
  ADD COLUMN raw_bar JSON NULL AFTER kline_id,
  ADD COLUMN normalized_bar JSON NULL AFTER raw_bar;
