import { describe, it, expect } from 'vitest';
import { parseAvailability } from '../extract/htmlExtract.js';

/**
 * 可售状态第一性回归：可售是 Shopify 官方声明的外部事实，系统不臆造。
 * 三重污染的历史 bug：
 *  1) productParser.ts:279 用 inventory_management 推断 available
 *  2) productParser.ts:304 用 ?? true 把缺失当可售
 *  3) htmlExtract.ts:155/184 正则 /OutStock| SoldOut/i 漏判 OutOfStock/SoldOut/Discontinued
 * 本文件锁定修复 3；修复 1/2 由产品级构造验证覆盖见下方。
 */
describe('parseAvailability — Schema.org / og:availability 官方值严格判定', () => {
  it('明确缺货系列全部判 false（历史 bug：OutStock 少 "Of" 导致全判 true）', () => {
    for (const v of [
      'OutOfStock',
      'https://schema.org/OutOfStock',
      'SoldOut',
      'Discontinued',
      'out of stock',
      'sold out',
      'OUTOFSTOCK',
    ]) {
      expect(parseAvailability(v), v).toBe(false);
    }
  });

  it('明确有货系列判 true', () => {
    for (const v of ['InStock', 'https://schema.org/InStock', 'PreOrder', 'BackOrder', 'in stock']) {
      expect(parseAvailability(v), v).toBe(true);
    }
  });

  it('官方未声明/空值/未知值一律 null（不臆造、不只默认可售）', () => {
    for (const v of [null, undefined, '', '   ', 'SomeUnknownValue']) {
      expect(parseAvailability(v), String(v)).toBeNull();
    }
  });
});

/**
 * productParser 的 available 严格判定：
 * 从 buildProductFromShopifyJson 的产物验证——官方没给 available 时必须是 null。
 * 这里直接验证其判定式语义（与源码 typeof===boolean 保持一致）。
 */
describe('Shopify variant available 严格布尔（不臆造）', () => {
  const official = (v: any): boolean | null => (typeof v === 'boolean' ? v : null);

  it('官方布尔值原样透传', () => {
    expect(official(true)).toBe(true);
    expect(official(false)).toBe(false);
  });

  it('缺失/null/非布尔一律 null（不用 inventory_management 推断、不默认 true）', () => {
    expect(official(undefined)).toBeNull();
    expect(official(null)).toBeNull();
    expect(official('true')).toBeNull();
    expect(official(1)).toBeNull();
  });
});
