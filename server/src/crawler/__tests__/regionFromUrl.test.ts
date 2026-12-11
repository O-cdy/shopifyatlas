/**
 * 产品 region 归属回归。
 * 根因：Anker 全球域详情页会链到 /de/ /fr/ 等市场，旧实现把产品 region 直接取爬取任务
 * 的种子站 region（US），备份库实测 89 条 EUR/CAD/GBP 产品被标成 US。
 * 修复：归一化时以产品自身 URL 的明确市场信号为准，无信号才回退任务区域。
 */
import { describe, it, expect } from 'vitest';
import { inferRegionFromUrl, inferRegionFromUrlStrict } from '../SiteDiscoverer.js';
import { ProductParser } from '../productParser.js';
import { parsePrice } from '../classification.js';
import { Category, SubCategory, ProductType } from '../types.js';

const fakeCrawler = (currentRegion: string) => ({
  brand: 'anker',
  currentRegion,
  parsePrice,
  classifyCategory: () => Category.ENERGY_STORAGE,
  classifySubCategory: () => SubCategory.UNSPECIFIED,
  extractCapacityKwh: () => 0,
  detectBundleType: () => ProductType.STANDALONE,
});

describe('inferRegionFromUrlStrict — 只认明确市场信号', () => {
  it('裸全球域无信号 → null（不能默认 US，否则会吞掉任务区域）', () => {
    expect(inferRegionFromUrlStrict('https://www.jackery.com/products/x')).toBeNull();
    expect(inferRegionFromUrlStrict('not-a-url')).toBeNull();
  });

  it('全球域路径市场码：/de/ /fr/ /ca-fr/ → DE / FR / CA', () => {
    expect(inferRegionFromUrlStrict('https://www.ankersolix.com/de/products/f1500')).toBe('DE');
    expect(inferRegionFromUrlStrict('https://www.ankersolix.com/fr/products/x')).toBe('FR');
    expect(inferRegionFromUrlStrict('https://www.ankersolix.com/ca-fr/products/x')).toBe('CA');
  });

  it('国家子域 / ccTLD 优先于路径', () => {
    expect(inferRegionFromUrlStrict('https://de.ankersolix.com/products/x')).toBe('DE');
    expect(inferRegionFromUrlStrict('https://bluettipower.ca/fr/products/x')).toBe('CA');
    expect(inferRegionFromUrlStrict('https://us.ecoflow.com/es/products/x')).toBe('US');
  });

  it('宽松版保持既有行为：裸全球域仍兜底 US', () => {
    expect(inferRegionFromUrl('https://www.jackery.com/products/x')).toBe('US');
    expect(inferRegionFromUrl('https://eu.jackery.com/products/x')).toBe('EU');
  });
});

describe('normalizeProduct — region 取产品 URL 而非爬取种子站', () => {
  it('US 任务爬到 /de/ 产品 → region=DE', () => {
    const parser = new ProductParser(fakeCrawler('US') as any);
    const p = parser.normalizeProduct(
      { name: 'F3800', price: '3699', currency: 'EUR' },
      'https://www.ankersolix.com/de/products/a1790-f3800'
    );
    expect(p.region).toBe('DE');
  });

  it('URL 无市场信号 → 回退任务区域', () => {
    const parser = new ProductParser(fakeCrawler('EU') as any);
    const p = parser.normalizeProduct(
      { name: 'X', price: '100', currency: 'EUR' },
      'https://eu.jackery.com/products/x'
    );
    expect(p.region).toBe('EU');
  });
});
