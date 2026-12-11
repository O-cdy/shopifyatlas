/**
 * 项目仓储（P1）
 *
 * 覆盖 projects 表 CRUD + project_brands 绑定管理 + 未归属品牌池。
 * 沿用 BrandRepository 模式：getDb() 直读、静态方法、无 ORM。
 *
 * 术语：
 * - 主品牌（role='primary'）= 本品，每项目最多 1 个
 * - 对比品牌（role='competitor'）= 竞品
 * - brands.is_competitor 列为历史遗留（P1 建默认项目用它做一次性映射），
 *   后续阶段消费者全部改为 project_brands.role 驱动
 */
import { getDb } from '../db.js';

export interface ProjectRow {
  id: number;
  name: string;
  slug: string;
  industry_key: string;
  description: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProjectBrandRow {
  project_id: number;
  brand_id: number;
  role: 'primary' | 'competitor';
  sort_order: number;
  // JOIN brands
  brand_name: string;
  brand_website: string;
  brand_key: string | null;
}

export class ProjectRepository {
  /** 项目列表（按创建时间倒序） */
  static list(): ProjectRow[] {
    return getDb().prepare('SELECT * FROM projects ORDER BY created_at DESC').all() as ProjectRow[];
  }

  static getById(id: number): ProjectRow | undefined {
    return getDb().prepare('SELECT * FROM projects WHERE id = ?').get(id) as ProjectRow | undefined;
  }

  static getBySlug(slug: string): ProjectRow | undefined {
    return getDb().prepare('SELECT * FROM projects WHERE slug = ?').get(slug) as ProjectRow | undefined;
  }

  static getDefaultId(): number | null {
    const r = getDb().prepare("SELECT id FROM projects WHERE slug = 'portable-power-benchmark'").get() as { id: number } | undefined;
    return r?.id ?? null;
  }

  /** 创建项目。slug 自动派生，也可手动指定；重名/slug 冲突返回已有项目 */
  static create(data: { name: string; industry_key: string; description?: string; slug?: string }): { project: ProjectRow; created: boolean } {
    const db = getDb();
    const name = (data.name || '').trim();
    if (!name) throw new Error('项目名称必填');
    const industryKey = (data.industry_key || '').trim();
    if (!industryKey) throw new Error('行业模板必填');

    // 验证行业键存在
    const ic = db.prepare('SELECT 1 FROM industry_configs WHERE industry_key = ?').get(industryKey);
    if (!ic) throw new Error(`行业模板「${industryKey}」不存在`);

    const derivedSlug = name.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '').replace(/-+/g, '-').replace(/^-|-$/g, '');
    const slug = (typeof data.slug === 'string' && data.slug.trim()) ? data.slug.trim() : derivedSlug;
    if (!slug) throw new Error('项目名需含英文/数字以自动生成 slug，或手动指定 slug 参数');
    const existing = db.prepare('SELECT * FROM projects WHERE slug = ?').get(slug) as ProjectRow | undefined;
    if (existing) return { project: existing, created: false };

    const desc = typeof data.description === 'string' ? data.description : null;
    db.prepare(
      `INSERT INTO projects (name, slug, industry_key, description) VALUES (?, ?, ?, ?)`,
    ).run(name, slug, industryKey, desc);
    const project = db.prepare('SELECT * FROM projects WHERE slug = ?').get(slug) as ProjectRow;
    return { project, created: true };
  }

  /** 编辑项目元数据 */
  static update(id: number, data: { name?: string; industry_key?: string; description?: string }): ProjectRow {
    const db = getDb();
    const sets: string[] = [];
    const params: any[] = [];
    if (typeof data.name === 'string' && data.name.trim()) {
      const name = data.name.trim();
      sets.push('name = ?');
      params.push(name);
      // slug 跟随 name 更新
      const slug = name.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '').replace(/-+/g, '-').replace(/^-|-$/g, '');
      sets.push('slug = ?');
      params.push(slug);
    }
    if (typeof data.industry_key === 'string' && data.industry_key.trim()) {
      const ic = db.prepare('SELECT 1 FROM industry_configs WHERE industry_key = ?').get(data.industry_key.trim());
      if (!ic) throw new Error(`行业模板「${data.industry_key}」不存在`);
      sets.push('industry_key = ?');
      params.push(data.industry_key.trim());
    }
    if (typeof data.description === 'string') {
      sets.push('description = ?');
      params.push(data.description);
    }
    if (sets.length === 0) return ProjectRepository.getById(id)!;
    sets.push("updated_at = datetime('now','localtime')");
    params.push(id);
    db.prepare(`UPDATE projects SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    return ProjectRepository.getById(id)!;
  }

  /** 删除项目（级联删 project_brands；关联任务/分析/报告/快照的 project_id 置 NULL） */
  static delete(id: number): boolean {
    const db = getDb();
    const txn = db.transaction((pid: number) => {
      db.prepare('UPDATE crawl_tasks SET project_id = NULL WHERE project_id = ?').run(pid);
      db.prepare('UPDATE analysis_results SET project_id = NULL WHERE project_id = ?').run(pid);
      db.prepare('UPDATE reports SET project_id = NULL WHERE project_id = ?').run(pid);
      db.prepare('UPDATE daily_stats_snapshot SET project_id = NULL WHERE project_id = ?').run(pid);
      return db.prepare('DELETE FROM projects WHERE id = ?').run(pid).changes;
    });
    return txn(id) > 0;
  }

  /* ========== 项目-品牌绑定 ========== */

  /** 项目内品牌列表（JOIN brands 基本信息） */
  static listBrands(projectId: number): ProjectBrandRow[] {
    return getDb().prepare(`
      SELECT pb.*, b.name as brand_name, b.website as brand_website, b.brand_key as brand_key
      FROM project_brands pb
      JOIN brands b ON pb.brand_id = b.id
      WHERE pb.project_id = ?
      ORDER BY pb.role DESC, pb.sort_order
    `).all(projectId) as ProjectBrandRow[];
  }

  /** 向项目添加品牌。同一项目内 primary 最多 1 个（守卫） */
  static addBrand(projectId: number, brandId: number, role: 'primary' | 'competitor' = 'competitor', sortOrder?: number): ProjectBrandRow {
    const db = getDb();
    // 验证项目/品牌存在
    if (!ProjectRepository.getById(projectId)) throw new Error('项目不存在');
    const brand = db.prepare('SELECT id, name FROM brands WHERE id = ?').get(brandId) as any;
    if (!brand) throw new Error('品牌不存在');

    // 同项目内品牌不可重复
    const existing = db.prepare('SELECT 1 FROM project_brands WHERE project_id = ? AND brand_id = ?').get(projectId, brandId);
    if (existing) throw new Error(`品牌「${brand.name}」已在项目中`);

    // primary 唯一守卫
    if (role === 'primary') {
      const currentPrimary = db.prepare("SELECT brand_id FROM project_brands WHERE project_id = ? AND role = 'primary'").get(projectId) as any;
      if (currentPrimary) {
        throw new Error(`项目内已有主品牌（id=${currentPrimary.brand_id}），同一项目最多 1 个主品牌`);
      }
    }

    const maxRow = db.prepare('SELECT MAX(sort_order) m FROM project_brands WHERE project_id = ?').get(projectId) as { m: number | null };
    const so = typeof sortOrder === 'number' ? sortOrder : (maxRow.m ?? 0) + 1;
    db.prepare('INSERT INTO project_brands (project_id, brand_id, role, sort_order) VALUES (?, ?, ?, ?)').run(projectId, brandId, role, so);

    return db.prepare(`
      SELECT pb.*, b.name as brand_name, b.website as brand_website, b.brand_key as brand_key
      FROM project_brands pb JOIN brands b ON pb.brand_id = b.id
      WHERE pb.project_id = ? AND pb.brand_id = ?
    `).get(projectId, brandId) as ProjectBrandRow;
  }

  /** 从项目移除品牌 */
  static removeBrand(projectId: number, brandId: number): boolean {
    return getDb().prepare('DELETE FROM project_brands WHERE project_id = ? AND brand_id = ?').run(projectId, brandId).changes > 0;
  }

  /** 更新项目内品牌角色 */
  static updateBrandRole(projectId: number, brandId: number, role: 'primary' | 'competitor'): ProjectBrandRow {
    const db = getDb();
    if (role === 'primary') {
      const currentPrimary = db.prepare("SELECT brand_id FROM project_brands WHERE project_id = ? AND role = 'primary' AND brand_id != ?").get(projectId, brandId) as any;
      if (currentPrimary) {
        throw new Error(`项目内已有主品牌（id=${currentPrimary.brand_id}），同一项目最多 1 个主品牌`);
      }
    }
    db.prepare('UPDATE project_brands SET role = ? WHERE project_id = ? AND brand_id = ?').run(role, projectId, brandId);
    return db.prepare(`
      SELECT pb.*, b.name as brand_name, b.website as brand_website, b.brand_key as brand_key
      FROM project_brands pb JOIN brands b ON pb.brand_id = b.id
      WHERE pb.project_id = ? AND pb.brand_id = ?
    `).get(projectId, brandId) as ProjectBrandRow;
  }

  /** 获取默认行业键（列表中第一个，用于新建项目默认值） */
  static getFirstIndustryKey(): string {
    const r = getDb().prepare('SELECT industry_key FROM industry_configs ORDER BY created_at DESC LIMIT 1').get() as { industry_key: string } | undefined;
    return r?.industry_key ?? 'portable_power';
  }

  /** 未归属品牌池：brands 中无任何 project_brands 记录的品牌 */
  static listUnassignedBrands(): any[] {
    return getDb().prepare(`
      SELECT b.* FROM brands b
      WHERE b.id NOT IN (SELECT DISTINCT brand_id FROM project_brands)
      ORDER BY b.sort_order
    `).all();
  }

  /** 获取品牌所属项目列表 */
  static getProjectsByBrand(brandId: number): ProjectRow[] {
    return getDb().prepare(`
      SELECT p.* FROM projects p
      JOIN project_brands pb ON p.id = pb.project_id
      WHERE pb.brand_id = ?
      ORDER BY p.created_at DESC
    `).all(brandId) as ProjectRow[];
  }
}
