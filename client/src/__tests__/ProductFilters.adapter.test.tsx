// @vitest-environment jsdom
/**
 * S2 — ProductFilters 由 IndustryAdapter 驱动时的渲染守卫。
 * 无 adapter 时仍走原 FILTER_OPTIONS（由 ProductTable.dynamic.test.tsx 间接锁定）。
 */
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ProductFilters } from '../components/products/ProductFilters';
import type { AdapterFilterField } from '../lib/adapterView';

const baseProps = {
  filters: {
    search: '', brand: '', category: '', sub_category: '', type: '',
    quality: '', sortBy: 'last_crawled_at', sortOrder: 'DESC', region: '',
  },
  paginationTotal: 10,
  hasActiveFilters: false,
  onSearchChange: () => {},
  onSearchEnter: () => {},
  onFilterChange: () => {},
  onReset: () => {},
};

const adapterFields: AdapterFilterField[] = [
  { key: 'brand', label: '品牌(适配器)', type: 'enum', options: [{ value: 'Keychron', label: 'Keychron' }] },
];

describe('ProductFilters — adapter 驱动', () => {
  it('渲染 adapter 核心字段，不再输出硬编码储能筛选行', () => {
    render(<ProductFilters {...baseProps} adapterFilterFields={adapterFields} />);
    expect(screen.getByText('品牌(适配器)')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Keychron' })).toBeInTheDocument();
    expect(screen.queryByText('容量/功率')).not.toBeInTheDocument();
  });

  it('核心字段与行业字段的变更分别走服务端筛选 / 客户端 spec 筛选回调', () => {
    const onFilterChange = vi.fn();
    const onDynamicFilterChange = vi.fn();
    render(
      <ProductFilters
        {...baseProps}
        adapterFilterFields={adapterFields}
        dynamicFilterFields={[{ key: 'layout', label: '配列', type: 'enum', enumOptions: ['75%'] }]}
        dynamicFilterValues={{}}
        onFilterChange={onFilterChange}
        onDynamicFilterChange={onDynamicFilterChange}
      />,
    );
    const selects = screen.getAllByRole('combobox');
    // 第一个是 adapter 核心品牌，第二个是动态配列
    fireEvent.change(selects[0], { target: { value: 'Keychron' } });
    fireEvent.change(selects[1], { target: { value: '75%' } });
    expect(onFilterChange).toHaveBeenCalledWith('brand', 'Keychron');
    expect(onDynamicFilterChange).toHaveBeenCalledWith('layout', '75%');
  });
});
