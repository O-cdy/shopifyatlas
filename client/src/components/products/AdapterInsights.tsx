/**
 * S2 行业图表：由 IndustryAdapter.chartPresets 驱动
 * ================================================================================
 * 不新增后端接口、不内联行业字段：每个 preset 只是一对维度 key，
 * 组件用 adapter.dimensions 的 label/unit 渲染可读图表。
 * 无 preset / 无有效样本时整块不渲染，legacy 页面零视觉变化。
 */
import type { IndustryAdapter } from '@cia/shared';
import type { Product } from '../../services/types';
import { formatMoney } from '../../lib/display';
import { buildPresetSeries } from '../../lib/adapterView';
import '../../components/PriceCharts.css';

interface AdapterInsightsProps {
  products: Product[];
  adapter: IndustryAdapter | null;
}

function formatMetric(value: number, yKey: string, unit?: string): string {
  if (yKey === 'price') return formatMoney(value, { empty: '—' });
  const rounded = Math.abs(value) >= 100 ? Math.round(value) : Math.round(value * 100) / 100;
  return `${rounded}${unit ? ` ${unit}` : ''}`;
}

export function AdapterInsights({ products, adapter }: AdapterInsightsProps) {
  if (!adapter || adapter.chartPresets.length === 0 || products.length === 0) return null;

  const cards = adapter.chartPresets
    .map(preset => {
      const series = buildPresetSeries(products, preset, adapter.dimensions);
      return { preset, series };
    })
    .filter(x => x.series.length > 0);

  if (cards.length === 0) return null;

  return (
    <div className="adapter-insights" style={{ display: 'grid', gap: 12, margin: '12px 0' }}>
      {cards.map(({ preset, series }) => {
        const yDim = adapter.dimensions.find(d => d.key === preset.yKey);
        const max = Math.max(...series.map(s => s.avg), 0.0001);
        const W = 680, labelW = 168, valW = 88, barX = labelW + 8;
        const barW = W - barX - valW, rowH = 26, padT = 8;
        const H = padT + series.length * rowH + 8;

        return (
          <div className="chart-card" key={preset.id}>
            <div className="chart-card__title">
              {preset.label}
              <span className="chart-card__sub">由当前项目行业适配器生成 · 样本 {series.reduce((s, x) => s + x.count, 0)}</span>
            </div>
            <svg viewBox={`0 0 ${W} ${H}`} width="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-label={preset.label}>
              {series.map((s, i) => {
                const y = padT + i * rowH;
                const w = (s.avg / max) * barW;
                const label = s.label.length > 22 ? `${s.label.slice(0, 21)}…` : s.label;
                return (
                  <g key={s.key}>
                    <text x={labelW} y={y + rowH / 2 + 4} textAnchor="end" fontSize="11" fill="var(--paper-muted)">{label}</text>
                    <rect x={barX} y={y + 4} width={Math.max(2, w)} height={rowH - 10} rx={3} fill="var(--viz-series-1, #2563eb)" />
                    <text x={barX + Math.max(2, w) + 8} y={y + rowH / 2 + 4} fontSize="11" fontWeight={700} fill="var(--paper-ink)">
                      {formatMetric(s.avg, preset.yKey, yDim?.unit)}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        );
      })}
    </div>
  );
}

export default AdapterInsights;
