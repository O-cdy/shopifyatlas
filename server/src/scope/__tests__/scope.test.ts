/**
 * S1 作用域层单测（QueryScope + IndustryAdapter）
 *
 * 守卫四条产品级不变量：
 *  1. 向后兼容铁律：无 p / 空 p → legacy 全库视图（不隐藏 Keychron 未归属品牌）
 *  2. 有效 p → 收窄到项目品牌集 + 主品牌 + 行业适配器
 *  3. 非法 p → 抛 ScopeNotFound（绝不静默退回全库，防隔离泄漏）
 *  4. 热插拔：显式注册的 adapter 优先于 industry_configs 派生
 *
 * 用 :memory: DB 注入，零副作用于活库。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import {
  resolveScope,
  unscopedScope,
  brandScopeClause,
  projectScopeClause,
  ScopeNotFound,
  isScopeNotFound,
} from '../queryScope.js';
import { fromIndustryConfig, minimalAdapter, industryAdapters } from '../industryAdapter.js';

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
      (1, 1, 'primary', 1), (1, 2, 'competitor', 2), (1, 3, 'competitor', 3), (1, 4, 'competitor', 4),
      (2, 9, 'primary', 1);
    INSERT INTO industry_configs (industry_key, display_name, display_columns, filter_fields, category_map, spec_schema, auto_generated)
      VALUES ('portable_power', '便携储能',
        '[{"key":"capacity_kwh","label":"容量(kWh)","type":"number","unit":"kwh"}]',
        '[{"key":"region","label":"区域","type":"enum","enumOptions":["US","EU"]}]',
        '{}', '{}', 0);
  `);
  industryAdapters.clear();
});

afterEach(() => { db.close(); industryAdapters.clear(); });

describe('向后兼容铁律（无 p = 全库）', () => {
  it('undefined / 空串 p 都返回 unscoped', () => {
    for (const p of [undefined, '', '   ']) {
      const s = resolveScope(p, db);
      expect(s.scoped).toBe(false);
      expect(s.brandIds).toEqual([]);
      expect(s.adapter).toBeNull();
    }
  });

  it('unscopedScope 的 SQL 片段为空（不改变旧查询行为）', () => {
    expect(brandScopeClause(unscopedScope())).toEqual({ sql: '', params: [] });
    expect(projectScopeClause(unscopedScope(), 'r')).toEqual({ sql: '', params: [] });
  });
});

describe('有效 p 解析', () => {
  it('按 slug 解析到项目品牌集 + 主品牌', () => {
    const s = resolveScope('portable-power-benchmark', db);
    expect(s.scoped).toBe(true);
    expect(s.projectId).toBe(1);
    expect(s.brandIds).toEqual([1, 2, 3, 4]);
    expect(s.primaryBrandId).toBe(1);
  });

  it('按数字 id 解析（双通道）', () => {
    expect(resolveScope('1', db).projectId).toBe(1);
    expect(resolveScope('2', db).slug).toBe('keyboard-benchmark');
  });

  it('scoped 的品牌 SQL 片段参数化且完整', () => {
    const clause = brandScopeClause(resolveScope('keyboard-benchmark', db));
    expect(clause.sql).toBe(' AND p.brand_id IN (?)');
    expect(clause.params).toEqual([9]);
  });

  it('项目事实表按 project_id 过滤（别名可配）', () => {
    const clause = projectScopeClause(resolveScope('1', db), 'r');
    expect(clause.sql).toBe(' AND r.project_id = ?');
    expect(clause.params).toEqual([1]);
  });

  it('空项目（无品牌）返回 AND 1=0，诚实显示空而非伪装全库', () => {
    db.prepare('INSERT INTO projects (id,name,slug,industry_key) VALUES (3,?,?,?)').run('空项目', 'empty', 'portable_power');
    const s = resolveScope('empty', db);
    expect(s.brandIds).toEqual([]);
    expect(brandScopeClause(s)).toEqual({ sql: ' AND 1=0', params: [] });
  });
});

describe('非法 p 防泄漏', () => {
  it('不存在的 slug 抛 ScopeNotFound', () => {
    expect(() => resolveScope('no-such-project', db)).toThrow(ScopeNotFound);
  });

  it('isScopeNotFound 判据可用于路由 400 转换', () => {
    try { resolveScope('missing', db); } catch (e) { expect(isScopeNotFound(e)).toBe(true); }
  });
});

describe('行业适配器热插拔（L2）', () => {
  it('派生：从 industry_configs 得到维度/筛选/主指标', () => {
    const s = resolveScope('portable-power-benchmark', db);
    expect(s.adapter).not.toBeNull();
    expect(s.adapter!.key).toBe('portable_power');
    expect(s.adapter!.dimensions[0].key).toBe('capacity_kwh');
    expect(s.adapter!.primaryMetric).toBe('capacity_kwh');
    expect(s.adapter!.filterFields[0].enumOptions).toEqual(['US', 'EU']);
  });

  it('无行业配置时降级为最小适配器，不抛异常', () => {
    const s = resolveScope('keyboard-benchmark', db);
    expect(s.adapter!.key).toBe('keychron');
    expect(s.adapter!.dimensions).toEqual([]);
    expect(s.adapter!.primaryMetric).toBe('price');
  });

  it('显式注册优先于派生（热插拔核心承诺）', () => {
    industryAdapters.register({
      ...minimalAdapter('portable_power'),
      displayName: '自定义储能',
      primaryMetric: 'power_watt',
    });
    const s = resolveScope('portable-power-benchmark', db);
    expect(s.adapter!.displayName).toBe('自定义储能');
    expect(s.adapter!.primaryMetric).toBe('power_watt');
  });

  it('fromIndustryConfig 对坏 JSON 容错，不抛', () => {
    const a = fromIndustryConfig({ industry_key: 'x', display_columns: 'not json{{{', filter_fields: null });
    expect(a.dimensions).toEqual([]);
    expect(a.primaryMetric).toBe('price');
  });
});
