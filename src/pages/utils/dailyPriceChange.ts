export function calculateDailyPriceChange(
  close: number,
  explicitPreviousClose: number,
  fallbackPreviousClose: number,
): { percent: string; isUp: boolean } | undefined {
  const previousClose = Number.isFinite(explicitPreviousClose) && explicitPreviousClose > 0
    ? explicitPreviousClose
    : fallbackPreviousClose;
  if (!Number.isFinite(close) || close <= 0 || !Number.isFinite(previousClose) || previousClose <= 0) return undefined;
  return {
    percent: (((close - previousClose) / previousClose) * 100).toFixed(2),
    isUp: close >= previousClose,
  };
}
