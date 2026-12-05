import type { NextApiRequest, NextApiResponse } from 'next';
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import * as path from 'path';
import { startFutuMappingJob, type FutuMappingStatus } from '@/services/futuMappingService';
import { invalidateFutuStockPoolIndex } from '@/services/futuStockPoolLocator';
import { loadFallbackBoardStocks } from '@/services/eastmoneyBoardFallback';
import { addTencentBoardQuotes } from '@/services/tencentBoardQuotes';
import { findMarketBoard, type BoardMarket } from '@/config/eastmoneyMarketBoards';

const API_URL = 'https://push2.eastmoney.com/api/qt/clist/get';
const PAGE_SIZE = 100;
const REQUEST_TIMEOUT_MS = 15_000;
const CPO_BOARD_CODE = 'BK1128';
const BOARD_ALIASES = new Map([['cpo', CPO_BOARD_CODE], ['cpo概念', CPO_BOARD_CODE]]);

interface IEastmoneyStockItem {
  f12: string;
  f13: number;
  f14: string;
  f2?: number | string;
  f3?: number | string;
}

interface IEastmoneyApiResponse {
  rc?: number;
  rt?: number;
  data?: {
    total?: number;
    diff?: IEastmoneyStockItem[] | Record<string, IEastmoneyStockItem>;
  } | null;
}

type EastmoneyFailureKind = 'transport' | 'http' | 'payload' | 'consistency';

class EastmoneyRequestError extends Error {
  constructor(
    message: string,
    readonly kind: EastmoneyFailureKind = 'payload',
    readonly upstreamStatus?: number,
  ) {
    super(message);
    this.name = 'EastmoneyRequestError';
  }
}
class BoardFileConflictError extends Error {}

function getSingleQueryParam(param: string | string[] | undefined): string {
  return (Array.isArray(param) ? param[0] || '' : param || '').trim();
}

function getErrorCode(error: unknown): string {
  const visited = new Set<object>();
  let current: unknown = error;
  while (current && typeof current === 'object' && !visited.has(current)) {
    visited.add(current);
    if ('code' in current && typeof current.code === 'string') return current.code;
    current = 'cause' in current ? current.cause : undefined;
  }
  return '';
}

function buildUrl(bkCode: string, page: number, host = API_URL, delayed = false): string {
  const params = new URLSearchParams({
    fid: 'f12',
    po: '0',
    pz: String(PAGE_SIZE),
    pn: String(page),
    np: '1',
    fltt: '2',
    invt: '2',
    ut: '8dec03ba335b81bf4ebdf7b29ec27d15',
    fs: `b:${delayed ? `DL${bkCode}` : bkCode}`,
    fields: 'f12,f13,f14,f2,f3',
  });

  return `${host}?${params.toString()}`;
}

function parseEastmoneyResponse(rawText: string): IEastmoneyApiResponse {
  // Some upstream deployments wrap the same payload in a JSONP callback.
  const json = rawText.trim().replace(/^[\w$.]+\s*\(\s*/, '').replace(/\s*\);?\s*$/, '');
  const parsed: unknown = JSON.parse(json);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Eastmoney returned an invalid response');
  }

  return parsed as IEastmoneyApiResponse;
}

async function fetchBoardPage(bkCode: string, page: number, market: BoardMarket, delayed = false): Promise<{ total: number; stocks: IEastmoneyStockItem[] }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let failureKind: EastmoneyFailureKind = 'payload';
  let upstreamStatus: number | undefined;

  try {
    const options: RequestInit = {
      headers: {
        accept: 'application/json, text/plain, */*',
        'accept-language': 'zh-CN,zh;q=0.9',
        referer: market === 'A' ? `https://quote.eastmoney.com/bk/90.${bkCode}.html` : `https://quote.eastmoney.com/center/${market === 'HK' ? 'ggsc' : 'mgsc'}.html`,
        'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36',
      },
      cache: 'no-store',
      signal: controller.signal,
    };
    let response: Response;
    try {
      response = await fetch(buildUrl(bkCode, page, API_URL, delayed), options);
    } catch (error) {
      failureKind = 'transport';
      throw error;
    }
    if (market !== 'A' && [502, 503, 504].includes(response.status)) {
      upstreamStatus = response.status;
      try {
        response = await fetch(buildUrl(bkCode, page, 'https://82.push2.eastmoney.com/api/qt/clist/get', delayed), options);
      } catch (error) {
        failureKind = 'transport';
        const code = getErrorCode(error);
        throw new EastmoneyRequestError(
          `主节点 HTTP ${upstreamStatus}；备用节点连接失败${code ? ` (${code})` : ''}`,
          failureKind,
          upstreamStatus,
        );
      }
    }

    if (!response.ok) {
      failureKind = 'http';
      upstreamStatus = response.status;
      throw new Error(`HTTP ${response.status}`);
    }

    const parsed = parseEastmoneyResponse(await response.text());
    if (parsed.rc !== 0) {
      throw new Error(`Eastmoney business error: rc=${parsed.rc}, rt=${parsed.rt ?? 'unknown'}`);
    }

    const total = parsed.data?.total;
    if (typeof total !== 'number' || !Number.isSafeInteger(total) || total <= 0) {
      throw new Error('No board stocks returned; the existing file has not been changed');
    }

    const diff = parsed.data?.diff;
    const rawStocks = Array.isArray(diff) ? diff : diff && typeof diff === 'object' ? Object.values(diff) : [];
    const stocks = delayed ? rawStocks.map((stock) => stock?.f13 === 128 ? { ...stock, f13: 116 } : stock) : rawStocks;
    if (stocks.length === 0 || stocks.length > PAGE_SIZE || stocks.some((stock) => (
      !stock || typeof stock.f12 !== 'string' ||
      !(market === 'A' ? /^\d{6}$/.test(stock.f12) && [0, 1].includes(stock.f13)
        : market === 'HK' ? /^\d{5}$/.test(stock.f12) && stock.f13 === 116
          : /^[A-Za-z0-9.-]+$/.test(stock.f12) && [105, 106, 107].includes(stock.f13)) ||
      typeof stock.f14 !== 'string' || !stock.f14.trim()
    ))) {
      throw new Error('Eastmoney returned incomplete or invalid stock data; the existing file has not been changed');
    }

    return { total, stocks };
  } catch (error) {
    if (error instanceof EastmoneyRequestError) {
      throw new EastmoneyRequestError(`${bkCode} page ${page}: ${error.message}`, error.kind, error.upstreamStatus);
    }
    const causeCode = getErrorCode(error);
    const message = error instanceof Error
      ? error.name === 'AbortError' ? `Request timed out after ${REQUEST_TIMEOUT_MS}ms`
        : error.message === 'fetch failed' ? `东方财富连接失败${causeCode ? ` (${causeCode})` : ''}，请检查服务器网络或上游限制；原股票池文件未修改`
          : error.message
      : String(error);
    throw new EastmoneyRequestError(`${bkCode} page ${page}: ${message}`, failureKind, upstreamStatus);
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchAllBoardStocks(bkCode: string, market: BoardMarket, delayed = false): Promise<IEastmoneyStockItem[]> {
  const firstPage = await fetchBoardPage(bkCode, 1, market, delayed);
  const stocks = [...firstPage.stocks];

  // A stable stock-code order and sequential pages avoid bursts and moving money-flow rankings.
  for (let page = 2; page <= Math.ceil(firstPage.total / PAGE_SIZE); page += 1) {
    const nextPage = await fetchBoardPage(bkCode, page, market, delayed);
    if (nextPage.total !== firstPage.total) {
      throw new EastmoneyRequestError('Board membership changed during pagination; please fetch again', 'consistency');
    }
    stocks.push(...nextPage.stocks);
  }

  const uniqueStocks = [...new Map(stocks.map((stock) => [`${stock.f13}.${stock.f12}`, stock])).values()];
  if (uniqueStocks.length !== firstPage.total) {
    throw new EastmoneyRequestError(`Incomplete board data: expected ${firstPage.total}, received ${uniqueStocks.length}; the existing file has not been changed`, 'consistency');
  }

  return uniqueStocks;
}

async function fetchBoardName(bkCode: string): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetch(`https://quote.eastmoney.com/bk/90.${bkCode}.html`, { signal: controller.signal, headers: { 'user-agent': 'Mozilla/5.0' } });
    if (!response.ok) return '';
    const html = await response.text();
    const match = html.match(/<title>\s*([^<()]+)\((BK\d{4})\)_行情中心_东方财富网\s*<\/title>/i);
    return match && match[2].toUpperCase() === bkCode ? match[1].trim() : '';
  } catch { return ''; }
  finally { clearTimeout(timeout); }
}

async function previousBoardName(fileName: string, bkCode: string): Promise<string> {
  try {
    const content = await fs.readFile(path.join(process.cwd(), 'src/pages/data/astock', `${fileName}.ts`), 'utf8');
    const code = content.match(/export\s+const\s+eastmoneyBoardCode\s*=\s*("(?:\\.|[^"\\])*")/);
    const name = content.match(/export\s+const\s+eastmoneyBoardName\s*=\s*("(?:\\.|[^"\\])*")/);
    return code && name && JSON.parse(code[1]) === bkCode && typeof JSON.parse(name[1]) === 'string' ? JSON.parse(name[1]) : '';
  } catch { return ''; }
}

function formatBoardStocksAsTs(stocks: IEastmoneyStockItem[], exportName: string, bkCode: string, boardName: string): string {
  const lines = stocks.map((stock) => {
    const name = stock.f14.replace(/[\r\n\u2028\u2029]/g, ' ').trim();
    return `${JSON.stringify(`${stock.f13}.${stock.f12}`)},// ${name}`;
  });
  return `export const eastmoneyBoardCode = ${JSON.stringify(bkCode)};\nexport const eastmoneyBoardName = ${JSON.stringify(boardName)};\nexport const ${exportName} = [\n${lines.join('\n')}\n]\n`;
}

async function saveBoardStocks(fileName: string, content: string): Promise<string> {
  const relativeFilePath = `src/pages/data/astock/${fileName}.ts`;
  const absoluteFilePath = path.join(process.cwd(), relativeFilePath);
  const temporaryFilePath = `${absoluteFilePath}.${randomUUID()}.tmp`;

  await fs.mkdir(path.dirname(absoluteFilePath), { recursive: true });
  try {
    await fs.writeFile(temporaryFilePath, content, { encoding: 'utf-8', flag: 'wx' });
    await fs.rename(temporaryFilePath, absoluteFilePath);
  } finally {
    await fs.unlink(temporaryFilePath).catch(() => undefined);
  }

  return relativeFilePath;
}

async function saveMarketBoardStocks(market: 'HK' | 'US', fileName: string, bkCode: string, content: string): Promise<string> {
  const relativeFilePath = `src/pages/data/stock-pools/${market}/${fileName}.ts`;
  const absoluteFilePath = path.join(process.cwd(), relativeFilePath);
  const lock = `${absoluteFilePath}.lock`;
  const temporaryFilePath = `${absoluteFilePath}.${randomUUID()}.tmp`;
  await fs.mkdir(path.dirname(absoluteFilePath), { recursive: true });
  try { await fs.mkdir(lock); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new BoardFileConflictError('该股票池正在保存，请稍后重试');
    throw error;
  }
  try {
    try {
      const stat = await fs.lstat(absoluteFilePath);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('目标不是普通文件');
      const previous = await fs.readFile(absoluteFilePath, 'utf8');
      const existing = previous.match(/export\s+const\s+boardCode\s*=\s*"(MK\d{4})"/);
      if (!existing || existing[1] !== bkCode) throw new BoardFileConflictError('目标文件已存在且不属于该板块，未覆盖；请选择其他文件名');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    await fs.writeFile(temporaryFilePath, content, { encoding: 'utf8', flag: 'wx' });
    await fs.rename(temporaryFilePath, absoluteFilePath);
  } finally {
    await fs.unlink(temporaryFilePath).catch(() => undefined);
    await fs.rmdir(lock);
  }
  return relativeFilePath;
}

// /stock/api/eastmoney/board-stocks?board=cpo
// /stock/api/easymony/board-stocks?bkCode=BK1128&fileName=cpo
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const board = getSingleQueryParam(req.query.board);
  const market = getSingleQueryParam(req.query.market) || 'A';
  if (market !== 'A' && market !== 'HK' && market !== 'US') return res.status(400).json({ error: 'Invalid market' });
  const explicitCode = getSingleQueryParam(req.query.bkCode).toUpperCase();
  const boardCode = BOARD_ALIASES.get(board.toLowerCase()) || board.toUpperCase();
  if (board && explicitCode && boardCode !== explicitCode) {
    return res.status(400).json({ error: 'board and bkCode refer to different boards' });
  }

  const bkCode = explicitCode || boardCode;
  const marketBoard = market === 'A' ? undefined : findMarketBoard(market, bkCode);
  if (market === 'A' ? !/^BK\d{4}$/.test(bkCode) : !marketBoard) {
    return res.status(400).json({ error: market === 'A' ? 'Specify board=cpo or a board code such as bkCode=BK1128' : '请选择当前市场支持的东方财富 MK 分类' });
  }

  const fileName = getSingleQueryParam(req.query.fileName) || marketBoard?.fileName || (bkCode === CPO_BOARD_CODE ? 'cpo' : bkCode.toLowerCase());
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(fileName)) {
    return res.status(400).json({ error: 'fileName must contain 1-80 letters, numbers, underscores, or hyphens, without .ts' });
  }

  const exportName = getSingleQueryParam(req.query.exportName) || (market === 'A' ? `a_${fileName.replace(/-/g, '_')}` : 'stocks');
  if (market !== 'A' && exportName !== 'stocks') return res.status(400).json({ error: '港美股股票池导出名必须为 stocks' });
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(exportName) || /^(?:await|break|case|catch|class|const|continue|debugger|default|delete|do|else|enum|export|extends|false|finally|for|function|if|import|in|instanceof|new|null|return|super|switch|this|throw|true|try|typeof|var|void|while|with|yield|implements|interface|let|package|private|protected|public|static|eval|arguments|eastmoneyBoardCode|eastmoneyBoardName)$/.test(exportName)) {
    return res.status(400).json({ error: 'exportName must be a valid TypeScript variable name' });
  }

  const preview = getSingleQueryParam(req.query.preview) === 'true';
  try {
    let delayed = false;
    let stocks: IEastmoneyStockItem[];
    try { stocks = await fetchAllBoardStocks(bkCode, market); }
    catch (error) {
      if (market !== 'HK' || !(error instanceof EastmoneyRequestError) || error.kind !== 'payload') throw error;
      stocks = await fetchAllBoardStocks(bkCode, market, true);
      delayed = true;
    }
    const boardName = marketBoard?.name || (preview ? '' : await fetchBoardName(bkCode) || await previousBoardName(fileName, bkCode));
    const sectorContent = `export const boardCode = ${JSON.stringify(bkCode)};\nexport const boardName = ${JSON.stringify(boardName)};\nexport const boardScope = "file";\nexport const stocks = [\n${stocks.map((stock) => `${JSON.stringify(`${stock.f13}.${stock.f12}`)}, // ${stock.f14.replace(/[\r\n\u2028\u2029]/g, ' ').trim()}`).join('\n')}\n];\n`;
    const filePath = preview ? null : market === 'A' ? await saveBoardStocks(fileName, formatBoardStocksAsTs(stocks, exportName, bkCode, boardName)) : await saveMarketBoardStocks(market, fileName, bkCode, sectorContent);
    let futuMapping: FutuMappingStatus | null = null;
    if (!preview) {
      invalidateFutuStockPoolIndex();
      try {
        futuMapping = startFutuMappingJob(fileName, stocks.map((stock) => `${stock.f13}.${stock.f12}`), market === 'A' ? 'astock' : market);
      } catch (error) {
        futuMapping = { fileName, status: 'failed', total: stocks.length, completed: 0, matched: 0, failed: 0, filePath: '', error: error instanceof Error ? error.message : String(error) };
        console.error(`[futu-mapping] ${fileName}: 启动失败`, futuMapping.error);
      }
    }

    return res.status(200).json({
      success: true,
      message: preview ? 'Board stocks fetched successfully' : 'Board stocks fetched and saved successfully',
      bkCode,
      market,
      quoteSource: delayed ? 'eastmoney-delayed' : 'eastmoney',
      boardName: boardName || null,
      fileName,
      exportName,
      count: stocks.length,
      filePath,
      futuMapping,
      codes: stocks.map((stock) => `${stock.f13}.${stock.f12}`),
      stocks: stocks.map((stock) => ({
        code: stock.f12,
        market: stock.f13,
        name: stock.f14,
        price: typeof stock.f2 === 'number' && Number.isFinite(stock.f2) ? stock.f2 : null,
        changePercent: typeof stock.f3 === 'number' && Number.isFinite(stock.f3) ? stock.f3 : null,
      })),
    });
  } catch (error) {
    if (market === 'A' && preview && error instanceof EastmoneyRequestError) {
      try {
        // F10 is a separate, explicitly degraded preview source; it never writes a board snapshot.
        const fallback = await loadFallbackBoardStocks(bkCode);
        const quotes = await addTencentBoardQuotes(fallback.stocks);
        return res.status(200).json({ success: true, bkCode, boardName: fallback.boardName, count: quotes.stocks.length, stocks: quotes.stocks, filePath: null, degraded: true, source: 'eastmoney-f10', quoteSource: quotes.quoteCount ? 'tencent' : null, quoteCount: quotes.quoteCount });
      } catch { /* Do not fabricate constituents when the fallback is unavailable. */ }
    }
    return res.status(error instanceof EastmoneyRequestError ? 502 : error instanceof BoardFileConflictError ? 409 : 500).json({
      success: false,
      error: error instanceof Error ? error.message : String(error),
      bkCode,
      fileName,
      exportName,
    });
  }
}
