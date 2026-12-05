import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../lib/database';

export interface ExternalDataRecordAttributes {
  id: number;
  provider: string;
  data_type: string;
  category: string;
  business_key: string;
  title: string;
  published_at: Date | null;
  first_execution_id: number | null;
  last_execution_id: number | null;
  payload: Record<string, unknown>;
  first_seen_at: Date;
  last_seen_at: Date;
  created_at: Date;
  updated_at: Date;
}

type Creation = Optional<ExternalDataRecordAttributes, 'id' | 'category' | 'published_at' | 'first_execution_id' | 'last_execution_id' | 'created_at' | 'updated_at'>;

class ExternalDataRecord extends Model<ExternalDataRecordAttributes, Creation> implements ExternalDataRecordAttributes {
  declare id: number;
  declare provider: string;
  declare data_type: string;
  declare category: string;
  declare business_key: string;
  declare title: string;
  declare published_at: Date | null;
  declare first_execution_id: number | null;
  declare last_execution_id: number | null;
  declare payload: Record<string, unknown>;
  declare first_seen_at: Date;
  declare last_seen_at: Date;
  declare created_at: Date;
  declare updated_at: Date;
}

ExternalDataRecord.init({
  id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
  provider: { type: DataTypes.STRING(32), allowNull: false },
  data_type: { type: DataTypes.STRING(32), allowNull: false },
  category: { type: DataTypes.STRING(64), allowNull: false, defaultValue: '' },
  business_key: { type: DataTypes.CHAR(64), allowNull: false },
  title: { type: DataTypes.STRING(1000), allowNull: false },
  published_at: { type: DataTypes.DATE, allowNull: true },
  first_execution_id: { type: DataTypes.BIGINT.UNSIGNED, allowNull: true },
  last_execution_id: { type: DataTypes.BIGINT.UNSIGNED, allowNull: true },
  payload: { type: DataTypes.JSON, allowNull: false },
  first_seen_at: { type: DataTypes.DATE(3), allowNull: false },
  last_seen_at: { type: DataTypes.DATE(3), allowNull: false },
  created_at: { type: DataTypes.DATE(3), allowNull: false, defaultValue: DataTypes.NOW },
  updated_at: { type: DataTypes.DATE(3), allowNull: false, defaultValue: DataTypes.NOW },
}, {
  sequelize,
  modelName: 'ExternalDataRecord',
  tableName: 'external_data_records',
  timestamps: false,
  indexes: [{ name: 'uq_external_business_record', unique: true, fields: ['provider', 'business_key'] }],
});

export default ExternalDataRecord;
