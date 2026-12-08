export type DataCenterView = 'overview' | 'stocks' | 'executions' | 'research' | 'news';
export type ExternalDataView = 'research' | 'news';
export type StockTaskType = 'RSI' | 'BACKTREND' | 'MAIN_TREND';
export type StockTaskOption = {
  value: string;
  label: string;
  market: 'A' | 'HK' | 'US';
  taskType: StockTaskType;
  interval: string;
};

type CatalogTask = {
  id: string;
  title: string;
  market: string;
  interval: string;
  feature: string;
};

export type DataCenterFilters = {
  market?: string;
  taskId?: string;
  executionId?: string;
  interval?: string;
  status?: string;
  taskType?: string;
  triggerType?: string;
  stock?: string;
  category?: string;
  provider?: string;
  startDate?: string;
  endDate?: string;
};

export type DataCenterFilterState = Record<DataCenterView, DataCenterFilters>;

export function getShanghaiDate(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function createDefaultDataCenterFilters(today: string): DataCenterFilterState {
  const todayRange = { startDate: today, endDate: today };
  return {
    overview: {},
    stocks: { ...todayRange },
    executions: { ...todayRange },
    research: { ...todayRange },
    news: { ...todayRange },
  };
}

export function updateViewFilters(
  state: DataCenterFilterState,
  view: DataCenterView,
  update: (current: DataCenterFilters) => DataCenterFilters,
): DataCenterFilterState {
  return { ...state, [view]: update(state[view]) };
}

export function externalProviderForView(view: ExternalDataView): 'BAOGAO' | 'REUTERS' {
  return view === 'research' ? 'BAOGAO' : 'REUTERS';
}

function matchesMarket(option: StockTaskOption, market?: string): boolean {
  return !market || market === 'ALL' || option.market === market;
}

function dataIntervalForTask(task: CatalogTask): string | undefined {
  if (task.interval !== 'BACKTREND') return task.interval;
  const match = task.id.match(/^backtrend-(day|5m|15m|30m|60m)-/i);
  return match?.[1].toUpperCase() === 'DAY' ? 'DAY' : match?.[1].toUpperCase();
}

export function buildStockTaskOptions(catalog: CatalogTask[]): StockTaskOption[] {
  const options = catalog.flatMap((task): StockTaskOption[] => {
    const market = task.market;
    const taskType: StockTaskType | undefined = task.interval === 'BACKTREND'
      ? 'BACKTREND'
      : task.feature === 'RSI' || task.feature === 'MAIN_TREND' ? task.feature : undefined;
    const interval = dataIntervalForTask(task);
    return taskType && (market === 'A' || market === 'HK' || market === 'US') && interval
      ? [{ value: task.id, label: task.title, market, taskType, interval }]
      : [];
  });

  return [
    ...options,
    { value: 'day-rsi-watch-a-all', label: 'A 股 · 全市场日 RSI', market: 'A', taskType: 'RSI', interval: 'DAY' },
    { value: 'backtrend-a-all', label: 'A 股 · 全市场日 RSI 回测', market: 'A', taskType: 'BACKTREND', interval: 'DAY' },
    { value: 'backtrend-day-hk', label: '港股 · 日线 RSI 回测', market: 'HK', taskType: 'BACKTREND', interval: 'DAY' },
    { value: 'backtrend-day-us', label: '美股 · 日线 RSI 回测', market: 'US', taskType: 'BACKTREND', interval: 'DAY' },
  ];
}

export function getStockTaskTypes(options: StockTaskOption[], market?: string): StockTaskType[] {
  return [...new Set(options.filter((option) => matchesMarket(option, market)).map((option) => option.taskType))];
}

export function getStockTaskIntervals(options: StockTaskOption[], market?: string, taskType?: string): string[] {
  return [...new Set(options
    .filter((option) => matchesMarket(option, market) && (!taskType || option.taskType === taskType))
    .map((option) => option.interval))];
}

export function getStockTasks(options: StockTaskOption[], market?: string, taskType?: string, interval?: string): StockTaskOption[] {
  return options.filter((option) => matchesMarket(option, market) &&
    (!taskType || option.taskType === taskType) && (!interval || option.interval === interval));
}

export function reconcileStockTaskFilters(
  current: DataCenterFilters,
  changed: 'market' | 'taskType' | 'interval',
  value: string | undefined,
  options: StockTaskOption[],
): DataCenterFilters {
  const next = { ...current, [changed]: value || undefined };
  const taskTypes = getStockTaskTypes(options, next.market);
  if (next.taskType && !taskTypes.includes(next.taskType as StockTaskType)) next.taskType = undefined;
  if (!next.taskType) {
    next.interval = undefined;
    next.taskId = undefined;
    return next;
  }
  const intervals = getStockTaskIntervals(options, next.market, next.taskType);
  if (next.interval && !intervals.includes(next.interval)) next.interval = undefined;
  if (changed === 'interval' && !next.interval) next.taskId = undefined;
  const tasks = getStockTasks(options, next.market, next.taskType, next.interval);
  if (next.taskId && !tasks.some((option) => option.value === next.taskId)) next.taskId = undefined;
  return next;
}
