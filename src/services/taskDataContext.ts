import { AsyncLocalStorage } from 'node:async_hooks';

export interface TaskDataContextValue {
  executionId: number | null;
  taskId: string;
  taskType: string;
  marketType: string;
  intervalCode: string;
  categoriesByCode?: Record<string, string[]>;
  sourceByStock?: Record<string, string[]>;
  persistenceErrors?: string[];
  persistenceFailureCount?: { count: number };
  invalidKlineSummary?: { total: number; byKind: Record<string, number>; sampleStocks: string[]; logged?: boolean };
}

const storage = new AsyncLocalStorage<TaskDataContextValue>();

export function withTaskDataContext<T>(context: TaskDataContextValue, action: () => Promise<T>): Promise<T> {
  return storage.run(context, action);
}

export function getTaskDataContext(): TaskDataContextValue | undefined {
  return storage.getStore();
}
