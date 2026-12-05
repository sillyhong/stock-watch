import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../lib/database';

export interface StockKlineAttributes {
  id: number;
  market_type: string;
  stock_code: string;
  stock_name: string;
  interval_code: string;
  bar_time: string;
  open_price: number | null;
  high_price: number | null;
  low_price: number | null;
  close_price: number | null;
  volume: number | null;
  amount: number | null;
  source_provider: string;
  source_status: string;
  fetched_at: Date;
  created_at: Date;
  updated_at: Date;
}

type Creation = Optional<StockKlineAttributes, 'id' | 'stock_name' | 'open_price' | 'high_price' | 'low_price' | 'close_price' | 'volume' | 'amount' | 'source_status' | 'created_at' | 'updated_at'>;

class StockKline extends Model<StockKlineAttributes, Creation> implements StockKlineAttributes {
  declare id: number;
  declare market_type: string;
  declare stock_code: string;
  declare stock_name: string;
  declare interval_code: string;
  declare bar_time: string;
  declare open_price: number | null;
  declare high_price: number | null;
  declare low_price: number | null;
  declare close_price: number | null;
  declare volume: number | null;
  declare amount: number | null;
  declare source_provider: string;
  declare source_status: string;
  declare fetched_at: Date;
  declare created_at: Date;
  declare updated_at: Date;
}

StockKline.init({
  id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
  market_type: { type: DataTypes.STRING(8), allowNull: false },
  stock_code: { type: DataTypes.STRING(32), allowNull: false },
  stock_name: { type: DataTypes.STRING(120), allowNull: false, defaultValue: '' },
  interval_code: { type: DataTypes.STRING(16), allowNull: false },
  bar_time: { type: DataTypes.DATE, allowNull: false },
  open_price: { type: DataTypes.DECIMAL(24, 8), allowNull: true },
  high_price: { type: DataTypes.DECIMAL(24, 8), allowNull: true },
  low_price: { type: DataTypes.DECIMAL(24, 8), allowNull: true },
  close_price: { type: DataTypes.DECIMAL(24, 8), allowNull: true },
  volume: { type: DataTypes.DECIMAL(30, 4), allowNull: true },
  amount: { type: DataTypes.DECIMAL(30, 4), allowNull: true },
  source_provider: { type: DataTypes.STRING(24), allowNull: false },
  source_status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'SUCCESS' },
  fetched_at: { type: DataTypes.DATE(3), allowNull: false },
  created_at: { type: DataTypes.DATE(3), allowNull: false, defaultValue: DataTypes.NOW },
  updated_at: { type: DataTypes.DATE(3), allowNull: false, defaultValue: DataTypes.NOW },
}, {
  sequelize,
  modelName: 'StockKline',
  tableName: 'stock_klines',
  timestamps: false,
  indexes: [{ name: 'uq_stock_kline', unique: true, fields: ['market_type', 'stock_code', 'interval_code', 'bar_time'] }],
});

export default StockKline;
