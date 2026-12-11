/**
 * 品牌身份单源 —— 根治回归测试（迁移 023）
 *
 * 锁死：brand_key 是 brands 表一等字段；name 可变、key 稳定。
 * 此前 3 套静态映射（CANON / KNOWN_BRAND_KEYS / getBrandDisplayName 内联表）
 * 在改名时会漂移（实测 'Anker SOLIX 2026' → 'anker solix 2026'）。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import Database from 'better-sqlite3';

// mock getDb：brandKeys 只读 brands 表，内存库足够
const mockDb = vi.hoisted(() => ({ current: null as Database.Database | null }));
vi.mock('../db.js', () => ({ getDb: () => mockDb.current }));

import {
  toExecBrandKey, dispName, getRuntimeBrandKeys, invalidateBrandIdentity,
} from '../../services/brandKeys.js';

function makeBrands(rows: Array<{ id: number; name: string; key: string; comp: number }>) {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE brands (id INTEGER PRIMARY KEY, name TEXT, brand_key TEXT, is_competitor INTEGER, sort_order INTEGER)');
  const ins = db.prepare('INSERT INTO brands VALUES (?,?,?,?,?)');
  rows.forEach((r, i) => ins.run(r.id, r.name, r.key, r.comp, i));
  return db;
}

const SEED = [
  { id: 1, name: 'Bluetti', key: 'bluetti', comp: 0 },
  { id: 2, name: 'Jackery', key: 'jackery', comp: 1 },
  { id: 3, name: 'EcoFlow', key: 'ecoflow', comp: 1 },
  { id: 4, name: 'Anker Solix', key: 'anker', comp: 1 },
];

beforeEach(() => {
  mockDb.current = makeBrands(SEED);
  invalidateBrandIdentity();
});

describe('品牌身份单源（brands.brand_key）', () => {
  it('展示名 → 稳定 key（含 Anker 特殊映射）', () => {
    expect(toExecBrandKey('Anker Solix')).toBe('anker');
    expect(toExecBrandKey('EcoFlow')).toBe('ecoflow');
    expect(dispName('anker')).toBe('Anker Solix');
  });

  it('trim 消除空格漂移（旧代码 " Bluetti " → " bluetti "）', () => {
    expect(toExecBrandKey(' Bluetti ')).toBe('bluetti');
    expect(toExecBrandKey('  Anker Solix  ')).toBe('anker');
  });

  it('改名后 key 稳定、展示名更新（根治核心）', () => {
    expect(toExecBrandKey('Anker Solix')).toBe('anker');
    mockDb.current!.prepare('UPDATE brands SET name=? WHERE id=4').run('Anker SOLIX 2026');
    invalidateBrandIdentity();
    expect(toExecBrandKey('Anker SOLIX 2026')).toBe('anker'); // key 不变
    expect(dispName('anker')).toBe('Anker SOLIX 2026');       // 展示名更新
  });

  it('新增品牌走 slugify，无需改代码', () => {
    mockDb.current!.prepare('INSERT INTO brands VALUES (?,?,?,?,?)').run(5, 'NewBrand', 'newbrand', 1, 4);
    invalidateBrandIdentity();
    expect(toExecBrandKey('NewBrand')).toBe('newbrand');
    expect(getRuntimeBrandKeys()).toContain('newbrand');
  });

  it('未知品牌不静默丢弃，生成 slug（保留旧语义）', () => {
    expect(toExecBrandKey('Brand X')).toBe('brand-x');
  });

  it('存量 brand_key=NULL 行用 name-slug 兜底，dispName 不大小写漂移（scope mismatch 根治）', () => {
    mockDb.current!.prepare('INSERT INTO brands VALUES (?,?,?,?,?)').run(9, 'Keychron', null, 1, 5);
    invalidateBrandIdentity();
    // 兜底键 = keychron；展示名恒为 DB 的 Keychron，两侧归一后相等
    expect(toExecBrandKey('keychron')).toBe('keychron');
    expect(toExecBrandKey('Keychron')).toBe('keychron');
    expect(dispName('keychron')).toBe('Keychron');
    expect(dispName('Keychron')).toBe('Keychron');
  });
});
