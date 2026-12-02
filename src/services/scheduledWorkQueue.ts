type WorkQueueGlobal = typeof globalThis & { __stockWatchWorkQueues?: Map<string, Promise<void>> };
const root = globalThis as WorkQueueGlobal;
const queues = root.__stockWatchWorkQueues ?? new Map<string, Promise<void>>();
root.__stockWatchWorkQueues = queues;

/** Serialize scheduled work for the same task family and market in this process. */
export function runScheduledSerial<T>(key: string, work: () => Promise<T>): Promise<T> {
  const previous = queues.get(key) ?? Promise.resolve();
  const current = previous.then(work, work);
  const tail = current.then(() => undefined, () => undefined);
  queues.set(key, tail);
  return current.finally(() => { if (queues.get(key) === tail) queues.delete(key); });
}
