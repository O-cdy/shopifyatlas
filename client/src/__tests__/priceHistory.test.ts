import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ProductRepository } from '../../../server/src/database/repositories/ProductRepository';
import { getDb, initializeDatabase, closeDb } from '../../../server/src/database/db';
import { ProductType, Category, SubCategory } from '../../../server/src/crawler/types';
import fs from 'fs';
import os from 'os';
import path from 'path';

const tmp = path.join(os.tmpdir(), `ph-test-${Date.now()}.db`);
// 必须在首次 getDb() 之前设置，使单例指向临时库（不污染真实 intelligence.db）
process.env.DATABASE_PATH = tmp;

function seed(name: string, price: number) {
  return ProductRepository.upsert({
    brandId: 1,
    name,
    url: `https://example.com/${name}`,
    category: Category.ENERGY_STORAGE,
    subCategory: SubCategory.KWH_1,
    capacityKwh: 1,
    type: ProductType.STANDALONE,
    price,
    currency: 'USD',
    specs: {},
    description: '',
    images: [],
    seoKeywords: [],
    blogs: [],
  });
}

function pricesOf(productId: number): number[] {
  return getDb()
    .prepare('SELECT price FROM price_history WHERE product_id = ? ORDER BY id ASC')
    .all(productId)
    .map((r: any) => r.price);
}

beforeAll(() => {
  initializeDatabase(); // 建表 + 种入 brands（brand_id=1 即 Bluetti）
});

afterAll(() => {
  closeDb();
  for (const suf of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(tmp + suf); } catch { /* ignore */ }
  }
});

describe('price_history 长期沉淀', () => {
  it('首次写入即记录一条价格历史', () => {
    const p = seed('PH-A', 100);
    expect(pricesOf(p.id)).toEqual([100]);
  });

  it('同价时不重复记录（避免刷屏）', () => {
    const p = seed('PH-B', 100);
    const before = (getDb().prepare('SELECT COUNT(*) c FROM price_history WHERE product_id = ?').get(p.id) as { c: number }).c;
    ProductRepository.recordPriceHistory(p.id, 100, 'USD', 'https://example.com/PH-B');
    const after = (getDb().prepare('SELECT COUNT(*) c FROM price_history WHERE product_id = ?').get(p.id) as { c: number }).c;
    expect(after).toBe(before);
  });

  it('价格变化记录新的历史点', () => {
    const p = seed('PH-C', 100);
    ProductRepository.recordPriceHistory(p.id, 80, 'USD', 'https://example.com/PH-C');
    expect(pricesOf(p.id)).toEqual([100, 80]);
  });

  it('bulkInsert 冲突时保留 product.id 并追加历史', () => {
    const p = seed('PH-D', 100);
    const oldId = p.id;
    ProductRepository.bulkInsert([
      {
        brandId: 1,
        name: 'PH-D-renamed',
        url: 'https://example.com/PH-D',
        category: Category.ENERGY_STORAGE,
        subCategory: SubCategory.KWH_1,
        capacityKwh: 1,
        type: ProductType.STANDALONE,
        price: 90,
        currency: 'USD',
        specs: {},
        description: '',
        images: [],
        seoKeywords: [],
        blogs: [],
      },
    ]);
    const cur = getDb().prepare('SELECT id FROM products WHERE url = ?').get('https://example.com/PH-D') as { id: number };
    expect(cur.id).toBe(oldId); // id 稳定性：REPLACE→UPSERT 的关键修正
    expect(pricesOf(oldId)).toEqual([100, 90]);
  });

  it('backfill 对已有历史的产品不重复插入', () => {
    const r = ProductRepository.backfillPriceHistory();
    expect(r.inserted).toBe(0);
  });
});
