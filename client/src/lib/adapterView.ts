/**
 * L5 维度驱动组件的纯映射层（S2）
 * ================================================================================
 * 把 L2 IndustryAdapter 的「行业能力」翻译成现有 UI 组件能直接消费的形状：
 *   - DimensionDef[] → DisplayColumn[]（ProductTable/BrandTable 已有动态列契约）
 *   - filterFields   → 核心筛选 pill + 行业动态筛选控件
 *   - chartPresets   → 可渲染的分组序列（AdapterInsights）
 *   - URL ?p=        → 只读作用域参数（S3 将升级为双向状态）
 *
 * 本文件只做纯函数，不碰 React / DOM / API；便于单测锁定「新增行业零改组件」。
 */
import type { DimensionDef, ProjectScope } from '@cia/shared';
import type { DisplayColumn, Product } from '../services/types';
import { FILTER_OPTIONS } from '../components/products/constants';
export { readScopeParam } from './scopeUrl';

/** 核心筛选字段（L1 通用能力），行业 adapter 只提供标签/选项，不重复实现逻辑 */
export const CORE_FILTER_KEYS = [
  'brand', 'category', 'type', 'sub_category', 'quality', 'region', 'sortBy',
] as const;

export type CoreFilterKey = typeof CORE_FILTER_KEYS[number];

export interface AdapterFilterField {
  key: string;
  label: string;
  type: DimensionDef['type'];
  unit?: string;
  options: Array<{ value: string; label: string }>;
}

export interface AdapterFilterView {
  core: AdapterFilterField[];
  dynamic: DisplayColumn[];
}

/** IndustryAdapter.dimensions → 表格动态列（'string' 对齐 UI 契约里的 'text'） */
export function adapterDimensionsToDisplayColumns(dimensions: DimensionDef[]): DisplayColumn[] {
  return dimensions.map(d => ({
    key: d.key,
    label: d.label,
    type: d.type === 'string' ? 'text' : d.type,
    ...(d.unit ? { unit: d.unit } : {}),
    ...(d.enumOptions?.length ? { enumOptions: d.enumOptions } : {}),
  }));
}

/** 字段取值：先查产品顶层 DB 字段，再查 specs JSON（与 BrandTable 同源） */
export function getAdapterFieldValue(p: Product, key: string): unknown {
  const top = (p as unknown as Record<string, unknown>)[key];
  if (top !== undefined && top !== null && top !== '') return top;
  const specs = (p.specs || {}) as Record<string, unknown>;

  // Shopify 通用标签词法：`KeycapMaterial:Dye-Sub PBT`。
  // 维度 key 约定 `tags.<Prefix>`，从 specs.tags 取第一个匹配前缀的值。
  // 这是跨行业通用能力（任何用 tag taxonomy 的行业可复用），不是某个行业的特例。
  if (key.startsWith('tags.')) {
    const prefix = `${key.slice(5)}:`;
    const tags = specs.tags;
    if (Array.isArray(tags)) {
      const hit = tags.find(t => typeof t === 'string' && t.startsWith(prefix));
      if (hit) return hit.slice(prefix.length);
    }
  }

  return specs[key] ?? null;
}

/** 把 constants 里的 FilterOption（可能带 optgroup）摊平为 value/label 对 */
type OptionNode = {
  value?: string;
  label?: string;
  options?: readonly OptionNode[];
};

function flattenOptions(items: readonly OptionNode[]): Array<{ value: string; label: string }> {
  const out: Array<{ value: string; label: string }> = [];
  for (const item of items) {
    if (typeof item.value === 'string' && typeof item.label === 'string') {
      out.push({ value: item.value, label: item.label });
    }
    if (item.options) out.push(...flattenOptions(item.options));
  }
  return out;
}

const CORE_OPTION_FALLBACK: Record<CoreFilterKey, Array<{ value: string; label: string }>> = {
  brand: flattenOptions(FILTER_OPTIONS.brand),
  category: flattenOptions(FILTER_OPTIONS.category),
  type: flattenOptions(FILTER_OPTIONS.type),
  sub_category: flattenOptions(FILTER_OPTIONS.capacity),
  quality: flattenOptions(FILTER_OPTIONS.quality),
  region: flattenOptions(FILTER_OPTIONS.region),
  sortBy: flattenOptions(FILTER_OPTIONS.sortBy),
};

/**
 * 拆分行业筛选字段：
 * - 核心字段仍走服务端筛选（filters state + /api/products），保留分页/分面语义；
 * - 行业字段走客户端 spec 过滤（dynFilter），与既有 G4 动态能力一致。
 */
export function splitAdapterFilterFields(fields: DimensionDef[]): AdapterFilterView {
  const core: AdapterFilterField[] = [];
  const dynamic: DisplayColumn[] = [];

  for (const f of fields) {
    if ((CORE_FILTER_KEYS as readonly string[]).includes(f.key)) {
      const options = f.enumOptions?.length
        ? f.enumOptions.map(v => ({ value: v, label: v }))
        : CORE_OPTION_FALLBACK[f.key as CoreFilterKey] ?? [];
      core.push({ key: f.key, label: f.label, type: f.type, ...(f.unit ? { unit: f.unit } : {}), options });
    } else {
      dynamic.push({
        key: f.key,
        label: f.label,
        type: f.type === 'string' ? 'text' : f.type,
        ...(f.unit ? { unit: f.unit } : {}),
        ...(f.enumOptions?.length ? { enumOptions: f.enumOptions } : {}),
      });
    }
  }

  return { core, dynamic };
}

export interface PresetSeriesPoint {
  key: string;
  label: string;
  avg: number;
  count: number;
}

/** 按 chartPreset 把产品聚合为图表序列；只取有数值的样本，零样本不画图。 */
export function buildPresetSeries(
  products: Product[],
  preset: { xKey: string; yKey: string },
  dimensions: DimensionDef[],
  limit = 8,
): PresetSeriesPoint[] {
  const xLabel = dimensions.find(d => d.key === preset.xKey)?.label ?? preset.xKey;
  const buckets = new Map<string, { sum: number; count: number }>();

  for (const p of products) {
    const x = getAdapterFieldValue(p, preset.xKey);
    const rawY = getAdapterFieldValue(p, preset.yKey);
    if (x === null || x === undefined || x === '' || rawY === null || rawY === undefined || rawY === '') continue;
    const y = Number(rawY);
    if (!Number.isFinite(y)) continue;
    const key = String(x);
    const bucket = buckets.get(key) ?? { sum: 0, count: 0 };
    bucket.sum += y;
    bucket.count += 1;
    buckets.set(key, bucket);
  }

  return [...buckets.entries()]
    .map(([key, b]) => ({ key, label: key, avg: b.sum / b.count, count: b.count }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key, 'zh'))
    .slice(0, limit)
    .map(s => ({ ...s, label: s.key === '—' ? '无数据' : `${s.key} · ${xLabel}` }));
}

/** 无 adapter 时的空作用域元数据（组件默认态，避免 undefined 分支散落） */
export const EMPTY_SCOPE_META: Omit<ProjectScope, 'adapter'> = {
  scoped: false,
  projectId: null,
  slug: null,
  industryKey: null,
  brandIds: [],
  primaryBrandId: null,
};
