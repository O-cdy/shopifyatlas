/* ==================== products 页面专属 UI 配置（非共享，单源收口） ==================== */
/*
 * 本文件承载仅「products 页面」使用的 UI 配置与纯函数（CENTER_TABS / FILTER_OPTIONS /
 * FilterOption / capacityLabel / CenterTab）。它们不跨组件共享，故独立于跨组件单源
 * `lib/display.ts`，避免过度抽象、保持单一职责（遵循宪法「不过度抽象 / 单向依赖」）。
 *
 * 历史：`components/products/helpers.ts` 曾是 `lib/display` 的 re-export 垫片 + 这些页面
 * 专属导出。#527 B 类重构将其拆开——垫片删除，页面专属导出收敛于此文件。
 */

import { REGION_META } from '../../lib/display'; // 用于筛选器区域选项派生

export type CenterTab = 'product' | 'blog';

export const CENTER_TABS: Array<{ key: CenterTab; label: string; icon: string }> = [
  { key: 'product', label: '产品', icon: '📦' },
  { key: 'blog', label: '内容 / 博客', icon: '📐' },
];

/** 筛选器选项定义（集中管理，v3 FilterPill 共用） */
export const FILTER_OPTIONS = {
  brand:    [{ value:'', label:'全部品牌' },{ value:'Bluetti',label:'Bluetti' },{ value:'Jackery',label:'Jackery' },{ value:'EcoFlow',label:'EcoFlow' },{ value:'Anker Solix',label:'Anker Solix' }],
  category:  [{ value:'', label:'全部品类' },{ value:'储能',label:'储能' },{ value:'太阳能板',label:'太阳能板' },{ value:'电池包',label:'电池包' },{ value:'配件',label:'配件' },{ value:'其他生态产品',label:'其他' }],
  type:     [{ value:'', label:'全部类型' },{ value:'单品',label:'单品' },{ value:'组合品',label:'组合品' }],
  // F3(#350)：区域筛选选项从 REGION_META 派生（单源维护，与博客 Tab 区域下拉一致）
  region:   [{ value:'', label:'全部区域' }, ...REGION_META.map((r: { code: string; zh: string }) => ({ value: r.code, label: `${r.code} ${r.zh}` }))],
  capacity: [
    { value:'', label:'全部容量/功率' },
    { optgroup: '储能 (kWh)', options: [
      { value:'1度电(≤1kWh)',label:'≤1kWh' },{ value:'1-2度电(1-2kWh)',label:'1~2kWh' },{ value:'3度电+(≥3kWh)',label:'≥3kWh' },
    ]},
    { optgroup: '太阳能板 (W)', options: [
      { value:'100W以下(<100W)',label:'<100W' },{ value:'100W-200W',label:'100~200W' },{ value:'200W-400W',label:'200~400W' },{ value:'400W+(>400W)',label:'≥400W' },
    ]},
  ],
  quality:   [{ value:'', label:'全部质量' },{ value:'clean',label:'完好' },{ value:'missing_price',label:'缺价' },{ value:'missing_image',label:'缺图' },{ value:'missing_capacity',label:'缺容量' },{ value:'missing_specs',label:'缺规格' }],
  sortBy:   [{ value:'last_crawled_at',label:'最近爬取' },{ value:'updated_at',label:'更新时间' },{ value:'price',label:'价格' },{ value:'name',label:'名称' }],
} as const;

/**
 * 容量/功率筛选器的底层字段是 `sub_category`（历史字段名复用）。
 * 本函数把 DB 存储值（如 '1度电(≤1kWh)'）映射为下拉里对用户友好的短标签
 * （'≤1kWh'），供「已应用筛选」chip 展示，避免把底层字段名/长营销文案暴露给用户面。
 * 单源取自 FILTER_OPTIONS.capacity，与下拉选项保持一致。
 */
const CAPACITY_VALUE_TO_LABEL: Record<string, string> = {};
for (const item of FILTER_OPTIONS.capacity as readonly any[]) {
  if (Array.isArray((item as any).options)) {
    for (const o of (item as any).options) CAPACITY_VALUE_TO_LABEL[o.value] = o.label;
  } else if (typeof (item as any).value === 'string') {
    CAPACITY_VALUE_TO_LABEL[(item as any).value] = (item as any).label;
  }
}

export function capacityLabel(value: string): string {
  if (!value) return '';
  return CAPACITY_VALUE_TO_LABEL[value] ?? value;
}

export interface FilterOption { value: string; label: string; optgroup?: string; options?: FilterOption[]; }
