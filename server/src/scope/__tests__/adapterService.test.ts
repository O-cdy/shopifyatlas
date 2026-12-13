/**
 * S2 行业适配器契约单测
 *
 * 锁定三条产品级不变量：
 *  1. 无 p 不猜行业（legacy 全库视图无行业身份）
 *  2. 有效 p 返回与数据作用域同一真相源的 adapter（含维度/筛选/图表预设）
 *  3. 显式注册优先于 industry_configs 派生，未知 key 诚实返回 null
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import {
  AdapterScopeRequired,
  adapterContractForScope,
  findAdapterForKey,
} from '../adapterService.js';
import { industryAdapters } from '../industryAdapter.js';
import { ScopeNotFound } from '../queryScope.js';

let db: Database.Database;

beforeEach(() => {
  db = new Database(':memory:');
  db.exec(`
    CREATE TABLE projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, slug TEXT UNIQUE, industry_key TEXT
    );
    CREATE TABLE project_brands (
      project_id INTEGER, brand_id INTEGER, role TEXT, sort_order INTEGER,
      PRIMARY KEY (project_id, brand_id)
    );
    CREATE TABLE industry_configs (
      industry_key TEXT PRIMARY KEY, display_name TEXT, display_columns TEXT,
      filter_fields TEXT, category_map TEXT, spec_schema TEXT, auto_generated INTEGER
    );
    INSERT INTO projects (id, name, slug, industry_key) VALUES
      (1, '便携储能对标', 'portable-power-benchmark', 'portable_power'),
      (2, '机械键盘对标', 'keyboard-benchmark', 'keychron');
    INSERT INTO project_brands (project_id, brand_id, role, sort_order) VALUES
      (1, 1, 'primary', 1), (1, 2, 'competitor', 2),
      (2, 9, 'primary', 1);
    INSERT INTO industry_configs (industry_key, display_name, display_columns, filter_fields, category_map, spec_schema, auto_generated)
      VALUES ('keychron', 'Keychron 行业配置',
        '[{"key":"layout","label":"配列","type":"enum","enumOptions":["75%","87%"]}]',
        '[{"key":"layout","label":"配列","type":"enum","enumOptions":["75%","87%"]}]',
        '{}', '{}', 1);
  `);
  industryAdapters.clear();
});

afterEach(() => { db.close(); industryAdapters.clear(); });

describe('行业适配器契约', () => {
  it('无 p 抛 AdapterScopeRequired（不猜测行业）', () => {
    expect(() => adapterContractForScope('', db)).toThrow(AdapterScopeRequired);
  });

  it('有效 p 返回产品级便携储能 adapter + 作用域元数据', () => {
    const c = adapterContractForScope('portable-power-benchmark', db);
    expect(c.data.key).toBe('portable_power');
    expect(c.data.displayName).toBe('便携储能');
    expect(c.data.dimensions.map(d => d.key)).toContain('capacity_kwh');
    expect(c.data.filterFields.some(f => f.key === 'brand')).toBe(true);
    expect(c.data.chartPresets.length).toBeGreaterThan(0);
    expect(c.scope.projectId).toBe(1);
    expect(c.scope.slug).toBe('portable-power-benchmark');
    // adapter 只在 data 出现一次，scope 不重复携带
    expect('adapter' in c.scope).toBe(false);
  });

  it('非法 p 仍抛 ScopeNotFound（与数据路由一致）', () => {
    expect(() => adapterContractForScope('not-exist', db)).toThrow(ScopeNotFound);
  });

  it('未注册行业由 industry_configs 派生', () => {
    const a = findAdapterForKey('keychron', db);
    expect(a?.displayName).toBe('Keychron 行业配置');
    expect(a?.dimensions[0].label).toBe('配列');
  });

  it('未知 key 返回 null（404 由路由层映射）', () => {
    expect(findAdapterForKey('unknown-industry', db)).toBeNull();
  });
});
