export type BoardMarket = 'A' | 'HK' | 'US';
export type MarketBoard = { code: string; name: string; category: string; fileName: string };

// These MK filters are the classifications used by Eastmoney's quote center.
export const marketBoards: Record<'HK' | 'US', MarketBoard[]> = {
  HK: [
    { code: 'MK0106', name: '知名港股', category: '市场分类', fileName: 'zhimingganggu_mk0106' },
    { code: 'MK0105', name: '蓝筹股', category: '市场分类', fileName: 'lanchougu_mk0105' },
    { code: 'MK0102', name: '红筹股', category: '市场分类', fileName: 'hongchougu_mk0102' },
    { code: 'MK0111', name: '红筹成分股', category: '市场分类', fileName: 'hongchouchengfen_mk0111' },
    { code: 'MK0103', name: '国企股', category: '市场分类', fileName: 'guoqigu_mk0103' },
    { code: 'MK0112', name: '国企成分股', category: '市场分类', fileName: 'guoqichengfen_mk0112' },
    { code: 'MK0144', name: '港股通沪', category: '沪深港通', fileName: 'ganggutonghu_mk0144' },
    { code: 'MK0146', name: '港股通深', category: '沪深港通', fileName: 'ganggutongshen_mk0146' },
  ],
  US: [
    { code: 'MK0001', name: '知名美股', category: '市场分类', fileName: 'zhimingmeigu_mk0001' },
    { code: 'MK0201', name: '中国概念股', category: '市场分类', fileName: 'zhongguogainiangu_mk0201' },
    { code: 'MK0202', name: '互联网中国', category: '市场分类', fileName: 'hulianwangzhongguo_mk0202' },
    { code: 'MK0216', name: '科技类', category: '知名美股分类', fileName: 'keji_mk0216' },
    { code: 'MK0217', name: '金融类', category: '知名美股分类', fileName: 'jinrong_mk0217' },
    { code: 'MK0218', name: '医药食品类', category: '知名美股分类', fileName: 'yiyaoshipin_mk0218' },
    { code: 'MK0219', name: '汽车能源类', category: '知名美股分类', fileName: 'qichenengyuan_mk0219' },
    { code: 'MK0220', name: '媒体类', category: '知名美股分类', fileName: 'meiti_mk0220' },
    { code: 'MK0221', name: '制造零售类', category: '知名美股分类', fileName: 'zhizaolingshou_mk0221' },
  ],
};

export function findMarketBoard(market: 'HK' | 'US', code: string): MarketBoard | undefined {
  return marketBoards[market].find((board) => board.code === code);
}
