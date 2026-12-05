import { DataTypes, Model } from 'sequelize';
import sequelize from '../lib/database';

export interface StockKlineTaskExecutionAttributes {
  execution_id: number;
  kline_id: number;
  raw_bar: Record<string, unknown> | string | null;
  normalized_bar: Record<string, unknown> | string | null;
  created_at: Date;
}

class StockKlineTaskExecution extends Model<StockKlineTaskExecutionAttributes> implements StockKlineTaskExecutionAttributes {
  declare execution_id: number;
  declare kline_id: number;
  declare raw_bar: Record<string, unknown> | string | null;
  declare normalized_bar: Record<string, unknown> | string | null;
  declare created_at: Date;
}

StockKlineTaskExecution.init({
  execution_id: { type: DataTypes.BIGINT.UNSIGNED, primaryKey: true, allowNull: false },
  kline_id: { type: DataTypes.BIGINT.UNSIGNED, primaryKey: true, allowNull: false },
  raw_bar: { type: DataTypes.JSON, allowNull: true },
  normalized_bar: { type: DataTypes.JSON, allowNull: true },
  created_at: { type: DataTypes.DATE(3), allowNull: false, defaultValue: DataTypes.NOW },
}, {
  sequelize,
  modelName: 'StockKlineTaskExecution',
  tableName: 'stock_kline_task_executions',
  timestamps: false,
  indexes: [{ name: 'idx_kline_task_execution_kline', fields: ['kline_id'] }],
});

export default StockKlineTaskExecution;
