import { MiniStat } from './MiniStat';

/**
 * StatGroup — 带分组标题的一组内联 MiniStat（可选溢出折叠 +N）。
 *
 * 从 products/OverviewBar 三段重复的「分组标题 + MiniStat 列表 + 溢出提示」结构收敛，
 * 供概览摘要条复用。行为等价：limit 截断 + 超出显示 +N。
 */
export function StatGroup({ title, items, colors, limit }: {
  title: string;
  /** [标签, 数值] 对，通常已按数值降序排序 */
  items: [string, number][];
  colors: string[];
  /** 展示上限；超出部分折叠为 +N */
  limit?: number;
}) {
  const shown = limit ? items.slice(0, limit) : items;
  const overflow = limit && items.length > limit ? items.length - limit : 0;
  return (
    <div className="dv-stat-group">
      <span className="dv-stat-group__title">{title}</span>
      {shown.map(([k, v], i) => (
        <MiniStat key={k} value={v} label={k} color={colors[i % colors.length]} />
      ))}
      {overflow > 0 && <span className="dv-stat-more">+{overflow}</span>}
    </div>
  );
}
