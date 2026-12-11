/**
 * 跨品牌价格对标口径（同币种可比价）回归。
 * 根因：竞品站同时存在 USD/EUR/GBP/CAD/AUD 标价，直接 AVG(price) 会把不同币种混算。
 * 读路径 / 写路径 / 分析路径必须共用 comparablePriceSql，不得各自手写 price>0。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import { comparablePriceSql, pricedSql } from '../comparablePrice.js';

let db: Database.Database;

beforeEach(() => {
  db = new Database(':memory:');
  db.exec(`CREATE TABLE products (id INTEGER PRIMARY KEY, price REAL, currency TEXT, is_active INTEGER DEFAULT 1)`);
});

afterEach(() => db.close());

const seed = () => {
  const ins = db.prepare('INSERT INTO products (price, currency) VALUES (?,?)');
  ins.run(1000, 'USD');
  ins.run(2000, 'USD');
  ins.run(669, 'EUR');
  ins.run(3000, 'CAD');
  ins.run(999999, 'USD');  // 哨兵占位
  ins.run(0, 'USD');       // 免费赠品
};

describe('comparablePriceSql — 同币种可比价', () => {
  it('只保留基准币种的真实价', () => {
    seed();
    const rows = db.prepare(`SELECT p.price FROM products p WHERE p.is_active=1 AND ${comparablePriceSql('p')}`).all() as any[];
    expect(rows.map((r) => r.price)).toEqual([1000, 2000]);
  });

  it('消除混算：AVG 返回 USD 样本均价而非跨币种均价', () => {
    seed();
    const comparable = db.prepare(`SELECT AVG(p.price) a FROM products p WHERE ${comparablePriceSql('p')}`).get() as any;
    const mixed = db.prepare('SELECT AVG(p.price) a FROM products p WHERE p.price>0 AND p.price<999999').get() as any;
    expect(comparable.a).toBe(1500);
    expect(mixed.a).not.toBe(1500);
  });

  it('支持自定义表别名', () => {
    seed();
    const rows = db.prepare(`SELECT p.price FROM products p WHERE ${comparablePriceSql('p')}`).all() as any[];
    expect(rows).toHaveLength(2);
    expect(comparablePriceSql('x')).toContain("x.currency = 'USD'");
  });
});

describe('pricedSql — 有价占比口径', () => {
  it('排除哨兵与 0，但不限制币种', () => {
    seed();
    const rows = db.prepare(`SELECT p.price FROM products p WHERE ${pricedSql('p')}`).all() as any[];
    expect(rows.map((r) => r.price).sort((a: number, b: number) => a - b)).toEqual([669, 1000, 2000, 3000]);
  });
});
