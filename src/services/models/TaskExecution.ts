import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../lib/database';

export interface TaskExecutionAttributes {
  id: number;
  task_id: string;
  task_type: string;
  market_type: string;
  interval_code: string;
  trigger_type: string;
  status: string;
  pool_sources: string[] | null;
  pool_version: number | null;
  requested_count: number;
  success_count: number;
  failure_count: number;
  result_count: number;
  email_sent: boolean;
  source_summary: Record<string, unknown> | null;
  error_summary: string | null;
  started_at: Date;
  finished_at: Date | null;
  duration_ms: number | null;
  created_at: Date;
}

type TaskExecutionCreation = Optional<TaskExecutionAttributes, 'id' | 'status' | 'pool_sources' | 'pool_version' | 'requested_count' | 'success_count' | 'failure_count' | 'result_count' | 'email_sent' | 'source_summary' | 'error_summary' | 'finished_at' | 'duration_ms' | 'created_at'>;

class TaskExecution extends Model<TaskExecutionAttributes, TaskExecutionCreation> implements TaskExecutionAttributes {
  declare id: number;
  declare task_id: string;
  declare task_type: string;
  declare market_type: string;
  declare interval_code: string;
  declare trigger_type: string;
  declare status: string;
  declare pool_sources: string[] | null;
  declare pool_version: number | null;
  declare requested_count: number;
  declare success_count: number;
  declare failure_count: number;
  declare result_count: number;
  declare email_sent: boolean;
  declare source_summary: Record<string, unknown> | null;
  declare error_summary: string | null;
  declare started_at: Date;
  declare finished_at: Date | null;
  declare duration_ms: number | null;
  declare created_at: Date;
}

TaskExecution.init({
  id: { type: DataTypes.BIGINT.UNSIGNED, autoIncrement: true, primaryKey: true },
  task_id: { type: DataTypes.STRING(128), allowNull: false },
  task_type: { type: DataTypes.STRING(40), allowNull: false },
  market_type: { type: DataTypes.STRING(8), allowNull: false },
  interval_code: { type: DataTypes.STRING(16), allowNull: false },
  trigger_type: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'scheduled' },
  status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'RUNNING' },
  pool_sources: { type: DataTypes.JSON, allowNull: true },
  pool_version: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
  requested_count: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
  success_count: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
  failure_count: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
  result_count: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
  email_sent: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  source_summary: { type: DataTypes.JSON, allowNull: true },
  error_summary: { type: DataTypes.TEXT, allowNull: true },
  started_at: { type: DataTypes.DATE(3), allowNull: false },
  finished_at: { type: DataTypes.DATE(3), allowNull: true },
  duration_ms: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
  created_at: { type: DataTypes.DATE(3), allowNull: false, defaultValue: DataTypes.NOW },
}, { sequelize, modelName: 'TaskExecution', tableName: 'task_executions', timestamps: false });

export default TaskExecution;
