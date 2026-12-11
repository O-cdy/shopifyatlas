/**
 * DistributionBar — 通用「名称 + 计数 + 占比条」分布列表。
 *
 * 从 pages/Dashboard 两处近乎相同的品牌分布 / 品类分布渲染收敛，
 * 供仪表盘及后续通用概览面板（OverviewPanel）复用。
 * 行为等价：占比 = count / max；可选 fillClassName 用于品牌配色（brand-*）。
 */
export interface DistItem {
  name: string;
  count: number;
  /** 附加到 .dist-bar-fill 的额外类名（如 brand-bluetti，用于品牌配色） */
  fillClassName?: string;
  /** 直接指定填充色（CSS 变量/颜色值）；优先级高于 fillClassName，适合非品牌的序列配色 */
  fill?: string;
}

export function DistributionBar({ items, max, unit = '个', compact = true }: {
  items: DistItem[];
  /** 归一化分母；缺省时取 items 中的最大 count */
  max?: number;
  unit?: string;
  compact?: boolean;
}) {
  const m = max ?? Math.max(1, ...items.map((i) => i.count || 0));
  return (
    <div className={`dist-list${compact ? ' dist-list--compact' : ''}`}>
      {items.map((it) => (
        <div className="dist-row" key={it.name}>
          <div className="dist-row-head">
            <span className="dist-name">{it.name}</span>
            <span className="dist-count">{it.count} {unit}</span>
          </div>
          <div className="dist-bar">
            <div
              className={`dist-bar-fill${it.fillClassName ? ' ' + it.fillClassName : ''}`}
              style={{
                width: `${m ? (it.count / m) * 100 : 0}%`,
                ...(it.fill ? { background: it.fill } : {}),
              }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}
