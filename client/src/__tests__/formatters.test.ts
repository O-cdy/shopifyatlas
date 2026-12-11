import { describe, it, expect } from 'vitest';
import { formatMoney, formatDate } from '../lib/display';

describe('formatMoney (金额单源格式化)', () => {
  it('正数 → $ + 千分位（四舍五入）', () => {
    expect(formatMoney(1234.6)).toBe('$1,235');
    expect(formatMoney(99)).toBe('$99');
  });

  it('非正 / null / undefined → 默认 --', () => {
    expect(formatMoney(0)).toBe('--');
    expect(formatMoney(-5)).toBe('--');
    expect(formatMoney(null)).toBe('--');
    expect(formatMoney(undefined)).toBe('--');
  });

  it('sign:true 正数加 +，负数/零保持 $x', () => {
    expect(formatMoney(5, { sign: true })).toBe('+$5');
    expect(formatMoney(-5, { sign: true })).toBe('$-5');
    expect(formatMoney(0, { sign: true })).toBe('$0');
  });

  it('empty 覆盖空值语义（PriceCharts 0/null → $0）', () => {
    expect(formatMoney(0, { empty: '$0' })).toBe('$0');
    expect(formatMoney(null, { empty: '$0' })).toBe('$0');
  });
});

describe('formatDate (日期单源格式化)', () => {
  const d = '2024-01-15T08:30:00Z';

  it('空值 → —', () => {
    expect(formatDate(null)).toBe('—');
    expect(formatDate('')).toBe('—');
    expect(formatDate(undefined)).toBe('—');
  });

  it('默认按日期、withTime 含时间、timeOnly 仅时间', () => {
    expect(formatDate(d)).not.toBe('—');
    expect(formatDate(d, { withTime: true })).not.toBe('—');
    expect(formatDate(d, { timeOnly: true })).not.toBe('—');
    // 三者不应相等（含时间 vs 仅日期）
    expect(formatDate(d, { withTime: true })).not.toBe(formatDate(d));
  });

  it('接受 Date 实例', () => {
    expect(formatDate(new Date(d))).not.toBe('—');
  });
});
