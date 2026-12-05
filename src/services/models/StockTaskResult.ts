import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../lib/database';

export interface StockTaskResultAttributes {
  id: number;
  execution_id: number | null;
  task_id: string;
  task_type: string;
  market_type: string;
  interval_code: string;
  stock_code: string;
  stock_name: string;
  pool_categories: string[] | null;
  bar_time: string | null;
  price: number | null;
  source_provider: string;
  source_status: string;
  analysis_type: string;
  indicators: Record<string, unknown> | null;
  signal: string | null;
  result_data: Record<string, unknown> | null;
  created_at: Date;
}

type Creation = Optional<StockTaskResultAttributes, 'id' | 'execution_id' | 'stock_name' | 'pool_categories' | 'bar_time' | 'price' | 'source_status' | 'indicators' | 'signal' | 'result_data' | 'created_at'>;

class StockTaskResult extends Model<StockTaskResultAttributes, Creation> implements StockTaskResultAttributes {
  declare id: number;
  declare execution_id: number | null;
  declare task_id: string;
  declare task_type: string;
  declare market_type: string;
  declare interval_code: string;
  declare stock_code: string;
  declare stock_name: string;
  declare pool_categories: string[] | null;
  declare bar_time: string | null;
  declare price: number | null;
  declare source_provider: string;
  declare source_status: string;
  declare analysis_type: string;
  declare indicators: Record<string, unknown> | null;
  declare signal: string | null;
  declare result_data: Record<string, unknown> | null;
  declare created_at: Date;
}

StockTaskResult.init({
  id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
  execution_id: { type: DataTypes.BIGINT.UNSIGNED, allowNull: true },
  task_id: { type: DataTypes.STRING(128), allowNull: false },
  task_type: { type: DataTypes.STRING(40), allowNull: false },
  market_type: { type: DataTypes.STRING(8), allowNull: false },
  interval_code: { type: DataTypes.STRING(16), allowNull: false },
  stock_code: { type: DataTypes.STRING(32), allowNull: false },
  stock_name: { type: DataTypes.STRING(120), allowNull: false, defaultValue: '' },
  pool_categories: { type: DataTypes.JSON, allowNull: true },
  bar_time: { type: DataTypes.DATE, allowNull: true },
  price: { type: DataTypes.DECIMAL(24, 8), allowNull: true },
  source_provider: { type: DataTypes.STRING(24), allowNull: false },
  source_status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'SUCCESS' },
  analysis_type: { type: DataTypes.STRING(40), allowNull: false },
  indicators: { type: DataTypes.JSON, allowNull: true },
  signal: { type: DataTypes.STRING(120), allowNull: true },
  result_data: { type: DataTypes.JSON, allowNull: true },
  created_at: { type: DataTypes.DATE(3), allowNull: false, defaultValue: DataTypes.NOW },
}, {
  sequelize,
  modelName: 'StockTaskResult',
  tableName: 'stock_task_results',
  timestamps: false,
  indexes: [{ name: 'uq_stock_task_result', unique: true, fields: ['execution_id', 'stock_code'] }],
});

export default StockTaskResult;
