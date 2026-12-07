import { useEffect, useRef } from 'react';
import type { KlineChartPoint } from '@/pages/utils/klineChartData';
import { buildVisibleKlineChartPoints, formatKlineDateTime, formatKlineTime, getKlinePriceBounds } from '@/pages/utils/klineChartData';
import styles from '@/pages/rsi-dashboard.module.css';

const WIDTH = 1100;
const HEIGHT = 480;
const LEFT = 78;
const RIGHT = 26;
const PRICE_TOP = 28;
const PRICE_BOTTOM = 312;
const VOLUME_TOP = 350;
const VOLUME_BOTTOM = 428;
const PRICE_COLORS = {
  up: '#f05d55',
  down: '#36b783',
  ma5: '#f2bd54',
  ma10: '#54d4c7',
  ma20: '#82aaff',
  grid: '#284157',
  label: '#91a8bd',
};

function priceLabel(value: number): string {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 }).format(value);
}

function timeLabel(time: string, interval: string): string {
  return formatKlineTime(time, interval);
}

function movingAveragePath(
  points: KlineChartPoint[],
  key: 'ma5' | 'ma10' | 'ma20',
  xFor: (index: number) => number,
  yFor: (value: number) => number,
): string {
  return points.reduce((path, point, index) => {
    const value = point[key];
    if (value === undefined) return path;
    return `${path}${path ? ' L' : 'M'}${xFor(index).toFixed(2)},${yFor(value).toFixed(2)}`;
  }, '');
}

export default function KlineChart({ rows, historyRows, historyWarning, interval }: {
  rows: Record<string, unknown>[];
  historyRows: Record<string, unknown>[];
  historyWarning: boolean;
  interval: string;
}) {
  const points = buildVisibleKlineChartPoints(rows, historyRows);
  const chartFrameRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const frame = chartFrameRef.current;
    if (frame) frame.scrollLeft = frame.scrollWidth;
  }, [rows, historyRows]);

  if (!points.length) return <div role="status" className={styles.klineChartEmpty}>本页 K 线缺少有效的开、高、低、收数据，无法绘制图表；可展开下方逐根明细核对原始行情。</div>;

  const plotWidth = WIDTH - LEFT - RIGHT;
  const { min: baseMin, max: baseMax } = getKlinePriceBounds(points);
  const spread = Math.max(baseMax - baseMin, Math.abs(baseMax) * 0.005, 0.01);
  const minPrice = baseMin - spread * 0.04;
  const maxPrice = baseMax + spread * 0.04;
  const maxVolume = Math.max(1, ...points.map((point) => point.volume));
  const candleWidth = Math.max(2, Math.min(12, (plotWidth / points.length) * 0.62));
  const xFor = (index: number) => LEFT + ((index + 0.5) / points.length) * plotWidth;
  const yFor = (price: number) => PRICE_TOP + ((maxPrice - price) / (maxPrice - minPrice)) * (PRICE_BOTTOM - PRICE_TOP);
  const volumeY = (volume: number) => VOLUME_BOTTOM - (volume / maxVolume) * (VOLUME_BOTTOM - VOLUME_TOP);
  const latest = points[points.length - 1];
  const tickIndexes = [...new Set([0, Math.round((points.length - 1) / 2), points.length - 1])];

  return (
    <section className={styles.klineVisual} aria-label="K 线图表">
      <div className={styles.klineChartHeader}>
        <div className={styles.klineLastPrice}>
          <span>本页最新收盘</span>
          <strong>{priceLabel(latest.close)}</strong>
          <time>{timeLabel(latest.time, interval)}</time>
        </div>
        <div className={styles.klineLegend} aria-label="图表图例">
          <span><i className={styles.ma5Swatch} />MA5</span>
          <span><i className={styles.ma10Swatch} />MA10</span>
          <span><i className={styles.ma20Swatch} />MA20</span>
          <span><i className={styles.volumeSwatch} />成交量</span>
        </div>
      </div>
      <div ref={chartFrameRef} className={styles.klineSvgFrame}>
        <svg className={styles.klineSvg} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={`${interval} 蜡烛图、MA5/10/20 均线和成交量`}>
          {Array.from({ length: 5 }, (_, index) => {
            const ratio = index / 4;
            const y = PRICE_TOP + ratio * (PRICE_BOTTOM - PRICE_TOP);
            const value = maxPrice - ratio * (maxPrice - minPrice);
            return <g key={`price-tick-${index}`}>
              <line x1={LEFT} x2={WIDTH - RIGHT} y1={y} y2={y} stroke={PRICE_COLORS.grid} strokeDasharray="3 6" />
              <text x={LEFT - 10} y={y + 4} textAnchor="end" fill={PRICE_COLORS.label}>{priceLabel(value)}</text>
            </g>;
          })}
          <line x1={LEFT} x2={WIDTH - RIGHT} y1={VOLUME_TOP - 13} y2={VOLUME_TOP - 13} stroke={PRICE_COLORS.grid} />
          <text x={LEFT - 10} y={VOLUME_TOP + 6} textAnchor="end" fill={PRICE_COLORS.label}>量</text>
          {points.map((point, index) => {
            const x = xFor(index);
            const color = point.close >= point.open ? PRICE_COLORS.up : PRICE_COLORS.down;
            const bodyTop = Math.min(yFor(point.open), yFor(point.close));
            const bodyHeight = Math.max(2, Math.abs(yFor(point.open) - yFor(point.close)));
            return <g key={`${point.time}-${index}`}>
              <title>{`${formatKlineDateTime(point.time)} 开 ${priceLabel(point.open)} 高 ${priceLabel(point.high)} 低 ${priceLabel(point.low)} 收 ${priceLabel(point.close)} 量 ${priceLabel(point.volume)}`}</title>
              <line x1={x} x2={x} y1={yFor(point.high)} y2={yFor(point.low)} stroke={color} strokeWidth="1.3" />
              <rect x={x - candleWidth / 2} y={bodyTop} width={candleWidth} height={bodyHeight} fill={color} rx=".7" />
              <rect x={x - candleWidth / 2} y={volumeY(point.volume)} width={candleWidth} height={Math.max(1, VOLUME_BOTTOM - volumeY(point.volume))} fill={color} opacity=".62" />
            </g>;
          })}
          <path d={movingAveragePath(points, 'ma5', xFor, yFor)} fill="none" stroke={PRICE_COLORS.ma5} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
          <path d={movingAveragePath(points, 'ma10', xFor, yFor)} fill="none" stroke={PRICE_COLORS.ma10} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
          <path d={movingAveragePath(points, 'ma20', xFor, yFor)} fill="none" stroke={PRICE_COLORS.ma20} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
          {tickIndexes.map((index) => <text key={`time-${index}`} x={xFor(index)} y={HEIGHT - 7} textAnchor={index === 0 ? 'start' : index === points.length - 1 ? 'end' : 'middle'} fill={PRICE_COLORS.label}>
            {timeLabel(points[index].time, interval)}
          </text>)}
        </svg>
      </div>
      <p className={styles.klineChartHint}>悬停蜡烛查看开、高、低、收与成交量；颜色按 A 股习惯显示红涨绿跌。</p>
      {historyWarning && <p className={styles.klineChartWarning}>前置历史柱未能完整读取，页首均线可能不完整。</p>}
    </section>
  );
}
