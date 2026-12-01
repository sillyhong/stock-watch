export type FutuBatchRun = {
  pid: number;
  startedAt: string;
  finishedAt?: string;
  status: 'running' | 'complete' | 'partial' | 'stopped' | 'failed' | 'interrupted';
  total: number;
  processed: number;
  skipped: number;
  reused: number;
  fetched: number;
  failed: number;
  requests: number;
  restricted?: boolean;
  error?: string;
  recentFailures: Array<{ secid: string; error: string }>;
};

export type FutuBatchStatus = {
  initialized: boolean;
  running: boolean;
  lockPresent: boolean;
  lastRun: FutuBatchRun | null;
};
