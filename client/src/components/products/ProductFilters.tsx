import { FILTER_OPTIONS } from './constants';
import { FilterPill } from './FilterPill';
import type { DisplayColumn } from '../../services/types';
import type { AdapterFilterField } from '../../lib/adapterView';

interface ProductFiltersProps {
  filters: {
    search: string; brand: string; category: string; sub_category: string;
    type: string; quality: string; sortBy: string; sortOrder: string;
    region: string;
  } & Record<string, string>;
  paginationTotal: number | undefined;
  hasActiveFilters: boolean;
  onSearchChange: (value: string) => void;
  onSearchEnter: (value: string) => void;
  onFilterChange: (field: string, value: string) => void;
  onReset: () => void;
  /** G4：动态行业筛选器（来自 industry_configs.filter_fields）。传入即走客户端筛选分支 */
  dynamicFilterFields?: DisplayColumn[];
  /** S2：来自 IndustryAdapter 的核心筛选字段（标签/选项由 adapter 提供，筛选逻辑仍走服务端） */
  adapterFilterFields?: AdapterFilterField[];
  dynamicFilterValues?: Record<string, string>;
  onDynamicFilterChange?: (key: string, value: string) => void;
  onDynamicReset?: () => void;
  /** P4：行业配置按钮（由父组件传入，嵌入筛选栏顶部行） */
  industryConfigButton?: React.ReactNode;
  /** 阶段C(#456)：各维度命中数（dim -> value -> count），供下拉选项预显，避免盲筛 */
  facets?: Record<string, Record<string, number>>;
}

export function ProductFilters({
  filters, paginationTotal, hasActiveFilters,
  onSearchChange, onSearchEnter, onFilterChange, onReset,
  dynamicFilterFields, adapterFilterFields, dynamicFilterValues, onDynamicFilterChange, onDynamicReset,
  industryConfigButton, facets,
}: ProductFiltersProps) {
  const isDynamic = (!!dynamicFilterFields && dynamicFilterFields.length > 0) ||
                    (!!adapterFilterFields && adapterFilterFields.length > 0);
  const dynValues = dynamicFilterValues || {};
  const hasDynFilters = !!dynamicFilterFields && dynamicFilterFields.length > 0 && Object.values(dynValues).some(v => v);

  return (
    <div className="filter-bar-v3">
      <div className="fb3-top">
        <input className="filter-input" placeholder="🔍 搜索产品名称 / 型号..."
               value={filters.search} onChange={(e) => onSearchChange(e.target.value)}
               onKeyDown={(e) => e.key === 'Enter' && onSearchEnter((e.target as HTMLInputElement).value)} />
        {paginationTotal != null && (
          <span className="fb3-count">{paginationTotal} 条结果</span>
        )}
        {(hasActiveFilters || hasDynFilters) && (
          <button className="fb3-reset" onClick={() => {
            if (dynamicFilterFields?.length && adapterFilterFields?.length) {
              onReset();
              onDynamicReset?.();
            } else if (isDynamic) {
              onDynamicReset?.() || onReset();
            } else {
              onReset();
            }
          }}>↺ 重置</button>
        )}
        {industryConfigButton}
      </div>
      {isDynamic ? (
        /* S2/G4：adapter 核心字段走服务端筛选；行业字段走客户端 spec 过滤 */
        <div className="fb3-row">
          {(adapterFilterFields || []).map(f => (
            <FilterPill
              key={`core-${f.key}`}
              label={f.label}
              options={f.options}
              value={filters[f.key] || ''}
              counts={facets?.[f.key]}
              onChange={(v) => onFilterChange(f.key, v)}
            />
          ))}
          {(dynamicFilterFields || []).map(f => (
            <span key={`dyn-${f.key}`} className="fb3-pill">
              <span className="fb3-pill-label">{f.label}</span>
              {f.type === 'enum' ? (
                <select className="fb3-select" value={dynValues[f.key] || ''}
                        onChange={(e) => onDynamicFilterChange?.(f.key, e.target.value)}>
                  <option value="">全部</option>
                  {(f.enumOptions || []).map(o => <option key={o} value={o}>{o}</option>)}
                </select>
              ) : f.type === 'boolean' ? (
                <select className="fb3-select" value={dynValues[f.key] || ''}
                        onChange={(e) => onDynamicFilterChange?.(f.key, e.target.value)}>
                  <option value="">全部</option>
                  <option value="true">是</option>
                  <option value="false">否</option>
                </select>
              ) : (
                /* number/text：数值阈值或文本匹配 */
                <input className="fb3-select" style={{ width: f.type === 'number' ? 72 : 110 }}
                       placeholder={f.type === 'number' ? `≥${f.unit ? ' ' + f.unit : ''}` : '包含…'}
                       value={dynValues[f.key] || ''}
                       onChange={(e) => onDynamicFilterChange?.(f.key, e.target.value)} />
              )}
            </span>
          ))}
          <span style={{ fontSize: 11.5, color: '#94a3b8', alignSelf: 'center' }}>
            动态筛选（由行业适配器驱动）
          </span>
        </div>
      ) : (
        /* 默认便携储能：硬编码筛选器（保持不变） */
        <div className="fb3-row">
          <FilterPill label="品牌" options={FILTER_OPTIONS.brand} value={filters.brand} counts={facets?.brand} onChange={(v)=>onFilterChange('brand', v)} />
          <FilterPill label="品类" options={FILTER_OPTIONS.category} value={filters.category} counts={facets?.category} onChange={(v)=>onFilterChange('category', v)} />
          <FilterPill label="类型" options={FILTER_OPTIONS.type} value={filters.type} counts={facets?.type} onChange={(v)=>onFilterChange('type', v)} />
          {/* F3(#350)：区域筛选 pill（后端 /api/products 已支持 region 参数） */}
          <FilterPill label="区域" options={FILTER_OPTIONS.region as any} value={filters.region || ''} counts={facets?.region} onChange={(v)=>onFilterChange('region', v)} />
          <FilterPill label="容量/功率" options={FILTER_OPTIONS.capacity as any} value={filters.sub_category} counts={facets?.sub_category} onChange={(v)=>onFilterChange('sub_category', v)} />
          <FilterPill label="质量" options={FILTER_OPTIONS.quality} value={filters.quality} counts={facets?.quality} onChange={(v)=>onFilterChange('quality', v)} />
          <FilterPill label="排序" options={FILTER_OPTIONS.sortBy} value={filters.sortBy} onChange={(v)=>onFilterChange('sortBy', v)} />
        </div>
      )}
    </div>
  );
}
