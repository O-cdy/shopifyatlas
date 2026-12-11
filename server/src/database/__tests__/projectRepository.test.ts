/**
 * 项目仓储单测（P1 迁移 025）
 *
 * 覆盖：projects CRUD + project_brands 绑定 + 未归属品牌池 + primary 唯一守卫。
 * 沿用 brandIdentity.test.ts 模式：:memory: DB + mock getDb。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import Database from 'better-sqlite3';

const mockDb = vi.hoisted(() => ({ current: null as Database.Database | null }));
vi.mock('../db.js', () => ({ getDb: () => mockDb.current }));

import { ProjectRepository } from '../repositories/ProjectRepository.js';

function seedDb() {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL, slug TEXT UNIQUE NOT NULL,
      industry_key TEXT NOT NULL,
      description TEXT,
      created_at TEXT DEFAULT (datetime('now','localtime')),
      updated_at TEXT DEFAULT (datetime('now','localtime'))
    );
    CREATE TABLE brands (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL, brand_key TEXT, website TEXT,
      is_competitor INTEGER DEFAULT 1, sort_order INTEGER DEFAULT 0
    );
    CREATE TABLE project_brands (
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      brand_id INTEGER NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'competitor',
      sort_order INTEGER DEFAULT 0,
      PRIMARY KEY (project_id, brand_id)
    );
    CREATE TABLE industry_configs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      industry_key TEXT UNIQUE NOT NULL,
      display_name TEXT NOT NULL,
      display_columns TEXT DEFAULT '[]',
      filter_fields TEXT DEFAULT '[]',
      category_map TEXT DEFAULT '{}',
      spec_schema TEXT DEFAULT '{}',
      auto_generated INTEGER DEFAULT 1
    );
    CREATE TABLE crawl_tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT, status TEXT, brands TEXT, project_id INTEGER REFERENCES projects(id));
    CREATE TABLE analysis_results (id INTEGER PRIMARY KEY AUTOINCREMENT, matrix TEXT, project_id INTEGER REFERENCES projects(id));
    CREATE TABLE reports (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, format TEXT, file_path TEXT, project_id INTEGER REFERENCES projects(id));
    CREATE TABLE daily_stats_snapshot (id INTEGER PRIMARY KEY AUTOINCREMENT, snapshot_date TEXT, project_id INTEGER REFERENCES projects(id));
    INSERT INTO industry_configs (industry_key, display_name) VALUES ('portable_power','便携储能'), ('mechanical_keyboard','机械键盘');
  `);
  db.prepare("INSERT INTO projects (name, slug, industry_key, description) VALUES ('便携储能对标','portable-power-benchmark','portable_power','默认项目')").run();
  db.prepare("INSERT INTO brands (id, name, brand_key, website, is_competitor, sort_order) VALUES (1,'Bluetti','bluetti','https://bluetti.com',0,1),(2,'Jackery','jackery','https://jackery.com',1,2),(3,'EcoFlow','ecoflow','https://ecoflow.com',1,3),(9,'Keychron','keychron','https://keychron.com',1,5)").run();
  db.prepare("INSERT INTO project_brands (project_id, brand_id, role, sort_order) VALUES (1,1,'primary',1),(1,2,'competitor',2),(1,3,'competitor',3)").run();
  return db;
}

beforeEach(() => { mockDb.current = seedDb(); });

describe('ProjectRepository CRUD', () => {
  it('list 返回全部项目', () => {
    const list = ProjectRepository.list();
    expect(list.length).toBe(1);
    expect(list[0].slug).toBe('portable-power-benchmark');
  });

  it('getById 返回项目详情', () => {
    const p = ProjectRepository.getById(1)!;
    expect(p.name).toBe('便携储能对标');
    expect(p.industry_key).toBe('portable_power');
  });

  it('getBySlug 查项目', () => {
    const p = ProjectRepository.getBySlug('portable-power-benchmark')!;
    expect(p.id).toBe(1);
  });

  it('create 新建项目，slug 自动派生', () => {
    const { project, created } = ProjectRepository.create({ name: 'Mechanical Keyboard Benchmark', industry_key: 'mechanical_keyboard' });
    expect(created).toBe(true);
    expect(project.slug).toBe('mechanical-keyboard-benchmark');
    expect(project.industry_key).toBe('mechanical_keyboard');
    expect(ProjectRepository.list().length).toBe(2);
  });

it('create 重名项目返回已有（不重复）', () => {
    // 纯中文名 slug 自动派生为空 → 显式传 slug
    const { created } = ProjectRepository.create({ name: '便携储能对标', industry_key: 'portable_power', slug: 'portable-power-benchmark' });
    expect(created).toBe(false);
    expect(ProjectRepository.list().length).toBe(1);
  });

  it('create 行业键不存在时报错', () => {
    expect(() => ProjectRepository.create({ name: 'X', industry_key: 'nonexistent' })).toThrow('不存在');
  });

  it('update 编辑项目名与行业', () => {
    const updated = ProjectRepository.update(1, { name: '储能对标 v2', industry_key: 'portable_power' });
    expect(updated.name).toBe('储能对标 v2');
    expect(updated.slug).toBe('v2'); // slug 跟随 name 更新
  });

  it('delete 删项目，关联表的 project_id 置 NULL（非级联删）', () => {
    // 先插一条受保护数据
    mockDb.current!.prepare("INSERT INTO crawl_tasks (task_id, status, brands, project_id) VALUES ('t1','done','[]',1)").run();
    const deleted = ProjectRepository.delete(1);
    expect(deleted).toBe(true);
    expect(ProjectRepository.list().length).toBe(0);
    // crawl_tasks 行仍在，project_id=NULL
    const t = mockDb.current!.prepare("SELECT project_id FROM crawl_tasks WHERE task_id='t1'").get() as any;
    expect(t.project_id).toBeNull();
  });

  it('getDefaultId 返回默认项目 id', () => {
    expect(ProjectRepository.getDefaultId()).toBe(1);
  });
});

describe('ProjectRepository 品牌绑定', () => {
  it('listBrands 返回品牌角色列表', () => {
    const brands = ProjectRepository.listBrands(1);
    expect(brands.length).toBe(3);
    expect(brands[0].role).toBe('primary');
    expect(brands[0].brand_name).toBe('Bluetti');
    expect(brands[1].role).toBe('competitor');
    expect(brands[1].brand_name).toBe('Jackery');
  });

  it('addBrand 向项目添加品牌', () => {
    const pb = ProjectRepository.addBrand(1, 9, 'competitor');
    expect(pb.brand_name).toBe('Keychron');
    expect(ProjectRepository.listBrands(1).length).toBe(4);
  });

  it('addBrand 禁止重复添加', () => {
    expect(() => ProjectRepository.addBrand(1, 1, 'competitor')).toThrow('已在项目中');
  });

  it('addBrand 主品牌唯一守卫：项目已有 primary 时拒新的 primary', () => {
    // 移除现有 Bluetti(primary) 后重新加为 competitor → 项目无 primary
    ProjectRepository.removeBrand(1, 1);
    ProjectRepository.addBrand(1, 1, 'competitor');
    // 无 primary 时，把 Jackery 角色升级为 primary 成功
    ProjectRepository.updateBrandRole(1, 2, 'primary');
    // 已有一个 primary，再添加新品牌 Keychron(#9，未在项目中)为 primary 应报错
    expect(() => ProjectRepository.addBrand(1, 9, 'primary')).toThrow('主品牌');
  });

  it('removeBrand 从项目移除品牌', () => {
    const removed = ProjectRepository.removeBrand(1, 2);
    expect(removed).toBe(true);
    expect(ProjectRepository.listBrands(1).length).toBe(2);
  });

  it('updateBrandRole 改品牌角色', () => {
    // 先把 Bluetti 降级，再把 Jackery 升级 → 只有一个 primary
    ProjectRepository.updateBrandRole(1, 1, 'competitor');
    const pb = ProjectRepository.updateBrandRole(1, 2, 'primary');
    expect(pb.role).toBe('primary');
    // 已有一个 primary，再升级 EcoFlow 应报错
    expect(() => ProjectRepository.updateBrandRole(1, 3, 'primary')).toThrow('主品牌');
  });

  it('listUnassignedBrands 未归属品牌池', () => {
    const unassigned = ProjectRepository.listUnassignedBrands();
    expect(unassigned.length).toBe(1);
    expect(unassigned[0].name).toBe('Keychron');
    expect(unassigned[0].brand_key).toBe('keychron');
  });

  it('getProjectsByBrand 查品牌所属项目', () => {
    const projects = ProjectRepository.getProjectsByBrand(1);
    expect(projects.length).toBe(1);
    expect(projects[0].slug).toBe('portable-power-benchmark');
  });

  it('getProjectsByBrand 未归属品牌返回空', () => {
    expect(ProjectRepository.getProjectsByBrand(9).length).toBe(0);
  });
});

describe('ProjectRepository 边界', () => {
  it('create 空名称报错', () => {
    expect(() => ProjectRepository.create({ name: '', industry_key: 'portable_power' })).toThrow('必填');
  });

  it('create 空行业键报错', () => {
    expect(() => ProjectRepository.create({ name: 'X', industry_key: '' })).toThrow('必填');
  });

  it('update 不改任何字段返回原值', () => {
    const orig = ProjectRepository.getById(1)!;
    const updated = ProjectRepository.update(1, {});
    expect(updated.name).toBe(orig.name);
  });

  it('delete 不存在的项目返回 false', () => {
    expect(ProjectRepository.delete(999)).toBe(false);
  });

  it('addBrand 不存在品牌报错', () => {
    expect(() => ProjectRepository.addBrand(1, 999)).toThrow('不存在');
  });

  it('addBrand 不存在项目报错', () => {
    expect(() => ProjectRepository.addBrand(999, 1)).toThrow('不存在');
  });
});
