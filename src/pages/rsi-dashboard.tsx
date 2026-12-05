import React, { useEffect, useMemo, useState } from 'react';
import dayjs, { Dayjs } from 'dayjs';
import {
  Alert, Button, Card, DatePicker, Drawer, Empty, Input, Modal, Pagination, Row, Col,
  Select, Space, Statistic, Table, Tabs, Tag, Typography, message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  DatabaseOutlined, DownloadOutlined, FilterOutlined, ReloadOutlined,
} from '@ant-design/icons';
import { apiCatalog } from '@/config/apiCatalog';
import { withAppBasePath } from '@/services/appPath';
import styles from './rsi-dashboard.module.css';

type DataView = 'overview' | 'stocks' | 'executions' | 'external';
type RowData = Record<string, unknown> & { id?: number; created_at?: string; started_at?: string };
type Filters = {
  market?: string;
  taskId?: string;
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
type PageResult = { rows: RowData[]; pagination: { page: number; limit: number; total: number; totalPages: number } };
type OverviewResult = {
  totals: { executions: number; stockResults: number; klines: number; externalRecords: number };
  lastSevenDays: Record<string, number>;
  recentRuns: RowData[];
};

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
const triggerTypeOptions = [
  { value: 'scheduled', label: '定时' }, { value: 'manual', label: '手动' }, { value: 'api', label: '接口' },
];

function formatDate(value: unknown): string {
  if (!value) return '-';
  const parsed = dayjs(String(value));
  return parsed.isValid() ? parsed.format('YYYY-MM-DD HH:mm:ss') : String(value);
}

function jsonText(value: unknown): string {
  if (value === null || value === undefined) return '-';
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
}

function statusColor(value: unknown): string {
  if (value === 'SUCCESS') return 'success';
  if (value === 'PARTIAL') return 'warning';
  if (value === 'FAILED') return 'error';
  return 'processing';
}

function buildQuery(view: string, filters: Filters, page = 1, limit = 25, format?: string): URLSearchParams {
  const params = new URLSearchParams({ view, page: String(page), limit: String(limit) });
  const allowed = view === 'executions'
    ? ['market', 'taskId', 'taskType', 'triggerType', 'interval', 'status', 'category', 'startDate', 'endDate']
    : view === 'stocks' || view === 'klines'
      ? ['market', 'taskId', 'taskType', 'interval', 'stock', 'category', 'startDate', 'endDate']
      : ['provider', 'category', 'stock', 'startDate', 'endDate'];
  allowed.forEach((key) => {
    const value = filters[key as keyof Filters];
    if (value) params.set(key, value);
  });
  if (format) params.set('format', format);
  return params;
}

export default function RSIDashboard() {
  const [view, setView] = useState<DataView>('overview');
  const [page, setPage] = useState(1);
  const [draft, setDraft] = useState<Filters>({});
  const [filters, setFilters] = useState<Filters>({});
  const [overview, setOverview] = useState<OverviewResult | null>(null);
  const [tableData, setTableData] = useState<PageResult>({ rows: [], pagination: { page: 1, limit: 25, total: 0, totalPages: 0 } });
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<RowData | null>(null);
  const [selectedStock, setSelectedStock] = useState<RowData | null>(null);
  const [klines, setKlines] = useState<PageResult['rows']>([]);
  const [klinesLoading, setKlinesLoading] = useState(false);
  const [exporting, setExporting] = useState(false);

  const taskChoices = useMemo(() => taskOptions.map(({ value, label }) => ({ value, label })), []);

  async function loadOverview() {
    const response = await fetch(withAppBasePath('/api/data-center?view=overview'), { cache: 'no-store' });
    const payload = await response.json();
    if (!response.ok || !payload.success) throw new Error(payload.error || '读取数据概览失败');
    setOverview(payload.data as OverviewResult);
  }

  useEffect(() => {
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
  }, [view, page, filters]);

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

  async function showKlines(record: RowData) {
    setSelectedStock(record);
    setKlinesLoading(true);
    try {
      const query = buildQuery('klines', {
        market: String(record.market_type ?? ''),
        interval: String(record.interval_code ?? ''),
        stock: String(record.stock_code ?? ''),
      }, 1, 100);
      const response = await fetch(withAppBasePath(`/api/data-center?${query}`), { cache: 'no-store' });
      const payload = await response.json();
      if (!response.ok || !payload.success) throw new Error(payload.error || '读取 K 线失败');
      setKlines(payload.rows);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '读取 K 线失败');
    } finally {
      setKlinesLoading(false);
    }
  }

  function updateDraft(key: keyof Filters, value?: string) {
    setDraft((current) => ({ ...current, [key]: value || undefined }));
  }

  function applyFilters() {
    setFilters({ ...draft });
    setPage(1);
  }

  const stockColumns: ColumnsType<RowData> = [
    { title: '任务', dataIndex: 'task_id', width: 190, ellipsis: true },
    { title: '市场 / 周期', width: 120, render: (_, row) => `${row.market_type} · ${row.interval_code}` },
    { title: '股票', width: 180, render: (_, row) => <><strong>{String(row.stock_name || '-')}</strong><br /><Typography.Text type="secondary">{String(row.stock_code || '')}</Typography.Text></> },
    { title: '分类快照', dataIndex: 'pool_categories', width: 220, render: (value) => <Typography.Text ellipsis={{ tooltip: jsonText(value) }}>{Array.isArray(value) ? value.join(', ') : '-'}</Typography.Text> },
    { title: '最新价', dataIndex: 'price', width: 100 },
    { title: '信号', dataIndex: 'signal', width: 160, render: (value, row) => row.source_status === 'ANALYSIS_FAILED'
      ? <Tag color="error">分析失败</Tag>
      : <Space>{value ? <Tag color="gold">{String(value)}</Tag> : <Typography.Text type="secondary">未命中</Typography.Text>}{row.source_status === 'ANALYSIS_PARTIAL' && <Tag color="warning">指标不全</Tag>}</Space> },
    { title: '数据源', dataIndex: 'source_provider', width: 130, render: (value) => <Tag>{String(value || '-')}</Tag> },
    { title: '创建时间', dataIndex: 'created_at', width: 170, render: formatDate },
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
    { title: '开始时间', dataIndex: 'started_at', width: 170, render: formatDate },
    { title: '耗时', dataIndex: 'duration_ms', width: 100, render: (value) => value == null ? '-' : `${value} ms` },
    { title: '错误摘要', dataIndex: 'error_summary', width: 240, ellipsis: true, render: (value) => value ? <Typography.Text type="danger">{String(value)}</Typography.Text> : '-' },
    { title: '详情', key: 'detail', fixed: 'right', width: 90, render: (_, row) => <Button size="small" onClick={() => setDetail(row)}>查看</Button> },
  ];

  const externalColumns: ColumnsType<RowData> = [
    { title: '来源', dataIndex: 'provider', width: 120, render: (value) => <Tag color={value === 'REUTERS' ? 'blue' : 'cyan'}>{String(value)}</Tag> },
    { title: '数据类型', dataIndex: 'data_type', width: 160 },
    { title: '分类', dataIndex: 'category', width: 130 },
    { title: '标题', dataIndex: 'title', ellipsis: true },
    { title: '发布时间', dataIndex: 'published_at', width: 170, render: formatDate },
    { title: '首次入库', dataIndex: 'created_at', width: 170, render: formatDate },
    { title: '详情', key: 'detail', fixed: 'right', width: 90, render: (_, row) => <Button size="small" onClick={() => setDetail(row)}>查看</Button> },
  ];

  const klineColumns: ColumnsType<RowData> = [
    { title: 'K 线时间', dataIndex: 'bar_time', width: 180, render: formatDate },
    { title: '开', dataIndex: 'open_price' }, { title: '高', dataIndex: 'high_price' },
    { title: '低', dataIndex: 'low_price' }, { title: '收', dataIndex: 'close_price' },
    { title: '成交量', dataIndex: 'volume' }, { title: '成交额', dataIndex: 'amount' },
    { title: '来源', dataIndex: 'source_provider' },
  ];

  const activeColumns = view === 'stocks' ? stockColumns : view === 'executions' ? executionColumns : externalColumns;

  return (
    <main className={styles.page}>
      <header className={styles.hero}>
        <div>
          <Typography.Text className={styles.kicker}><DatabaseOutlined /> STOCK WATCH / DATA</Typography.Text>
          <Typography.Title level={2} className={styles.title}>数据中心</Typography.Title>
          <Typography.Paragraph className={styles.subtitle}>跨市场行情、指标结果、任务执行与外部研报的统一历史视图。</Typography.Paragraph>
        </div>
        <Space wrap>
          <Button icon={<ReloadOutlined />} onClick={() => { if (view === 'overview') void loadOverview(); else setFilters({ ...filters }); }}>刷新</Button>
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
            { key: 'external', label: '研报与新闻' },
          ]}
        />

        {view === 'overview' ? (
          <>
            {!overview && !loading ? <Empty description="暂无数据" /> : <>
              <Row gutter={[14, 14]} className={styles.metrics}>
                <Col xs={12} lg={6}><Card className={styles.metricCard}><Statistic title="任务执行" value={overview?.totals.executions ?? 0} /></Card></Col>
                <Col xs={12} lg={6}><Card className={styles.metricCard}><Statistic title="逐股分析结果" value={overview?.totals.stockResults ?? 0} /></Card></Col>
                <Col xs={12} lg={6}><Card className={styles.metricCard}><Statistic title="去重 K 线" value={overview?.totals.klines ?? 0} /></Card></Col>
                <Col xs={12} lg={6}><Card className={styles.metricCard}><Statistic title="研报 / 新闻" value={overview?.totals.externalRecords ?? 0} /></Card></Col>
              </Row>
              <div className={styles.sectionHeading}><div><Typography.Title level={4}>最近执行</Typography.Title><Typography.Text type="secondary">近 7 天状态汇总与最新任务活动</Typography.Text></div></div>
              <Space wrap className={styles.statusStrip}>
                {Object.entries(overview?.lastSevenDays ?? {}).map(([status, count]) => <Tag key={status} color={statusColor(status)}>{status} · {count}</Tag>)}
              </Space>
              <Table<RowData>
                rowKey="id"
                loading={loading}
                pagination={false}
                scroll={{ x: 950 }}
                dataSource={overview?.recentRuns ?? []}
                columns={executionColumns.filter((column) => !('key' in column && column.key === 'detail')).slice(0, 8)}
              />
            </>}
          </>
        ) : (
          <>
            <div className={styles.filters}>
              {view !== 'external' && <Select allowClear placeholder="市场" options={marketOptions} value={draft.market} onChange={(value) => updateDraft('market', value)} className={styles.filterControl} />}
              {view !== 'external' && <Select allowClear showSearch optionFilterProp="label" placeholder="任务" options={taskChoices} value={draft.taskId} onChange={(value) => updateDraft('taskId', value)} className={styles.filterControlWide} />}
              {(view === 'executions' || view === 'stocks') && <Select allowClear placeholder="任务类型" options={taskTypeOptions} value={draft.taskType} onChange={(value) => updateDraft('taskType', value)} className={styles.filterControl} />}
              {view === 'executions' && <Select allowClear placeholder="触发方式" options={triggerTypeOptions} value={draft.triggerType} onChange={(value) => updateDraft('triggerType', value)} className={styles.filterControl} />}
              {view !== 'external' && <Select allowClear placeholder="周期" options={intervalOptions} value={draft.interval} onChange={(value) => updateDraft('interval', value)} className={styles.filterControl} />}
              {view === 'executions' && <Select allowClear placeholder="状态" options={['RUNNING', 'SUCCESS', 'PARTIAL', 'FAILED'].map((value) => ({ value, label: value }))} value={draft.status} onChange={(value) => updateDraft('status', value)} className={styles.filterControl} />}
              {view === 'external' && <Select allowClear placeholder="来源" options={[{ value: 'REUTERS', label: 'Reuters' }, { value: 'BAOGAO', label: '每日研报' }]} value={draft.provider} onChange={(value) => updateDraft('provider', value)} className={styles.filterControl} />}
              {view === 'external' ? <Select allowClear placeholder="新闻 / 研报分类" options={[{ value: 'US', label: 'Reuters · US' }, { value: 'CHINA', label: 'Reuters · China' }, { value: 'IRAN', label: 'Reuters · Iran' }, { value: 'DOMESTIC', label: '国内研报' }, { value: 'FOREIGN', label: '国外机构' }]} value={draft.category} onChange={(value) => updateDraft('category', value)} className={styles.filterControl} /> : <Input allowClear placeholder={view === 'stocks' ? '股票代码 / 名称' : '分类来源'} value={view === 'stocks' ? draft.stock : draft.category} onChange={(event) => updateDraft(view === 'stocks' ? 'stock' : 'category', event.target.value)} className={styles.filterControlWide} />}
              {view === 'stocks' && <Input allowClear placeholder="股票分类" value={draft.category} onChange={(event) => updateDraft('category', event.target.value)} className={styles.filterControlWide} />}
              {view === 'external' && <Input allowClear placeholder="标题关键词" value={draft.stock} onChange={(event) => updateDraft('stock', event.target.value)} className={styles.filterControlWide} />}
              <DatePicker.RangePicker
                value={draft.startDate && draft.endDate ? [dayjs(draft.startDate), dayjs(draft.endDate)] as [Dayjs, Dayjs] : null}
                onChange={(dates) => { updateDraft('startDate', dates?.[0]?.format('YYYY-MM-DD')); updateDraft('endDate', dates?.[1]?.format('YYYY-MM-DD')); }}
                className={styles.dateControl}
              />
              <Button type="primary" icon={<FilterOutlined />} onClick={applyFilters}>筛选</Button>
            </div>
            <div className={styles.tableMeta}>
              <Typography.Text type="secondary">匹配 {tableData.pagination.total.toLocaleString()} 条</Typography.Text>
              <Typography.Text type="secondary">点击股票数据中的 K 线查看已持久化行情</Typography.Text>
            </div>
            <Table<RowData>
              rowKey="id"
              loading={loading}
              pagination={false}
              scroll={{ x: 1350 }}
              dataSource={tableData.rows}
              columns={activeColumns}
              locale={{ emptyText: <Empty description="没有符合条件的记录" /> }}
            />
            <div className={styles.pagination}><Pagination current={page} pageSize={25} total={tableData.pagination.total} showSizeChanger={false} onChange={setPage} /></div>
          </>
        )}
      </Card>

      <Modal title="执行 / 数据记录详情" open={Boolean(detail)} onCancel={() => setDetail(null)} footer={null} width={760}>
        {detail && <pre className={styles.json}>{jsonText(detail)}</pre>}
      </Modal>
      <Drawer title={selectedStock ? `${selectedStock.stock_name} · ${selectedStock.stock_code} K 线` : 'K 线'} width="min(960px, 96vw)" open={Boolean(selectedStock)} onClose={() => setSelectedStock(null)}>
        <Table<RowData> rowKey="id" loading={klinesLoading} dataSource={klines} columns={klineColumns} pagination={false} scroll={{ x: 700, y: 'calc(100vh - 180px)' }} />
      </Drawer>
    </main>
  );
}
