import type { FallbackStock } from './eastmoneyBoardFallback';

type Quote = { price: number | null; changePercent: number | null; quoteTime: string | null };
const BATCH_SIZE = 80;
const WORKERS = 2;

function symbol(stock: FallbackStock): string {
  return `${stock.market === 1 ? 'sh' : /^(?:4|8|92)/.test(stock.code) ? 'bj' : 'sz'}${stock.code}`;
}
function numberOrNull(value: string | undefined): number | null {
  if (!value || !/^-?\d+(?:\.\d+)?$/.test(value)) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/** Optional Tencent quotes. An unavailable batch leaves its stocks without prices. */
export async function addTencentBoardQuotes(stocks: FallbackStock[]): Promise<{ stocks: Array<Omit<FallbackStock, 'price' | 'changePercent'> & Quote>; quoteCount: number }> {
  const batches: string[][] = [];
  const symbols = [...new Set(stocks.map(symbol))];
  for (let i = 0; i < symbols.length; i += BATCH_SIZE) batches.push(symbols.slice(i, i + BATCH_SIZE));
  const quotes = new Map<string, Quote>();
  let next = 0;
  async function worker() {
    while (next < batches.length) {
      const batch = batches[next++];
      const requested = new Set(batch);
      try {
        const response = await fetch(`https://qt.gtimg.cn/q=${batch.join(',')}`, {
          signal: AbortSignal.timeout(6_000), cache: 'no-store', headers: { referer: 'https://gu.qq.com/', 'user-agent': 'Mozilla/5.0' },
        });
        if (!response.ok) continue;
        const body = new TextDecoder('gb18030').decode(await response.arrayBuffer());
        for (const match of body.matchAll(/v_((?:sh|sz|bj)\d{6})="([^"\r\n]*)"/g)) {
          if (!requested.has(match[1])) continue;
          const fields = match[2].split('~');
          if (fields.length <= 32 || fields[2] !== match[1].slice(2)) continue;
          const price = numberOrNull(fields[3]);
          if (price === null || price <= 0) continue;
          const date = /^\d{14}$/.test(fields[30] ?? '') ? fields[30] : null;
          quotes.set(match[1], { price, changePercent: numberOrNull(fields[32]), quoteTime: date });
        }
      } catch { /* F10 association data remains usable without live quotes. */ }
    }
  }
  await Promise.all(Array.from({ length: Math.min(WORKERS, batches.length) }, worker));
  return { stocks: stocks.map(stock => ({ ...stock, ...(quotes.get(symbol(stock)) ?? { price: null, changePercent: null, quoteTime: null }) })), quoteCount: quotes.size };
}
