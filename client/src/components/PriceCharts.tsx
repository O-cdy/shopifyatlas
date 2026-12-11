/**
 * 价格对比图表（纯 SVG，无第三方依赖）。
 *
 * 数据来源：价格分析返回的 matrix（每个细分市场 × 4 品牌均价）。
 * 直接从 matrix 在客户端聚合，不新增后端接口。
 *
 * 提供三张图：
 *   1) BrandAvgChart    —— 品牌均价总览（全细分市场均值）
 *   2) CategoryPriceChart—— 分品类品牌均价对比（faceted 分组柱）
 *   3) SegmentGapChart —— 各细分市场 Bluetti 价差分布（绿=优势/红=劣势）
 *
 * 颜色：品牌色取自 BRAND_CONFIG；价差绿=var(--advantage-high)（Bluetti 更便宜=优势）、
 *       红=var(--advantage-low)（更贵=劣势），与价格矩阵表现一致。
 */
import type { PriceMatrix } from '../services/types';
import { formatMoney } from '../lib/display';
import { BRAND_CONFIG } from '../constants/api';
import './PriceCharts.css';

const BRAND_KEYS = ['bluetti', 'jackery', 'ecoflow', 'anker'] as const;
const BRAND_LABELS: Record<string, string> = {
  bluetti: 'Bluetti',
  jackery: 'Jackery',
  ecoflow: 'EcoFlow',
  anker: 'Anker Solix',
};
const ADV_COLOR = 'var(--advantage-high)'; // 优势（更便宜）
const DIS_COLOR = 'var(--advantage-low)'; // 劣势（更贵）

/** 从矩阵单元安全取某品牌均价 */
function getAvg(item: PriceMatrix, brand: string): number | null {
  const bp: any = (item.brandPrices as any) || (item.brand_prices as any) || {};
  const d = bp[brand];
  if (!d) return null;
  const v = d.avgPrice != null ? d.avgPrice : d.avg_price;
  return v != null ? Number(v) : null;
}

// 金额格式化已收敛至 lib/display.formatMoney（调用处见下方，沿用 $0 空值语义）。

/* ===================== 1) 品牌均价总览 ===================== */
export function BrandAvgChart({ matrix }: { matrix: PriceMatrix[] }) {
  const data = BRAND_KEYS.map((b) => {
    const vals = matrix.map((it) => getAvg(it, b)).filter((v): v is number => v != null);
    const avg = vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : 0;
    return { brand: b, label: BRAND_LABELS[b], avg, count: vals.length };
  });
  const max = Math.max(1, ...data.map((d) => d.avg));

  const W = 680, H = 240, padT = 12, padB = 12, labelW = 96, valW = 64;
  const barX = labelW + 8;
  const barW = W - barX - valW;
  const rowH = (H - padT - padB) / data.length;
  const barH = Math.min(26, rowH * 0.6);

  return (
    <div className="chart-card">
      <div className="chart-card__title">品牌均价总览<span className="chart-card__sub">全细分市场均值</span></div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-label="品牌均价总览">
        {data.map((d, i) => {
          const y = padT + i * rowH + (rowH - barH) / 2;
          const w = (d.avg / max) * barW;
          const color = BRAND_CONFIG[d.brand]?.color || 'var(--paper-muted)';
          return (
            <g key={d.brand}>
              <text x={labelW} y={y + barH / 2 + 4} textAnchor="end" fontSize="12" fontWeight={600} fill="var(--paper-ink)">
                {d.label}
              </text>
              <rect x={barX} y={y} width={Math.max(2, w)} height={barH} rx={4} fill={color} />
              <text x={barX + Math.max(2, w) + 8} y={y + barH / 2 + 4} fontSize="12" fontWeight={700} fill="var(--paper-ink)">
                {d.count ? formatMoney(d.avg, { empty: '$0' }) : '—'}
                <tspan fontSize="10" fill="var(--paper-faint)" fontWeight={400}> · {d.count}</tspan>
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/* ===================== 2) 分品类品牌均价对比 ===================== */
export function CategoryPriceChart({ matrix }: { matrix: PriceMatrix[] }) {
  // 按出现顺序收集品类
  const cats: string[] = [];
  matrix.forEach((it) => { if (!cats.includes(it.category)) cats.push(it.category); });

  const blocks = cats.map((cat) => {
    const rows = BRAND_KEYS.map((b) => {
      const vals = matrix.filter((it) => it.category === cat).map((it) => getAvg(it, b)).filter((v): v is number => v != null);
      const avg = vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : 0;
      return { brand: b, label: BRAND_LABELS[b], avg, count: vals.length };
    });
    return { cat, rows };
  });

  const globalMax = Math.max(1, ...blocks.flatMap((bl) => bl.rows.map((r) => r.avg)));

  const W = 680, labelW = 96, valW = 64, barX = labelW + 8, barW = W - barX - valW;
  const titleH = 26, rowH = 24, blockGap = 10;
  const H = blocks.reduce((s, bl) => s + titleH + bl.rows.length * rowH, blockGap) + 4;

  let cursor = blockGap;
  return (
    <div className="chart-card">
      <div className="chart-card__title">分品类品牌均价对比<span className="chart-card__sub">各品类内 4 品牌均值</span></div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-label="分品类品牌均价对比" style={{ maxHeight: 460 }}>
        {blocks.map((bl) => {
          const startY = cursor;
          cursor += titleH;
          const rows = bl.rows.map((r) => {
            const y = cursor; cursor += rowH;
            const w = (r.avg / globalMax) * barW;
            const color = BRAND_CONFIG[r.brand]?.color || 'var(--paper-muted)';
            return (
              <g key={r.brand}>
                <text x={labelW} y={y + rowH / 2 + 4} textAnchor="end" fontSize="11" fontWeight={500} fill="var(--paper-muted)">{r.label}</text>
                <rect x={barX} y={y + 3} width={Math.max(2, w)} height={rowH - 8} rx={3} fill={color} />
                <text x={barX + Math.max(2, w) + 7} y={y + rowH / 2 + 4} fontSize="11" fontWeight={600} fill="var(--paper-ink)">
                  {r.count ? formatMoney(r.avg, { empty: '$0' }) : '—'}
                </text>
              </g>
            );
          });
          return (
            <g key={bl.cat}>
              <text x={8} y={startY + titleH - 8} fontSize="12" fontWeight={700} fill="var(--paper-ink)">{bl.cat}</text>
              {rows}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/* ===================== 3) 各细分市场 Bluetti 价差分布 ===================== */
export function SegmentGapChart({ matrix }: { matrix: PriceMatrix[] }) {
  // 计算每个细分市场的 Bluetti 相对竞品均值价差（%）
  const rows = matrix.map((it) => {
    const bl = getAvg(it, 'bluetti');
    const comps = BRAND_KEYS.filter((b) => b !== 'bluetti').map((b) => getAvg(it, b)).filter((v): v is number => v != null);
    const compAvg = comps.length ? comps.reduce((s, v) => s + v, 0) / comps.length : 0;
    const gap: number | null = bl != null && compAvg > 0 ? Math.round(((bl - compAvg) / compAvg) * 1000) / 10 : null;
    const label = `${it.category} · ${it.subCategory || it.sub_category || ''} · ${it.type}`.replace(/\s*·\s*$/, '');
    return { label, gap, hasData: bl != null && comps.length > 0 };
  });

  const maxAbs = Math.max(5, ...rows.map((r) => (r.gap != null ? Math.abs(r.gap) : 0)));
  const W = 680, labelW = 196, rightW = 56, center = labelW + (W - labelW - rightW) / 2;
  const halfW = (W - labelW - rightW) / 2;
  const rowH = 22, padT = 6;
  const H = padT + rows.length * rowH + 6;

  return (
    <div className="chart-card">
      <div className="chart-card__title">
        各细分市场 Bluetti 价差分布
        <span className="chart-card__sub">绿=比竞品便宜(优势) · 红=比竞品贵(劣势) · 横向长度=价差幅度</span>
      </div>
      <div className="chart-scroll" style={{ maxHeight: 360 }}>
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-label="细分市场价差分布">
          {/* 中轴 */}
          <line x1={center} y1={padT - 2} x2={center} y2={H - 2} stroke="var(--paper-line)" strokeWidth={1} />
          {rows.map((r, i) => {
            const y = padT + i * rowH + rowH / 2;
            const label = r.label.length > 26 ? r.label.slice(0, 25) + '…' : r.label;
            if (r.gap == null) {
              return (
                <g key={i}>
                  <text x={labelW - 6} y={y + 4} textAnchor="end" fontSize="10.5" fill="var(--paper-faint)">{label}</text>
                  <text x={center + 6} y={y + 4} fontSize="10.5" fill="var(--paper-faint)">无数据</text>
                </g>
              );
            }
            const isAdv = r.gap < 0;
            const len = (Math.abs(r.gap) / maxAbs) * halfW;
            const x = isAdv ? center - len : center;
            return (
              <g key={i}>
                <text x={labelW - 6} y={y + 4} textAnchor="end" fontSize="10.5" fill="var(--paper-muted)">{label}</text>
                <rect x={x} y={y - 6} width={Math.max(2, len)} height={12} rx={3} fill={isAdv ? ADV_COLOR : DIS_COLOR} opacity={0.9} />
                <text x={isAdv ? x - 5 : x + len + 5} y={y + 4}
                      textAnchor={isAdv ? 'end' : 'start'} fontSize="10.5" fontWeight={700}
                      fill={isAdv ? ADV_COLOR : DIS_COLOR}>
                  {r.gap > 0 ? '+' : ''}{r.gap.toFixed(1)}%
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      <div className="chart-legend">
        <span><i style={{ background: ADV_COLOR }} />Bluetti 更便宜（优势）</span>
        <span><i style={{ background: DIS_COLOR }} />Bluetti 更贵（劣势）</span>
      </div>
    </div>
  );
}

export default BrandAvgChart;
