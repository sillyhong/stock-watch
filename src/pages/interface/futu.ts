export interface IFutuStockInfo {
    stockId: string,
    name: string,
    stockCode: string,
    quoteToken: string
}

export interface IStockFetchResult {
    kind: 'stock-fetch-result';
    requestedStock: string | IFutuStockInfo;
    response: unknown;
    source?: 'eastmoney' | 'futu' | 'unknown';
}

export interface IFutuApiResponse {
    data?: {
      stockId?: string;
      code?: string;
      market?: number;
      name?: string;
      decimal?: number;
      dktotal?: number;
      preKPrice?: number;
      klines?: string[];
      list?: Array<{
        time: number;
        open: number;
        cc_price: number;
        high: number;
        low: number;
        volume: number;
        turnover: number;
        amplitude: number;
        change: number;
        ratio: number;
        turnoverRate: number;
      }>;
    };
  }
