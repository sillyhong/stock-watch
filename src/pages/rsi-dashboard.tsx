import React, { useEffect, useMemo, useRef, useState } from 'react';
import dayjs, { Dayjs } from 'dayjs';
import {
  Alert, Button, Card, DatePicker, Drawer, Empty, Input, Modal, Pagination,
  Select, Space, Statistic, Table, Tabs, Tag, Typography, message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  DatabaseOutlined, DownloadOutlined, FilterOutlined, ReloadOutlined,
} from '@ant-design/icons';
import { apiCatalog } from '@/config/apiCatalog';
import { withAppBasePath } from '@/services/appPath';
import {
  buildStockTaskOptions,
  getStockTaskIntervals,
  getStockTaskTypes,
  getStockTasks,
  reconcileStockTaskFilters,
  externalProviderForView,
  updateViewFilters,
  createDefaultDataCenterFilters,
  getShanghaiDate,
  type DataCenterFilterState,
  type DataCenterFilters,
  type DataCenterView,
  type StockTaskOption,
  type StockTaskType,
} from './utils/dataCenterFilterState';
import { buildGoogleNewsSearchUrl } from '@/services/googleSearch';
import { LatestRequestGuard } from './utils/latestRequestGuard';
import { formatStockPrice } from './utils/dataCenterFormatting';
import KlineChart from '@/components/KlineChart';
import styles from './rsi-dashboard.module.css';

type RowData = Record<string, unknown> & { id?: number; created_at?: string; started_at?: string };
type DataView = DataCenterView;
type Filters = DataCenterFilters;
type PageResult = { rows: RowData[]; pagination: { page: number; limit: number; total: number; totalPages: number } };
type OverviewResult = {
  totals: { executions: number; stockResults: number; klines: number; researchRecords: number; newsRecords: number };
  lastSevenDays: Record<string, number>;
  recentRuns: RowData[];
};

type MobileField = { label: string; value: React.ReactNode; fullWidth?: boolean };

function selectOptionChildren<Value extends string>(options: Array<{ value: Value; label: string }>) {
  return options.map(({ value, label }) => <Select.Option key={value} value={value} label={label}>{label}</Select.Option>);
}

function MobileRecordCard({
  title,
  subtitle,
  summary,
  fields,
  actions,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  summary: React.ReactNode;
  fields: MobileField[];
  actions?: React.ReactNode;
}) {
  return (
    <details className={styles.mobileRecord}>
      <summary className={styles.mobileRecordSummary}>
        <span className={styles.mobileRecordHeading}>
          <strong>{title}</strong>
          {subtitle && <span className={styles.mobileRecordSubtitle}>{subtitle}</span>}
          <span className={styles.mobileRecordBadges}>{summary}</span>
        </span>
        <span className={styles.expandLabel}>详情 <span aria-hidden="true">⌄</span></span>
      </summary>
      <dl className={styles.mobileRecordFields}>
        {fields.map(({ label, value, fullWidth }) => (
          <div key={label} className={`${styles.mobileRecordField} ${fullWidth ? styles.mobileRecordFieldWide : ''}`}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {actions && <div className={styles.mobileRecordActions}>{actions}</div>}
    </details>
  );
}

const intervalOptions = [
  { value: '5M', label: '5 分钟' }, { value: '15M', label: '15 分钟' },
  { value: '30M', label: '30 分钟' }, { value: '60M', label: '60 分钟' },
  { value: 'DAY', label: '日线' }, { value: 'WEEK', label: '周线' }, { value: 'MONTH', label: '月线' },
];
const marketOptions = [
  { value: 'A', label: 'A 股' }, { value: 'HK', label: '港股' }, { value: 'US', label: '美股' }, { value: 'ALL', label: '全市场' },
];
const taskOptions = [...apiCatalog.map((task) => ({ value: task.id, label: task.title })),
  { value: 'day-rsi-watch-a-all', label: 'A 股 · 全市场日 RSI' },
  { value: 'backtrend-a-all', label: 'A 股 · 全市场日 RSI 回测' },
  { value: 'reuters', label: 'Reuters 新闻采集' }, { value: 'baogao-daily', label: '每日研报' }]
  .filter((task, index, all) => all.findIndex((item) => item.value === task.value) === index);
const taskTypeOptions = [
  { value: 'RSI', label: 'RSI' }, { value: 'BACKTREND', label: '回测' },
  { value: 'MAIN_TREND', label: '主涨段' }, { value: 'REUTERS', label: 'Reuters' },
  { value: 'RESEARCH_REPORT', label: '研报' }, { value: 'MAINTENANCE', label: '维护' },
];
const stockTaskTypeLabels: Record<StockTaskType, string> = {
  RSI: 'RSI', BACKTREND: '回测', MAIN_TREND: '主涨段',
};
const stockTaskOptions: StockTaskOption[] = buildStockTaskOptions(apiCatalog);
const triggerTypeOptions = [
  { value: 'scheduled', label: '定时' }, { value: 'manual', label: '手动' }, { value: 'api', label: '接口' },
];
const KLINE_PAGE_SIZE = 100;
const reportCategoryOptions = [
  { value: 'DOMESTIC', label: '国内研报' }, { value: 'FOREIGN', label: '国外机构' },
];
const newsCategoryOptions = [
  { value: 'US', label: '美国' }, { value: 'CHINA', label: '中国' }, { value: 'IRAN', label: '伊朗' },
];
const externalCategoryLabels: Record<string, string> = {
  DOMESTIC: '国内研报', FOREIGN: '国外机构', US: '美国', CHINA: '中国', IRAN: '伊朗',
};

function recordPayload(row: RowData): Record<string, unknown> {
  if (row.payload && typeof row.payload === 'object') return row.payload as Record<string, unknown>;
  if (typeof row.payload === 'string') {
    try {
      const parsed: unknown = JSON.parse(row.payload);
      return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {};
    } catch { return {}; }
  }
  return {};
}

function formatDate(value: unknown): string {
  if (!value) return '-';
  const parsed = dayjs(String(value));
  return parsed.isValid() ? parsed.format('YYYY-MM-DD HH:mm:ss') : String(value);
}

function renderDateTime(value: unknown): React.ReactNode {
  return <span className={styles.timeValue}>{formatDate(value)}</span>;
}

function jsonText(value: unknown): string {
  if (value === null || value === undefined) return '-';
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
}

function executionKlineValue(row: RowData, field: string): React.ReactNode {
  let snapshot = row.execution_bar;
  if (typeof snapshot === 'string') {
    try { snapshot = JSON.parse(snapshot) as unknown; } catch { snapshot = null; }
  }
  const value = snapshot && typeof snapshot === 'object' && field in snapshot
    ? (snapshot as Record<string, unknown>)[field]
    : row[field];
  if (value === null || value === undefined) return '-';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  return JSON.stringify(value);
}

function statusColor(value: unknown): string {
  if (value === 'SUCCESS') return 'success';
  if (value === 'PARTIAL') return 'warning';
  if (value === 'FAILED') return 'error';
  return 'processing';
}

function buildQuery(view: DataView | 'klines', filters: Filters, page = 1, limit = 25, format?: string): URLSearchParams {
  const apiView = view === 'research' || view === 'news' ? 'external' : view;
  const params = new URLSearchParams({ view: apiView, page: String(page), limit: String(limit) });
  let allowed: string[];
  if (view === 'executions') {
    allowed = ['market', 'taskId', 'taskType', 'triggerType', 'interval', 'status', 'category', 'startDate', 'endDate'];
  } else if (view === 'stocks') {
    allowed = ['market', 'taskId', 'taskType', 'interval', 'stock', 'category', 'startDate', 'endDate'];
  } else if (view === 'klines') {
    allowed = ['market', 'taskId', 'executionId', 'interval', 'stock', 'startDate', 'endDate'];
  } else if (view === 'research' || view === 'news') {
    allowed = ['category', 'stock', 'startDate', 'endDate'];
    params.set('provider', externalProviderForView(view));
  } else {
    allowed = [];
  }
  allowed.forEach((key) => {
    const value = filters[key as keyof Filters];
    if (value) params.set(key, value);
  });
  if (format) params.set('format', format);
  return params;
}

export default function RSIDashboard() {
  const [view, setView] = useState<DataView>('stocks');
  const [page, setPage] = useState(1);
  const [dateFiltersReady, setDateFiltersReady] = useState(false);
  const [draftByView, setDraftByView] = useState<DataCenterFilterState>(() => createDefaultDataCenterFilters(''));
  const [filtersByView, setFiltersByView] = useState<DataCenterFilterState>(() => createDefaultDataCenterFilters(''));
  const [overview, setOverview] = useState<OverviewResult | null>(null);
  const [tableData, setTableData] = useState<PageResult>({ rows: [], pagination: { page: 1, limit: 25, total: 0, totalPages: 0 } });
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<RowData | null>(null);
  const [selectedStock, setSelectedStock] = useState<RowData | null>(null);
  const [klines, setKlines] = useState<PageResult['rows']>([]);
  const [klineHistoryRows, setKlineHistoryRows] = useState<RowData[]>([]);
  const [klineHistoryWarning, setKlineHistoryWarning] = useState(false);
  const [klinesLoading, setKlinesLoading] = useState(false);
  const [klinePagination, setKlinePagination] = useState({ page: 1, total: 0 });
  const [klineAssociationMode, setKlineAssociationMode] = useState<'exact' | 'legacy-estimated'>('exact');
  const klineRequestGuard = useRef(new LatestRequestGuard());
  const [exporting, setExporting] = useState(false);
  const draft = draftByView[view];
  const filters = filtersByView[view];

  const taskChoices = useMemo(() => taskOptions.map(({ value, label }) => ({ value, label })), []);
  const stockTaskTypeChoices = getStockTaskTypes(stockTaskOptions, draft.market)
    .map((value) => ({ value, label: stockTaskTypeLabels[value] }));
  const stockIntervalChoices = getStockTaskIntervals(stockTaskOptions, draft.market, draft.taskType)
    .map((value) => ({ value, label: intervalOptions.find((option) => option.value === value)?.label ?? value }));
  const stockTaskChoices = getStockTasks(stockTaskOptions, draft.market, draft.taskType, draft.interval)
    .map(({ value, label }) => ({ value, label }));
  const isExternalView = view === 'research' || view === 'news';

  async function loadOverview() {
    const response = await fetch(withAppBasePath('/api/data-center?view=overview'), { cache: 'no-store' });
    const payload = await response.json();
    if (!response.ok || !payload.success) throw new Error(payload.error || '读取数据概览失败');
    setOverview(payload.data as OverviewResult);
  }

  useEffect(() => {
    const defaults = createDefaultDataCenterFilters(getShanghaiDate());
    setDraftByView(defaults);
    setFiltersByView(defaults);
    setDateFiltersReady(true);
  }, []);

  useEffect(() => {
    if (!dateFiltersReady) return undefined;
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const query = buildQuery(view, filters, page);
        const response = await fetch(withAppBasePath(`/api/data-center?${query}`), { cache: 'no-store' });
        const payload = await response.json();
        if (!response.ok || !payload.success) throw new Error(payload.error || '读取数据失败');
        if (cancelled) return;
        if (view === 'overview') setOverview(payload.data as OverviewResult);
        else setTableData(payload as PageResult);
      } catch (error) {
        if (!cancelled) message.error(error instanceof Error ? error.message : '数据中心暂不可用');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [dateFiltersReady, view, page, filters]);

  async function exportCurrentView() {
    setExporting(true);
    try {
      const query = buildQuery(view, filters, 1, 10000, 'csv');
      const response = await fetch(withAppBasePath(`/api/data-center?${query}`), { cache: 'no-store' });
      if (!response.ok) {
        const payload = await response.json();
        throw new Error(payload.error || '导出失败');
      }
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = `stock-watch-${view}-${dayjs().format('YYYYMMDD-HHmm')}.csv`;
      link.click();
      URL.revokeObjectURL(objectUrl);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '导出失败');
    } finally {
      setExporting(false);
    }
  }

  async function showKlines(record: RowData, requestedPage = 1, isNewSelection = true) {
    const requestId = klineRequestGuard.current.begin();
    if (isNewSelection) {
      setSelectedStock(record);
      setKlineAssociationMode('exact');
      setKlinePagination({ page: 1, total: 0 });
    }
    setKlines([]);
    setKlineHistoryRows([]);
    setKlineHistoryWarning(false);
    setKlinesLoading(true);
    try {
      const klineFilters = {
        market: String(record.market_type ?? ''),
        executionId: record.execution_id == null ? undefined : String(record.execution_id),
        interval: String(record.interval_code ?? ''),
        stock: String(record.stock_code ?? ''),
      };
      const query = buildQuery('klines', klineFilters, requestedPage, KLINE_PAGE_SIZE);
      const response = await fetch(withAppBasePath(`/api/data-center?${query}`), { cache: 'no-store' });
      const payload = await response.json();
      if (!response.ok || !payload.success) throw new Error(payload.error || '读取 K 线失败');
      if (!klineRequestGuard.current.isCurrent(requestId)) return;

      let historyRows: RowData[] = [];
      let historyWarning = false;
      const total = Number(payload.pagination?.total ?? 0);
      if (total > requestedPage * KLINE_PAGE_SIZE) {
        const historyQuery = buildQuery('klines', klineFilters, requestedPage + 1, KLINE_PAGE_SIZE);
        try {
          const historyResponse = await fetch(withAppBasePath(`/api/data-center?${historyQuery}`), { cache: 'no-store' });
          const historyPayload = await historyResponse.json();
          if (!historyResponse.ok || !historyPayload.success) throw new Error('无法读取均线所需的前置 K 线');
          historyRows = Array.isArray(historyPayload.rows) ? historyPayload.rows.slice(0, 19) : [];
          historyWarning = historyRows.length < Math.min(19, total - requestedPage * KLINE_PAGE_SIZE);
        } catch {
          historyWarning = true;
        }
      }
      if (!klineRequestGuard.current.isCurrent(requestId)) return;
      setKlines(payload.rows);
      setKlineHistoryRows(historyRows);
      setKlineHistoryWarning(historyWarning);
      setKlinePagination({ page: payload.pagination.page, total });
      setKlineAssociationMode(payload.associationMode === 'legacy-estimated' ? 'legacy-estimated' : 'exact');
    } catch (error) {
      if (klineRequestGuard.current.isCurrent(requestId)) {
        setKlines([]);
        setKlineHistoryRows([]);
        setKlineHistoryWarning(false);
        setKlinePagination({ page: requestedPage, total: 0 });
        message.error(error instanceof Error ? error.message : '读取 K 线失败');
      }
    } finally {
      if (klineRequestGuard.current.isCurrent(requestId)) setKlinesLoading(false);
    }
  }

  function updateDraft(key: keyof Filters, value?: string) {
    setDraftByView((current) => updateViewFilters(current, view, (active) => {
      if (view === 'stocks' && (key === 'market' || key === 'taskType' || key === 'interval')) {
        return reconcileStockTaskFilters(active, key, value, stockTaskOptions);
      }
      return { ...active, [key]: value || undefined };
    }));
  }

  function applyFilters() {
    setFiltersByView((current) => updateViewFilters(current, view, () => ({ ...draft })));
    setPage(1);
  }

  const stockColumns: ColumnsType<RowData> = [
    { title: '任务', dataIndex: 'task_id', width: 190, ellipsis: true },
    { title: '市场 / 周期', width: 120, render: (_, row) => `${row.market_type} · ${row.interval_code}` },
    { title: '股票', width: 180, render: (_, row) => <><strong>{String(row.stock_name || '-')}</strong><br /><Typography.Text type="secondary">{String(row.stock_code || '')}</Typography.Text></> },
    { title: '分类快照', dataIndex: 'pool_categories', width: 220, render: (value) => <Typography.Text ellipsis={{ tooltip: jsonText(value) }}>{Array.isArray(value) ? value.join(', ') : '-'}</Typography.Text> },
    { title: '最新价', dataIndex: 'price', width: 100, render: formatStockPrice },
    { title: '信号', dataIndex: 'signal', width: 160, render: (value, row) => row.source_status === 'ANALYSIS_FAILED'
      ? <Tag color="error">分析失败</Tag>
      : <Space>{value ? <Tag color="gold">{String(value)}</Tag> : <Typography.Text type="secondary">未命中</Typography.Text>}{row.source_status === 'ANALYSIS_PARTIAL' && <Tag color="warning">指标不全</Tag>}</Space> },
    { title: '数据源', dataIndex: 'source_provider', width: 130, render: (value) => <Tag>{String(value || '-')}</Tag> },
    { title: '创建时间', dataIndex: 'created_at', width: 210, className: styles.timeColumn, render: renderDateTime },
    { title: '指标明细', key: 'indicators', width: 110, render: (_, row) => <Button size="small" onClick={() => setDetail(row)}>查看</Button> },
    { title: '明细', key: 'detail', fixed: 'right', width: 100, render: (_, row) => <Button size="small" onClick={() => { void showKlines(row); }}>K 线</Button> },
  ];

  const executionColumns: ColumnsType<RowData> = [
    { title: '任务', dataIndex: 'task_id', width: 200, ellipsis: true },
    { title: '类型', dataIndex: 'task_type', width: 145 },
    { title: '市场 / 周期', width: 125, render: (_, row) => `${row.market_type} · ${row.interval_code}` },
    { title: '触发 / 状态', width: 145, render: (_, row) => <><Tag>{String(row.trigger_type)}</Tag><Tag color={statusColor(row.status)}>{String(row.status)}</Tag></> },
    { title: '股票数', width: 130, render: (_, row) => `${row.success_count ?? 0} / ${row.requested_count ?? 0} 成功 · ${row.failure_count ?? 0} 失败` },
    { title: '结果 / 邮件', width: 120, render: (_, row) => `${row.result_count ?? 0} 条 · ${row.email_sent ? '已发送' : '未发送'}` },
    { title: '开始时间', dataIndex: 'started_at', width: 210, className: styles.timeColumn, render: renderDateTime },
    { title: '耗时', dataIndex: 'duration_ms', width: 100, render: (value) => value == null ? '-' : `${value} ms` },
    { title: '错误摘要', dataIndex: 'error_summary', width: 240, ellipsis: true, render: (value) => value ? <Typography.Text type="danger">{String(value)}</Typography.Text> : '-' },
    { title: '详情', key: 'detail', fixed: 'right', width: 90, render: (_, row) => <Button size="small" onClick={() => setDetail(row)}>查看</Button> },
  ];

  const researchColumns: ColumnsType<RowData> = [
    { title: '机构', width: 160, render: (_, row) => {
      const payload = recordPayload(row);
      return String(payload.securities || payload.companyName || '-');
    } },
    { title: '研报分类', dataIndex: 'category', width: 130, render: (value) => externalCategoryLabels[String(value)] || String(value || '-') },
    { title: '研报类型 / 行业', width: 170, render: (_, row) => {
      const payload = recordPayload(row);
      return [payload.reportType, payload.industry].filter(Boolean).map(String).join(' · ') || '-';
    } },
    { title: '覆盖标的', width: 180, render: (_, row) => {
      const payload = recordPayload(row);
      const name = payload.stockName || payload.companyName;
      const code = payload.stockCode || payload.companycode;
      return [name, code].filter(Boolean).map(String).join(' · ') || '-';
    } },
    { title: '研报标题', dataIndex: 'title', ellipsis: true },
    { title: '发布时间', dataIndex: 'published_at', width: 210, className: styles.timeColumn, render: renderDateTime },
    { title: '首次入库', dataIndex: 'created_at', width: 210, className: styles.timeColumn, render: renderDateTime },
    { title: '详情', key: 'detail', fixed: 'right', width: 90, render: (_, row) => <Button size="small" onClick={() => setDetail(row)}>查看</Button> },
  ];

  const newsColumns: ColumnsType<RowData> = [
    { title: '地区', dataIndex: 'category', width: 100, render: (value) => <Tag color="blue">{externalCategoryLabels[String(value)] || String(value || '-')}</Tag> },
    { title: '新闻标题', dataIndex: 'title', ellipsis: true, render: (value, row) => {
      const translatedTitle = String(recordPayload(row).translatedTitle || '').trim();
      const originalTitle = String(value || '-');
      return translatedTitle && translatedTitle !== originalTitle
        ? <><strong>{translatedTitle}</strong><br /><Typography.Text type="secondary">{originalTitle}</Typography.Text></>
        : originalTitle;
    } },
    { title: '发布时间', dataIndex: 'published_at', width: 210, className: styles.timeColumn, render: renderDateTime },
    { title: '首次入库', dataIndex: 'created_at', width: 210, className: styles.timeColumn, render: renderDateTime },
    { title: '原文', width: 80, render: (_, row) => {
      const url = recordPayload(row).url;
      return typeof url === 'string' && url ? <a href={url} target="_blank" rel="noreferrer">打开</a> : '-';
    } },
    { title: 'Google 搜索', width: 130, render: (_, row) => {
      const searchUrl = buildGoogleNewsSearchUrl(row.title);
      return searchUrl ? <a href={searchUrl} target="_blank" rel="noreferrer">搜索标题</a> : '-';
    } },
    { title: '详情', key: 'detail', fixed: 'right', width: 90, render: (_, row) => <Button size="small" onClick={() => setDetail(row)}>查看</Button> },
  ];

  const klineColumns: ColumnsType<RowData> = [
    { title: 'K 线时间', dataIndex: 'bar_time', width: 210, className: styles.timeColumn, render: (_, row) => renderDateTime(executionKlineValue(row, 'bar_time')) },
    { title: '开', dataIndex: 'open_price', render: (_, row) => executionKlineValue(row, 'open_price') },
    { title: '高', dataIndex: 'high_price', render: (_, row) => executionKlineValue(row, 'high_price') },
    { title: '低', dataIndex: 'low_price', render: (_, row) => executionKlineValue(row, 'low_price') },
    { title: '收', dataIndex: 'close_price', render: (_, row) => executionKlineValue(row, 'close_price') },
    { title: '成交量', dataIndex: 'volume', render: (_, row) => executionKlineValue(row, 'volume') },
    { title: '成交额', dataIndex: 'amount', render: (_, row) => executionKlineValue(row, 'amount') },
    { title: '快照状态', width: 110, render: (_, row) => row.execution_bar
      ? <Tag color="success">本次执行</Tag>
      : klineAssociationMode === 'legacy-estimated'
        ? <Tag color="warning">估算关联</Tag>
        : <Tag color="warning">当前投影</Tag> },
    { title: '来源', dataIndex: 'source_provider', render: (_, row) => executionKlineValue(row, 'source_provider') },
    { title: '原始行情', width: 100, render: (_, row) => row.execution_raw_bar
      ? <Button size="small" onClick={() => setDetail({ ...row, raw_bar: row.execution_raw_bar })}>查看</Button>
      : <Typography.Text type="secondary">无快照</Typography.Text> },
  ];

  const activeColumns = view === 'stocks' ? stockColumns
    : view === 'executions' ? executionColumns
      : view === 'research' ? researchColumns
        : newsColumns;

  function renderMobileCards(rows: RowData[], kind: 'stocks' | 'executions' | 'research' | 'news' | 'klines') {
    const display = (value: unknown) => value === null || value === undefined || value === '' ? '-' : String(value);
    return (
      <div className={styles.mobileCards}>
        {rows.map((row, index) => {
          const key = String(row.id ?? `${kind}-${index}`);
          if (kind === 'stocks') {
            const signal = row.signal ? <Tag color="gold">{String(row.signal)}</Tag> : <Tag>未命中</Tag>;
            return <MobileRecordCard key={key}
              title={display(row.stock_name)}
              subtitle={`${display(row.stock_code)} · ${display(row.task_id)}`}
              summary={<>{signal}<Tag color="cyan">{formatStockPrice(row.price)}</Tag></>}
              fields={[
                { label: '市场 / 周期', value: `${display(row.market_type)} · ${display(row.interval_code)}` },
                { label: '任务', value: display(row.task_id) },
                { label: '分类快照', value: Array.isArray(row.pool_categories) ? row.pool_categories.join('、') : '-' },
                { label: '最新价', value: formatStockPrice(row.price) },
                { label: '信号状态', value: row.source_status === 'ANALYSIS_FAILED' ? <Tag color="error">分析失败</Tag> : row.source_status === 'ANALYSIS_PARTIAL' ? <Tag color="warning">指标不全</Tag> : signal },
                { label: '数据源', value: display(row.source_provider) },
                { label: '创建时间', value: renderDateTime(row.created_at), fullWidth: true },
              ]}
              actions={<><Button size="small" onClick={() => setDetail(row)}>指标明细</Button><Button size="small" type="primary" onClick={() => { void showKlines(row); }}>查看 K 线</Button></>}
            />;
          }
          if (kind === 'executions') {
            return <MobileRecordCard key={key}
              title={display(row.task_id)}
              subtitle={<><span className={styles.timeValue}>{formatDate(row.started_at)}</span> · {display(row.trigger_type)}</>}
              summary={<><Tag color={statusColor(row.status)}>{display(row.status)}</Tag><Tag>{display(row.market_type)} · {display(row.interval_code)}</Tag></>}
              fields={[
                { label: '任务类型', value: display(row.task_type) },
                { label: '市场 / 周期', value: `${display(row.market_type)} · ${display(row.interval_code)}` },
                { label: '触发方式', value: display(row.trigger_type) },
                { label: '股票处理', value: `${row.success_count ?? 0} 成功 / ${row.failure_count ?? 0} 失败 / ${row.requested_count ?? 0} 请求` },
                { label: '结果 / 邮件', value: `${row.result_count ?? 0} 条 · ${row.email_sent ? '已发送' : '未发送'}` },
                { label: '开始时间', value: renderDateTime(row.started_at), fullWidth: true },
                { label: '耗时', value: row.duration_ms == null ? '-' : `${row.duration_ms} ms` },
                { label: '错误摘要', value: row.error_summary ? <Typography.Text type="danger">{String(row.error_summary)}</Typography.Text> : '-' },
              ]}
              actions={<Button size="small" onClick={() => setDetail(row)}>查看执行详情</Button>}
            />;
          }
          if (kind === 'research') {
            const payload = recordPayload(row);
            const institution = String(payload.securities || payload.companyName || '-');
            return <MobileRecordCard key={key}
              title={display(row.title)}
              subtitle={institution}
              summary={<><Tag color="cyan">{externalCategoryLabels[String(row.category)] || display(row.category)}</Tag><Typography.Text type="secondary" className={styles.timeValue}>{formatDate(row.published_at)}</Typography.Text></>}
              fields={[
                { label: '机构', value: institution },
                { label: '研报分类', value: externalCategoryLabels[String(row.category)] || display(row.category) },
                { label: '研报类型 / 行业', value: [payload.reportType, payload.industry].filter(Boolean).map(String).join(' · ') || '-' },
                { label: '覆盖标的', value: [payload.stockName || payload.companyName, payload.stockCode || payload.companycode].filter(Boolean).map(String).join(' · ') || '-' },
                { label: '发布时间', value: renderDateTime(row.published_at), fullWidth: true },
                { label: '首次入库', value: renderDateTime(row.created_at), fullWidth: true },
              ]}
              actions={<Button size="small" onClick={() => setDetail(row)}>查看研报详情</Button>}
            />;
          }
          if (kind === 'news') {
            const payload = recordPayload(row);
            const originalTitle = display(row.title);
            const translatedTitle = String(payload.translatedTitle || '').trim();
            const url = typeof payload.url === 'string' ? payload.url : '';
            const searchUrl = buildGoogleNewsSearchUrl(row.title);
            return <MobileRecordCard key={key}
              title={translatedTitle || originalTitle}
              subtitle={translatedTitle && translatedTitle !== originalTitle ? originalTitle : undefined}
              summary={<><Tag color="blue">{externalCategoryLabels[String(row.category)] || display(row.category)}</Tag><Typography.Text type="secondary" className={styles.timeValue}>{formatDate(row.published_at)}</Typography.Text></>}
              fields={[
                { label: '地区', value: externalCategoryLabels[String(row.category)] || display(row.category) },
                { label: '新闻标题', value: originalTitle },
                { label: '发布时间', value: renderDateTime(row.published_at), fullWidth: true },
                { label: '首次入库', value: renderDateTime(row.created_at), fullWidth: true },
                { label: '原文链接', value: url ? <a href={url} target="_blank" rel="noreferrer">打开 Reuters 原文</a> : '-' },
                { label: 'Google 搜索', value: searchUrl ? <a href={searchUrl} target="_blank" rel="noreferrer">标题 + www.straitstimes.com</a> : '-' },
              ]}
              actions={<><Button size="small" onClick={() => setDetail(row)}>查看新闻详情</Button>{url && <Button size="small" href={url} target="_blank" rel="noreferrer">打开原文</Button>}{searchUrl && <Button size="small" href={searchUrl} target="_blank" rel="noreferrer">Google 搜索</Button>}</>}
            />;
          }
          const time = executionKlineValue(row, 'bar_time');
          const hasExecutionSnapshot = Boolean(row.execution_bar);
          const snapshotLabel = hasExecutionSnapshot ? '本次执行' : klineAssociationMode === 'legacy-estimated' ? '估算关联' : '当前投影';
          return <MobileRecordCard key={key}
            title={renderDateTime(time)}
            subtitle={`${display(selectedStock?.stock_name)} · ${display(selectedStock?.stock_code)}`}
            summary={<><Tag color="cyan">收 {display(executionKlineValue(row, 'close_price'))}</Tag><Tag color={hasExecutionSnapshot ? 'success' : 'warning'}>{snapshotLabel}</Tag></>}
            fields={[
              { label: '开 / 高', value: `${display(executionKlineValue(row, 'open_price'))} / ${display(executionKlineValue(row, 'high_price'))}` },
              { label: '低 / 收', value: `${display(executionKlineValue(row, 'low_price'))} / ${display(executionKlineValue(row, 'close_price'))}` },
              { label: '成交量', value: display(executionKlineValue(row, 'volume')) },
              { label: '成交额', value: display(executionKlineValue(row, 'amount')) },
              { label: '快照状态', value: snapshotLabel },
              { label: '行情来源', value: display(executionKlineValue(row, 'source_provider')) },
            ]}
            actions={row.execution_raw_bar ? <Button size="small" onClick={() => setDetail({ ...row, raw_bar: row.execution_raw_bar })}>查看原始行情</Button> : <Typography.Text type="secondary">无原始行情快照</Typography.Text>}
          />;
        })}
      </div>
    );
  }

  return (
    <main className={styles.page}>
      <header className={styles.hero}>
        <div>
          <Typography.Text className={styles.kicker}><DatabaseOutlined /> STOCK WATCH / DATA</Typography.Text>
          <Typography.Title level={2} className={styles.title}>数据中心</Typography.Title>
          <Typography.Paragraph className={styles.subtitle}>统一检索跨市场行情、指标结果、任务执行、研报与新闻。</Typography.Paragraph>
        </div>
        <Space wrap>
          <Button icon={<ReloadOutlined />} onClick={() => { if (view === 'overview') void loadOverview(); else setFiltersByView((current) => ({ ...current, [view]: { ...filters } })); }}>刷新</Button>
          {view !== 'overview' && <Button type="primary" icon={<DownloadOutlined />} loading={exporting} onClick={() => void exportCurrentView()}>导出 CSV</Button>}
        </Space>
      </header>

      <Alert className={styles.retentionNotice} showIcon type="info" message="保留策略：K 线、分析与外部业务数据 2 年；执行记录 180 天。数据库写入失败会记录日志但不重试，不影响行情任务和邮件。" />

      <Card className={styles.panel} bordered={false}>
        <Tabs
          activeKey={view}
          onChange={(key) => { setView(key as DataView); setPage(1); }}
          items={[
            { key: 'overview', label: '总览' },
            { key: 'stocks', label: '股票数据' },
            { key: 'executions', label: '执行记录' },
            { key: 'research', label: '研报' },
            { key: 'news', label: '新闻' },
          ]}
        />

        {view === 'overview' ? (
          <>
            {!overview && !loading ? <Empty description="暂无数据" /> : <>
              <div className={styles.metricsGrid}>
                <Card className={styles.metricCard}><Statistic title="任务执行" value={overview?.totals.executions ?? 0} /></Card>
                <Card className={styles.metricCard}><Statistic title="逐股分析结果" value={overview?.totals.stockResults ?? 0} /></Card>
                <Card className={styles.metricCard}><Statistic title="去重 K 线" value={overview?.totals.klines ?? 0} /></Card>
                <button type="button" className={styles.metricLink} onClick={() => { setView('research'); setPage(1); }} aria-label="查看全部研报">
                  <Card className={styles.metricCard}><Statistic title="研报" value={overview?.totals.researchRecords ?? 0} /><span className={styles.metricHint}>查看研报 →</span></Card>
                </button>
                <button type="button" className={styles.metricLink} onClick={() => { setView('news'); setPage(1); }} aria-label="查看全部新闻">
                  <Card className={styles.metricCard}><Statistic title="新闻" value={overview?.totals.newsRecords ?? 0} /><span className={styles.metricHint}>查看新闻 →</span></Card>
                </button>
              </div>
              <div className={styles.sectionHeading}><div><Typography.Title level={4}>最近执行</Typography.Title><Typography.Text type="secondary">近 7 天状态汇总与最新任务活动</Typography.Text></div></div>
              <Space wrap className={styles.statusStrip}>
                {Object.entries(overview?.lastSevenDays ?? {}).map(([status, count]) => <Tag key={status} color={statusColor(status)}>{status} · {count}</Tag>)}
              </Space>
              <div className={styles.desktopTable}>
                <Table<RowData>
                  rowKey="id"
                  loading={loading}
                  pagination={false}
                  scroll={{ x: 950 }}
                  dataSource={overview?.recentRuns ?? []}
                  columns={executionColumns.filter((column) => !('key' in column && column.key === 'detail')).slice(0, 8)}
                />
              </div>
              {renderMobileCards(overview?.recentRuns ?? [], 'executions')}
            </>}
          </>
        ) : (
          <>
            <div className={styles.filters}>
              {!isExternalView && <Select allowClear placeholder="市场" value={marketOptions.find((option) => option.value === draft.market)?.label} onChange={(label) => updateDraft('market', marketOptions.find((option) => option.label === label)?.value)} className={styles.filterControl}>{selectOptionChildren(marketOptions.map(({ label }) => ({ value: label, label })))}</Select>}
              {view === 'stocks' && <Select allowClear placeholder="任务类型" value={stockTaskTypeChoices.find((option) => option.value === draft.taskType)?.label} onChange={(label) => updateDraft('taskType', stockTaskTypeChoices.find((option) => option.label === label)?.value)} className={styles.filterControl}>{selectOptionChildren(stockTaskTypeChoices.map(({ label }) => ({ value: label, label })))}</Select>}
              {view === 'stocks' && <Select allowClear placeholder="周期" value={stockIntervalChoices.find((option) => option.value === draft.interval)?.label} onChange={(label) => updateDraft('interval', stockIntervalChoices.find((option) => option.label === label)?.value)} className={styles.filterControl} disabled={!draft.taskType}>{selectOptionChildren(stockIntervalChoices.map(({ label }) => ({ value: label, label })))}</Select>}
              {view === 'stocks' && <Select allowClear showSearch optionFilterProp="children" placeholder="任务" value={stockTaskChoices.find((option) => option.value === draft.taskId)?.label} onChange={(label) => updateDraft('taskId', stockTaskChoices.find((option) => option.label === label)?.value)} className={styles.filterControlWide} disabled={!draft.interval}>{selectOptionChildren(stockTaskChoices.map(({ label }) => ({ value: label, label })))}</Select>}
              {view === 'executions' && <Select allowClear showSearch optionFilterProp="label" placeholder="任务" options={taskChoices} value={draft.taskId} onChange={(value) => updateDraft('taskId', value)} className={styles.filterControlWide} />}
              {view === 'executions' && <Select allowClear placeholder="任务类型" options={taskTypeOptions} value={draft.taskType} onChange={(value) => updateDraft('taskType', value)} className={styles.filterControl} />}
              {view === 'executions' && <Select allowClear placeholder="触发方式" options={triggerTypeOptions} value={draft.triggerType} onChange={(value) => updateDraft('triggerType', value)} className={styles.filterControl} />}
              {view !== 'stocks' && !isExternalView && <Select allowClear placeholder="周期" options={intervalOptions} value={draft.interval} onChange={(value) => updateDraft('interval', value)} className={styles.filterControl} />}
              {view === 'executions' && <Select allowClear placeholder="状态" options={['RUNNING', 'SUCCESS', 'PARTIAL', 'FAILED'].map((value) => ({ value, label: value }))} value={draft.status} onChange={(value) => updateDraft('status', value)} className={styles.filterControl} />}
              {isExternalView && <Select allowClear placeholder={view === 'research' ? '研报分类' : '新闻地区'} options={view === 'research' ? reportCategoryOptions : newsCategoryOptions} value={draft.category} onChange={(value) => updateDraft('category', value)} className={styles.filterControl} />}
              {view === 'stocks' && <Input allowClear placeholder="股票代码 / 名称" value={draft.stock} onChange={(event) => updateDraft('stock', event.target.value)} className={styles.filterControlWide} />}
              {view === 'executions' && <Input allowClear placeholder="分类来源" value={draft.category} onChange={(event) => updateDraft('category', event.target.value)} className={styles.filterControlWide} />}
              {view === 'stocks' && <Input allowClear placeholder="股票分类" value={draft.category} onChange={(event) => updateDraft('category', event.target.value)} className={styles.filterControlWide} />}
              {isExternalView && <Input allowClear placeholder="标题关键词" value={draft.stock} onChange={(event) => updateDraft('stock', event.target.value)} className={styles.filterControlWide} />}
              <DatePicker.RangePicker
                value={draft.startDate && draft.endDate ? [dayjs(draft.startDate), dayjs(draft.endDate)] as [Dayjs, Dayjs] : null}
                onChange={(dates) => { updateDraft('startDate', dates?.[0]?.format('YYYY-MM-DD')); updateDraft('endDate', dates?.[1]?.format('YYYY-MM-DD')); }}
                className={styles.dateControl}
              />
              <Button type="primary" icon={<FilterOutlined />} onClick={applyFilters}>筛选</Button>
            </div>
            <div className={styles.tableMeta}>
              <Typography.Text type="secondary">匹配 {tableData.pagination.total.toLocaleString()} 条</Typography.Text>
              <Typography.Text type="secondary">
                {view === 'stocks' ? '点击 K 线查看该次任务对应的已持久化行情'
                  : view === 'research' ? '仅显示 Baogao 国内研报与国外机构研报'
                  : view === 'news' ? '仅显示 Reuters 新闻，含翻译标题、原文链接与 Google 标题搜索'
                      : '点击执行记录可查看任务详情'}
              </Typography.Text>
            </div>
            <div className={styles.desktopTable}>
              <Table<RowData>
                rowKey="id"
                loading={loading}
                pagination={false}
                scroll={{ x: 1350 }}
                dataSource={tableData.rows}
                columns={activeColumns}
                locale={{ emptyText: <Empty description="没有符合条件的记录" /> }}
              />
            </div>
            {tableData.rows.length ? renderMobileCards(tableData.rows, view as 'stocks' | 'executions' | 'research' | 'news') : <div className={styles.mobileCards}><Empty description="没有符合条件的记录" /></div>}
            <div className={styles.pagination}><Pagination current={page} pageSize={25} total={tableData.pagination.total} showSizeChanger={false} onChange={setPage} /></div>
          </>
        )}
      </Card>

      <Modal title="执行 / 数据记录详情" open={Boolean(detail)} onCancel={() => setDetail(null)} footer={null} width={760}>
        {detail && <pre className={styles.json}>{jsonText(detail)}</pre>}
      </Modal>
      <Drawer title={selectedStock ? `${selectedStock.stock_name} · ${selectedStock.stock_code} K 线` : 'K 线'} width="min(1160px, 98vw)" open={Boolean(selectedStock)} onClose={() => { klineRequestGuard.current.invalidate(); setSelectedStock(null); setKlines([]); setKlineHistoryRows([]); setKlineHistoryWarning(false); setKlinePagination({ page: 1, total: 0 }); setKlinesLoading(false); }}>
        {!klinesLoading && klineAssociationMode === 'legacy-estimated' && <Alert showIcon type="warning" message="历史 K 线关联为估算" description="该次执行没有精确的 K 线关联记录。以下数据按股票、市场、周期及执行时间窗匹配，仅供历史兼容参考，不代表可证明的逐次执行关联。" />}
        {!klinesLoading && klineAssociationMode === 'exact' && <Alert showIcon type="info" message={klines.some((row) => row.execution_bar)
          ? klines.every((row) => row.execution_bar) ? '图表使用本次执行的行情快照' : '部分 K 线使用本次快照，其余回退当前标准行情'
          : '该执行没有行情快照，图表展示当前标准行情'} description="蜡烛、均线与成交量按时间顺序绘制；展开下方明细可核对逐根数值和行情来源。" />}
        {klinesLoading && !klines.length
          ? <div className={styles.klineLoading}><Typography.Text type="secondary">正在加载 K 线…</Typography.Text></div>
          : klines.length
            ? <KlineChart rows={klines} historyRows={klineHistoryRows} historyWarning={klineHistoryWarning} interval={String(selectedStock?.interval_code ?? 'DAY')} />
            : <div className={styles.klineLoading}><Empty description="暂无 K 线" /></div>}
        <details className={styles.klineDetails}>
          <summary>逐根数据明细 <span>{klinesLoading ? '正在加载…' : klines.length ? `${klines.length} 根 · ${klinePagination.total.toLocaleString()} 根` : '尚无数据'}</span></summary>
          <div className={styles.desktopTable}>
            <Table<RowData> rowKey="id" loading={klinesLoading} dataSource={klines} columns={klineColumns} pagination={false} scroll={{ x: 700, y: 'calc(100vh - 280px)' }} />
          </div>
          {klines.length ? renderMobileCards(klines, 'klines') : null}
        </details>
        {klinePagination.total > KLINE_PAGE_SIZE && <div className={styles.pagination}><Pagination disabled={klinesLoading} current={klinePagination.page} pageSize={KLINE_PAGE_SIZE} total={klinePagination.total} showSizeChanger={false} onChange={(nextPage) => { if (selectedStock) void showKlines(selectedStock, nextPage, false); }} /></div>}
      </Drawer>
    </main>
  );
}
