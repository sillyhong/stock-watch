import { AsyncLocalStorage } from 'node:async_hooks';

export type TaskTriggerType = 'scheduled' | 'manual' | 'api';

const storage = new AsyncLocalStorage<TaskTriggerType>();

export function withTaskTriggerContext<T>(triggerType: TaskTriggerType, action: () => Promise<T>): Promise<T> {
  return storage.run(triggerType, action);
}

export function getTaskTriggerType(): TaskTriggerType | undefined {
  return storage.getStore();
}
