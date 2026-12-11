// @vitest-environment jsdom
/**
 * G4 — ProductTable 动态/默认渲染组件测试
 *
 * 锁定两条路径，避免回归：
 *  - 默认（无 displayColumns）：渲染便携储能硬编码表头（功率/容量/容量段/类型/规格），且不应出现动态列。
 *  - 动态（传 displayColumns）：渲染动态行业列，且便携储能专用中段（功率/容量/容量段）应被替换掉；
 *    展开品牌后，specs 中的参数字段按类型/单位渲染。
 */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ProductTable } from '../components/products/ProductTable';
import type { Product, DisplayColumn } from '../services/types';

const noop = () => {};

function makeProduct(over: Partial<Product> = {}): Product {
  return {
    id: 1, brand_id: 1, brand_name: 'Bluetti', name: 'AC180', url: 'https://x/',
    category: '储能', sub_category: '1-2度电(1-2kWh)', capacity_kwh: 1.152,
    power_watt: 1800, type: '单品', region: 'US', spec_type: '美规',
    price: 999, original_price: null, currency: 'USD',
    specs: { weight: '12.5', color: 'Black' }, description: null,
    image_urls: [], seo_keywords: [], blogs: [], is_bundle: false,
    created_at: '', updated_at: '',
    ...over,
  } as Product;
}

const baseProps = {
  expandedBrands: new Set<number>([1]),
  selectedIds: new Set<number>(),
  saveStatus: {} as Record<number, any>,
  reviewedIds: [],
  total: 1,
  batchDeleting: false,
  onToggleBrand: noop, onToggleSelectGroup: noop, onToggleSelect: noop,
  onSaveField: noop, onOpenSource: noop, onDeleteProduct: noop,
  onBatchDelete: noop, onExport: noop, onClearSelection: noop, onToggleReviewed: noop,
};

describe('ProductTable — 默认便携储能表（零变化）', () => {
  it('渲染硬编码中段表头，且不出现动态列', () => {
    const groups = { 1: { brandName: 'Bluetti', items: [makeProduct()] } };
    render(<ProductTable {...baseProps} groups={groups} />);
    // 默认中段
    expect(screen.getByText('功率')).toBeInTheDocument();
    expect(screen.getByText('容量')).toBeInTheDocument();
    expect(screen.getByText('容量段')).toBeInTheDocument();
    expect(screen.getByText('类型')).toBeInTheDocument();
    expect(screen.getByText('规格')).toBeInTheDocument();
    // 不应出现动态列
    expect(screen.queryByText('重量')).not.toBeInTheDocument();
    expect(screen.queryByText('颜色')).not.toBeInTheDocument();
  });

  it('展开品牌后渲染产品行与内联单元格', () => {
    const groups = { 1: { brandName: 'Bluetti', items: [makeProduct()] } };
    render(<ProductTable {...baseProps} groups={groups} />);
    // 容量按 kwh→kWh 渲染（formatCapacity 保留 1 位小数）
    expect(screen.getByText('1.2Wh')).toBeInTheDocument();
    // 功率带 W 单位
    expect(screen.getByText('1800W')).toBeInTheDocument();
  });
});

describe('ProductTable — 动态行业列（G4）', () => {
  const dynamicCols: DisplayColumn[] = [
    { key: 'weight', label: '重量', type: 'number', unit: 'kg' },
    { key: 'color', label: '颜色', type: 'enum' },
  ];

  it('替换便携中段为动态列，且 specs 字段按类型/单位渲染', () => {
    const groups = { 1: { brandName: 'PetCo', items: [makeProduct({ specs: { weight: '12.5', color: 'Black' } })] } };
    render(<ProductTable {...baseProps} groups={groups} displayColumns={dynamicCols} />);
    // 动态列出现
    expect(screen.getByText('重量')).toBeInTheDocument();
    expect(screen.getByText('颜色')).toBeInTheDocument();
    // 便携专用中段被替换（不应再出现）
    expect(screen.queryByText('功率')).not.toBeInTheDocument();
    expect(screen.queryByText('容量段')).not.toBeInTheDocument();
    // 数值列按单位渲染（kWh→kWh 映射）
    expect(screen.getByText('12.5 kg')).toBeInTheDocument();
    // 枚举列渲染为徽章
    expect(screen.getByText('Black')).toBeInTheDocument();
  });

  it('固定核心列（选择/图/名称/类型/质量/区域/价格/操作）始终保留', () => {
    const groups = { 1: { brandName: 'PetCo', items: [makeProduct()] } };
    const { container } = render(<ProductTable {...baseProps} groups={groups} displayColumns={dynamicCols} />);
    const table = container.querySelector('table')!;
    const headText = table.querySelector('thead')!.textContent || '';
    // 动态模式下固定列仍在
    expect(headText).toContain('产品名称');
    expect(headText).toContain('类型');
    expect(headText).toContain('质量');
    expect(headText).toContain('区域');
    expect(headText).toContain('价格');
    expect(headText).toContain('操作');
  });
});
