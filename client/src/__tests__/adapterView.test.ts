/**
 * S2 L5 纯映射层单测：新增行业时组件无需改代码。
 */
import { describe, it, expect } from 'vitest';
import type { DimensionDef } from '@cia/shared';
import type { Product } from '../services/types';
import {
  adapterDimensionsToDisplayColumns,
  buildPresetSeries,
  getAdapterFieldValue,
  readScopeParam,
  splitAdapterFilterFields,
} from '../lib/adapterView';

const dims: DimensionDef[] = [
  { key: 'capacity_kwh', label: '容量', type: 'number', unit: 'kWh' },
  { key: 'spec_type', label: '规格', type: 'enum', enumOptions: ['美规', '欧规'] },
  { key: 'note', label: '备注', type: 'string' },
];

function product(over: Partial<Product>): Product {
  return {
    id: 1, brand_id: 1, name: 'A', url: null, category: '储能', sub_category: '',
    capacity_kwh: null, power_watt: null, type: '单品', price: null, original_price: null,
    currency: 'USD', specs: null, description: null, image_urls: [], seo_keywords: [], blogs: [],
    is_bundle: false, created_at: '', updated_at: '', ...over,
  } as Product;
}

describe('adapterView — 作用域与维度映射', () => {
  it('readScopeParam 严格 opt-in', () => {
    expect(readScopeParam('')).toBeNull();
    expect(readScopeParam('?region=US')).toBeNull();
    expect(readScopeParam('?region=US&p=portable-power-benchmark')).toBe('portable-power-benchmark');
  });

  it('dimensions 映射为表格列，string 对齐 UI 的 text 类型', () => {
    const cols = adapterDimensionsToDisplayColumns(dims);
    expect(cols.map(c => c.key)).toEqual(['capacity_kwh', 'spec_type', 'note']);
    expect(cols[0].unit).toBe('kWh');
    expect(cols[1].enumOptions).toEqual(['美规', '欧规']);
    expect(cols[2].type).toBe('text');
  });

  it('filterFields 拆成服务端核心字段 + 客户端行业字段', () => {
    const view = splitAdapterFilterFields([
      { key: 'brand', label: '品牌', type: 'enum' },
      { key: 'region', label: '区域', type: 'enum', enumOptions: ['US', 'DE'] },
      { key: 'capacity_kwh', label: '容量', type: 'number', unit: 'kWh' },
    ]);
    expect(view.core.map(f => f.key)).toEqual(['brand', 'region']);
    expect(view.core[0].options.length).toBeGreaterThan(0); // 核心字段由 constants 兜底
    expect(view.core[1].options).toEqual([{ value: 'US', label: 'US' }, { value: 'DE', label: 'DE' }]);
    expect(view.dynamic.map(f => f.key)).toEqual(['capacity_kwh']);
  });

  it('chartPreset 按 x 维度聚合 y 指标，跳过无值样本', () => {
    const products = [
      product({ capacity_kwh: 1, price: 100 }),
      product({ id: 2, capacity_kwh: 1, price: 200 }),
      product({ id: 3, capacity_kwh: 2, price: null }),
      product({ id: 4, specs: { capacity_kwh: 2 }, price: 300 }),
    ];
    const series = buildPresetSeries(products, { xKey: 'capacity_kwh', yKey: 'price' }, dims);
    expect(series).toHaveLength(2);
    expect(series[0]).toMatchObject({ key: '1', avg: 150, count: 2 });
    expect(series[0].label).toContain('容量');
    expect(series[1]).toMatchObject({ key: '2', avg: 300, count: 1 });
  });
});

describe('adapterView — Shopify 标签词法（第二个行业热插拔）', () => {
  const kb = product({
    price: 100,
    specs: {
      product_type: 'Keycaps',
      tags: ['Accessory', 'KeycapLayoutSupport:75%', 'KeycapMaterial:Dye-Sub PBT'],
    },
  });

  it('tags.<Prefix> 从 specs.tags 提取结构化标签值', () => {
    expect(getAdapterFieldValue(kb, 'tags.KeycapLayoutSupport')).toBe('75%');
    expect(getAdapterFieldValue(kb, 'tags.KeycapMaterial')).toBe('Dye-Sub PBT');
    expect(getAdapterFieldValue(kb, 'tags.Connectivity')).toBeNull();
  });

  it('顶层字段优先，power 行业旧字段不受标签词法影响', () => {
    expect(getAdapterFieldValue(product({ capacity_kwh: 2, specs: { capacity_kwh: 9 } }), 'capacity_kwh')).toBe(2);
  });

  it('键盘维度可直接驱动图表聚合，无需改组件', () => {
    const dimsKb: DimensionDef[] = [{ key: 'tags.KeycapLayoutSupport', label: '配列兼容', type: 'enum' }];
    const products = [
      kb,
      product({ id: 2, price: 200, specs: { tags: ['KeycapLayoutSupport:75%'] } }),
      product({ id: 3, price: 80, specs: { tags: ['KeycapLayoutSupport:65%'] } }),
    ];
    const series = buildPresetSeries(products, { xKey: 'tags.KeycapLayoutSupport', yKey: 'price' }, dimsKb);
    expect(series.map(s => s.key).sort()).toEqual(['65%', '75%']);
    expect(series.find(s => s.key === '75%')).toMatchObject({ avg: 150, count: 2 });
  });
});
