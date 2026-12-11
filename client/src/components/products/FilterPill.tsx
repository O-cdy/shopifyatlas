import { FilterOption } from './constants';

/** v3 紧凑筛选 Pill：标签 + 下拉一体，内联排列 */
export function FilterPill({ label, options, value, onChange, counts }: {
  label: string;
  options: readonly { value: string; label: string; optgroup?: string; options?: readonly { value: string; label: string }[] }[];
  value: string;
  onChange: (v: string) => void;
  /** 阶段C(#456)：value -> 命中数，预显于选项文案后，避免盲筛 */
  counts?: Record<string, number>;
}) {
  // 检查是否有 optgroup 分组
  const hasGroups = options.some((o): o is FilterOption => 'optgroup' in o && Array.isArray(o.options));
  const renderOption = (o: { value: string; label: string }) => {
    const c = counts?.[o.value];
    return <option key={o.value} value={o.value}>{c != null ? `${o.label} (${c})` : o.label}</option>;
  };
  return (
    <span className="fb3-pill">
      <span className="fb3-pill-label">{label}</span>
      <select className="fb3-select" value={value} onChange={(e) => onChange(e.target.value)}>
        {!hasGroups && options.map(renderOption)}
        {hasGroups && (options as FilterOption[]).map(g => (
          g.optgroup ? (
            <optgroup key={g.optgroup} label={g.optgroup}>
              {(g.options || []).map(renderOption)}
            </optgroup>
          ) : null
        ))}
      </select>
    </span>
  );
}
