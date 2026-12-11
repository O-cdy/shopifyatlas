import { describe, it, expect } from 'vitest';
import { capacityLabel } from '../components/products/constants';

describe('capacityLabel (容量/功率 chip 文案映射)', () => {
  it('把 DB 存储值映射为下拉短标签', () => {
    expect(capacityLabel('1度电(≤1kWh)')).toBe('≤1kWh');
    expect(capacityLabel('1-2度电(1-2kWh)')).toBe('1~2kWh');
    expect(capacityLabel('3度电+(≥3kWh)')).toBe('≥3kWh');
    expect(capacityLabel('100W以下(<100W)')).toBe('<100W');
    expect(capacityLabel('100W-200W')).toBe('100~200W');
    expect(capacityLabel('200W-400W')).toBe('200~400W');
    expect(capacityLabel('400W+(>400W)')).toBe('≥400W');
  });

  it('未知值回退为原值（防止误清空文案）', () => {
    expect(capacityLabel('未知段')).toBe('未知段');
  });

  it('空值返回空串（chip 不渲染该条件）', () => {
    expect(capacityLabel('')).toBe('');
  });
});
