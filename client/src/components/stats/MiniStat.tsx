/**
 * MiniStat — 内联「数字 + 标签」原子统计单元。
 *
 * 从 products/OverviewBar 内联抽出，作为跨模块可复用的最小统计展示单元。
 * 视觉与原内联实现保持 verbatim 等价（inline-flex + baseline 对齐 + 大数字小标签）。
 */
export function MiniStat({ value, label, color }: { value: number; label: string; color?: string }) {
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'baseline', gap: 4,
      fontSize: 12.5, color: '#4b5563',
    }}>
      <span style={{ fontSize: 17, fontWeight: 700, color: color || '#0f172a', lineHeight: 1 }}>{value}</span>
      <span style={{ color: '#9ca3af' }}>{label}</span>
    </span>
  );
}
