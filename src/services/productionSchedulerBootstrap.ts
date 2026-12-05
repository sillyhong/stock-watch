import { apiCatalog } from "@/config/apiCatalog";
import { recordSchedulerAction } from "@/services/schedulerRegistry";

const INITIAL_DELAY_MS = 3_000;
const RETRY_DELAY_MS = 15_000;
const REQUEST_TIMEOUT_MS = 10_000;

export const productionSchedulerEndpoints = [
  "/api/30-rsi-watch/hk",
  "/api/15-rsi-watch/hk",
  "/api/5-rsi-watch/hk",
  "/api/day-rsi-watch/hk",
  "/api/backtrend/15-rsi/hk",
  "/api/30-rsi-watch/a",
  "/api/15-rsi-watch/a",
  "/api/5-rsi-watch/a",
  "/api/day-rsi-watch/a",
  "/api/backtrend/30-rsi/a",
  "/api/backtrend/15-rsi/a",
  "/api/15-rsi-watch/us",
  "/api/day-rsi-watch/us",
  "/api/backtrend/15-rsi/us",
  "/api/day-rise/a/day",
  "/api/day-rise/hk/day",
  "/api/day-rise/us/day",
  "/api/day-rise/a/60m",
  "/api/baogao/daily",
  "/api/reuters",
  "/api/futu/mapping-batch",
  "/api/5-rsi-watch/us",
  "/api/30-rsi-watch/us",
  "/api/60-rsi-watch/a",
  "/api/60-rsi-watch/us",
  "/api/day-rise/hk/60m",
  "/api/day-rise/us/60m",
  "/api/day-rise/a/30m",
  "/api/day-rise/hk/30m",
  "/api/day-rise/us/30m",
  "/api/backtrend/30-rsi/hk",
  "/api/backtrend/30-rsi/us",
  "/api/backtrend/60-rsi/a",
  "/api/backtrend/60-rsi/hk",
  "/api/backtrend/60-rsi/us",
] as const;

type BootstrapState = {
  started: boolean;
  retryTimer?: ReturnType<typeof setTimeout>;
};

const globalState = globalThis as typeof globalThis & {
  __stockWatchProductionSchedulerBootstrap?: BootstrapState;
};

const pendingEndpoints = new Set<string>(productionSchedulerEndpoints);

const state: BootstrapState =
  globalState.__stockWatchProductionSchedulerBootstrap ?? { started: false };
globalState.__stockWatchProductionSchedulerBootstrap = state;

function isEnabled(): boolean {
  return (
    process.env.NODE_ENV === "production" &&
    process.env.ENABLE_PRODUCTION_SCHEDULERS !== "false"
  );
}

function getBaseUrl(): string {
  if (process.env.INTERNAL_SCHEDULER_BASE_URL) {
    return process.env.INTERNAL_SCHEDULER_BASE_URL.replace(/\/$/, "");
  }

  return `http://127.0.0.1:${process.env.PORT || "3008"}`;
}

function getAppBasePath(): string {
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";
  if (!basePath || basePath === "/") return "";
  return `/${basePath.replace(/^\/+|\/+$/g, "")}`;
}

async function registerEndpoint(endpoint: string): Promise<void> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(`${getBaseUrl()}${getAppBasePath()}${endpoint}`, {
      method: "GET",
      cache: "no-store",
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const task = apiCatalog.find((candidate) => candidate.endpoint === endpoint);
    if (task) {
      recordSchedulerAction({
        taskId: task.id,
        action: "start",
        message: "生产启动 bootstrap 已注册定时器",
      });
    }
  } finally {
    clearTimeout(timeout);
  }
}

async function registerAllEndpoints(): Promise<boolean> {
  let failed = false;

  for (const endpoint of pendingEndpoints) {
    try {
      await registerEndpoint(endpoint);
      pendingEndpoints.delete(endpoint);
    } catch (error) {
      failed = true;
      console.error(
        `[production-schedulers] failed to register ${endpoint}:`,
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  return !failed;
}

async function bootstrap(): Promise<void> {
  if (!isEnabled()) return;

  const succeeded = await registerAllEndpoints();
  if (succeeded) {
    console.info(
      `[production-schedulers] registered ${productionSchedulerEndpoints.length} timer endpoints`,
    );
    return;
  }

  state.retryTimer = setTimeout(() => {
    void bootstrap();
  }, RETRY_DELAY_MS);
}

export function startProductionSchedulerBootstrap(): void {
  if (!isEnabled() || state.started) return;

  state.started = true;
  state.retryTimer = setTimeout(() => {
    void bootstrap();
  }, INITIAL_DELAY_MS);

  console.info(
    `[production-schedulers] bootstrap scheduled in ${INITIAL_DELAY_MS}ms`,
  );
}
