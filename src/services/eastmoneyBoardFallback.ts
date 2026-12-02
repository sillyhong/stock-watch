/** Eastmoney data-center fallback. F10 associations are not live board constituents. */
type ReportRow = Record<string, unknown>;
type Report = { success?: boolean; result?: { count?: number; data?: ReportRow[] } | null };
export type FallbackBoard = { code: string; name: string; categories: string[]; industryLevels: number[] };
export type FallbackStock = { code: string; market: number; name: string; price: null; changePercent: null };
const URL = 'https://datacenter-web.eastmoney.com/api/data/v1/get';
const PAGE_SIZE = 10_000;

async function readReport(reportName: string, columns: string, filter: string | undefined, sortColumns: string, pageSize: number, maxRows: number): Promise<ReportRow[]> {
  const all: ReportRow[] = [];
  let total = 0;
  for (let page = 1; page === 1 || all.length < total; page++) {
    const params = new URLSearchParams({ reportName, columns, pageNumber: String(page), pageSize: String(pageSize), sortColumns, sortTypes: sortColumns.split(',').map(() => '1').join(','), source: 'WEB', client: 'WEB' });
    if (filter) params.set('filter', filter);
    const response = await fetch(`${URL}?${params}`, { signal: AbortSignal.timeout(20_000), cache: 'no-store', headers: { accept: 'application/json' } });
    if (!response.ok) throw new Error(`数据中心 HTTP ${response.status}`);
    const payload = await response.json() as Report;
    const count = payload.result?.count;
    const data = payload.result?.data;
    if (!payload.success || typeof count !== 'number' || !Number.isSafeInteger(count) || count <= 0 || count > maxRows || !Array.isArray(data) || !data.length || data.length > pageSize) throw new Error('数据中心返回无效或不完整的数据');
    if (page === 1) total = count;
    else if (count !== total) throw new Error('数据中心分页发生变化');
    all.push(...data);
    if (all.length > total) throw new Error('数据中心分页数量异常');
  }
  return all;
}

function boardInfo(row: ReportRow, codeKey: string, nameKey: string): { code: string; name: string } | null {
  const code = row[codeKey]; const name = row[nameKey];
  if (typeof code !== 'string' || !/^BK\d{4}$/.test(code) || typeof name !== 'string' || !name.trim()) return null;
  return { code, name: name.trim() };
}

export async function loadFallbackBoards(): Promise<{ boards: FallbackBoard[]; conceptDate: string | null }> {
  const columns = 'NEW_BOARD_CODE,BOARD_NAME,BOARD_TYPE,BOARD_LEVEL';
  const industry = await readReport('RPT_F10_CORETHEME_BOARDTYPE', columns, '(BOARD_TYPE="行业")', 'NEW_BOARD_CODE', PAGE_SIZE, 100_000);
  const region = await readReport('RPT_F10_CORETHEME_BOARDTYPE', columns, '(BOARD_TYPE="板块")', 'NEW_BOARD_CODE', PAGE_SIZE, 100_000);
  const concept = await readReport('RPT_CONCEPT_FUNDFLOW', 'BOARD_CODE,BOARD_NAME,TRADE_DATE', undefined, 'BOARD_CODE', 1000, 10_000);
  const result = new Map<string, FallbackBoard>();
  function add(info: { code: string; name: string }, category: string, level?: number) {
    const entry = result.get(info.code) ?? { ...info, categories: [], industryLevels: [] };
    if (!entry.categories.includes(category)) entry.categories.push(category);
    if (level && !entry.industryLevels.includes(level)) entry.industryLevels.push(level);
    result.set(info.code, entry);
  }
  for (const row of [...industry, ...region]) {
    const info = boardInfo(row, 'NEW_BOARD_CODE', 'BOARD_NAME'); if (!info) continue;
    const level = Number(row.BOARD_LEVEL);
    if (row.BOARD_TYPE === '行业') add(info, '行业', [1, 2, 3].includes(level) ? level : undefined);
    if (row.BOARD_TYPE === '板块') add(info, '地域');
  }
  for (const row of concept) { const info = boardInfo(row, 'BOARD_CODE', 'BOARD_NAME'); if (info) add(info, '概念'); }
  if (!result.size) throw new Error('数据中心未返回板块');
  const dates = concept.map(row => typeof row.TRADE_DATE === 'string' ? row.TRADE_DATE.slice(0, 10) : '').filter(date => /^\d{4}-\d{2}-\d{2}$/.test(date)).sort();
  return { boards: [...result.values()], conceptDate: dates.length ? dates[dates.length - 1] : null };
}

export async function loadFallbackBoardStocks(code: string): Promise<{ stocks: FallbackStock[]; boardName: string }> {
  if (!/^BK\d{4}$/.test(code)) throw new Error('无效板块代码');
  const rows = await readReport('RPT_F10_CORETHEME_BOARDTYPE', 'NEW_BOARD_CODE,BOARD_NAME,SECUCODE,SECURITY_CODE,SECURITY_NAME_ABBR', `(NEW_BOARD_CODE="${code}")`, 'SECUCODE', 500, 10_000);
  const stocks = new Map<string, FallbackStock>();
  let boardName = '';
  for (const row of rows) {
    const id = typeof row.SECUCODE === 'string' ? /^(\d{6})\.(SH|SZ|BJ)$/.exec(row.SECUCODE) : null;
    if (!id || row.SECURITY_CODE !== id[1] || row.NEW_BOARD_CODE !== code || typeof row.SECURITY_NAME_ABBR !== 'string' || !row.SECURITY_NAME_ABBR.trim()) throw new Error('数据中心股票数据不完整');
    if (typeof row.BOARD_NAME === 'string' && row.BOARD_NAME.trim()) boardName = row.BOARD_NAME.trim();
    const market = id[2] === 'SH' ? 1 : 0;
    const stock = { code: id[1], market, name: row.SECURITY_NAME_ABBR.trim(), price: null, changePercent: null };
    stocks.set(`${market}.${id[1]}`, stock);
  }
  if (stocks.size !== rows.length) throw new Error('数据中心股票数据有重复记录');
  return { stocks: [...stocks.values()], boardName };
}
