export type DataCenterView = 'overview' | 'stocks' | 'executions' | 'research' | 'news';
export type ExternalDataView = 'research' | 'news';
export type StockTaskType = 'RSI' | 'BACKTREND' | 'MAIN_TREND';
export type StockTaskOption = {
  value: string;
  label: string;
  market: 'A' | 'HK' | 'US';
  taskType: StockTaskType;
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

export function getStockTaskTypes(options: StockTaskOption[], market?: string): StockTaskType[] {
  return [...new Set(options.filter((option) => matchesMarket(option, market)).map((option) => option.taskType))];
}

export function getStockTasks(options: StockTaskOption[], market?: string, taskType?: string): StockTaskOption[] {
  return options.filter((option) => matchesMarket(option, market) && (!taskType || option.taskType === taskType));
}

export function reconcileStockTaskFilters(
  current: DataCenterFilters,
  changed: 'market' | 'taskType',
  value: string | undefined,
  options: StockTaskOption[],
): DataCenterFilters {
  const next = { ...current, [changed]: value || undefined };
  const taskTypes = getStockTaskTypes(options, next.market);
  if (next.taskType && !taskTypes.includes(next.taskType as StockTaskType)) next.taskType = undefined;
  const tasks = getStockTasks(options, next.market, next.taskType);
  if (next.taskId && !tasks.some((option) => option.value === next.taskId)) next.taskId = undefined;
  return next;
}
