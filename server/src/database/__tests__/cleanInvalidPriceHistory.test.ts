/**
 * 022 · 清理 price_history 中 price=0/NULL 的无效记录
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';

const MIGRATION_022 = path.resolve(
  __dirname,
  '../../../src/database/migrations/022_clean_invalid_price_history.sql'
);

let db: Database.Database;

const makeDb = () => {
  const d = new Database(':memory:');
  d.exec(`
    CREATE TABLE products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      brand_id INTEGER NOT NULL,
      name TEXT
    );
    CREATE TABLE price_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      price REAL,
      currency TEXT,
      crawled_at TEXT
    );
  `);
  return d;
};

const insertProduct = (brand_id = 1, name = 'x') =>
  db.prepare('INSERT INTO products (brand_id, name) VALUES (?,?)').run(brand_id, name).lastInsertRowid as number;

const insertPrice = (product_id: number, price: number | null, currency = 'USD') =>
  db.prepare('INSERT INTO price_history (product_id, price, currency, crawled_at) VALUES (?,?,?,?)')
    .run(product_id, price, currency, '2026-08-31').lastInsertRowid as number;

const countAll = () => db.prepare('SELECT count(*) c FROM price_history').get().c as number;
const countInvalid = () => db.prepare('SELECT count(*) c FROM price_history WHERE price IS NULL OR price = 0').get().c as number;

beforeEach(() => { db = makeDb(); });
afterEach(() => { db.close(); });

describe('迁移 022 —— 清理无效 price_history', () => {
  const run022 = () => db.exec(fs.readFileSync(MIGRATION_022, 'utf8'));

  it('删除 price=0 的记录', () => {
    const pid = insertProduct();
    insertPrice(pid, 0);
    insertPrice(pid, 199.99);
    expect(countInvalid()).toBe(1);
    run022();
    expect(countAll()).toBe(1);
    expect(countInvalid()).toBe(0);
  });

  it('删除 price=NULL 的记录', () => {
    const pid = insertProduct();
    insertPrice(pid, null);
    insertPrice(pid, 299.99);
    expect(countInvalid()).toBe(1);
    run022();
    expect(countAll()).toBe(1);
    expect(countInvalid()).toBe(0);
  });

  it('保留 price>0 的有效记录', () => {
    const pid = insertProduct();
    const validId = insertPrice(pid, 399.99);
    insertPrice(pid, 0);
    run022();
    const remaining = db.prepare('SELECT id FROM price_history').all() as Array<{ id: number }>;
    expect(remaining).toHaveLength(1);
    expect(remaining[0].id).toBe(validId);
  });

  it('幂等：连续执行结果不变', () => {
    const pid = insertProduct();
    insertPrice(pid, 0);
    insertPrice(pid, null);
    run022();
    const once = countAll();
    run022();
    expect(countAll()).toBe(once);
  });
});
