/**
 * 品牌仓库（从 catalog.ts router 收口品牌直写 SQL，回应 D-1）。
 * 仅覆盖 brands 表的 读 + 写 + 级联删除；站点（brand_sites）仍归 BrandSiteRepository。
 */
import { getDb } from '../db.js';
import { invalidateBrandIdentity } from '../../services/brandKeys.js';

export class BrandRepository {
  /** 品牌列表（按 sort_order 展示顺序） */
  static list(): any[] {
    return getDb().prepare('SELECT * FROM brands ORDER BY sort_order').all() as any[];
  }

  static getById(id: number): any | undefined {
    return getDb().prepare('SELECT * FROM brands WHERE id = ?').get(id);
  }

  /** 阶段5 #439：手动登记品牌（填补"只能经 discover 隐式建"的自主权缺口）。
   *  必填 name；website/logo_url/is_competitor/sort_order/default_region 可选，缺省取合理值。
   *  重名（同 name，大小写不敏感）返回现有品牌而非重复插入。 */
  static create(data: {
    name: string;
    website?: string;
    logo_url?: string;
    is_competitor?: 0 | 1;
    sort_order?: number;
    default_region?: string;
  }): { brand: any; created: boolean } {
    const db = getDb();
    const name = (data.name || '').trim();
    if (!name) throw new Error('品牌名称必填');
    const existing = db
      .prepare('SELECT * FROM brands WHERE lower(name) = lower(?)')
      .get(name) as any | undefined;
    if (existing) return { brand: existing, created: false };

    const maxRow = db.prepare('SELECT MAX(sort_order) m FROM brands').get() as { m: number | null };
    const sortOrder = typeof data.sort_order === 'number' ? data.sort_order : (maxRow.m ?? 0) + 1;
    const isCompetitor = typeof data.is_competitor === 'number' ? data.is_competitor : 1;
    const website = typeof data.website === 'string' ? data.website.trim() : '';
    const logoUrl = typeof data.logo_url === 'string' ? data.logo_url : null;
    const defaultRegion = typeof data.default_region === 'string' && data.default_region ? data.default_region : 'US';

    // brand_key：创建时生成稳定 slug（迁移 023）；与 brandKeys.slugify 公式一致。
    const brandKey = name.trim().toLowerCase().replace(/[ /]/g, '-');
    const info = db
      .prepare(
        `INSERT INTO brands (name, brand_key, website, logo_url, is_competitor, sort_order, default_region, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now','localtime'), datetime('now','localtime'))`,
      )
      .run(name, brandKey, website, logoUrl, isCompetitor, sortOrder, defaultRegion);
    invalidateBrandIdentity();
    return { brand: BrandRepository.getById(Number(info.lastInsertRowid)), created: true };
  }

  /** 发现入口用的轻量投影：id / name / website */
  static getBasic(id: number): any | undefined {
    return getDb().prepare('SELECT id, name, website FROM brands WHERE id = ?').get(id);
  }

  /** 编辑品牌元数据（白名单字段；未传字段保留原值） */
  static update(id: number, data: {
    name?: string;
    website?: string;
    logo_url?: string;
    is_competitor?: 0 | 1;
    sort_order?: number;
    default_region?: string;
  }): any {
    const db = getDb();
    const sets: string[] = [];
    const params: any[] = [];
    if (typeof data.name === 'string') { sets.push('name = ?'); params.push(data.name); }
    if (typeof data.website === 'string') { sets.push('website = ?'); params.push(data.website); }
    if (typeof data.logo_url === 'string') { sets.push('logo_url = ?'); params.push(data.logo_url); }
    if (typeof data.is_competitor === 'number') { sets.push('is_competitor = ?'); params.push(data.is_competitor); }
    if (typeof data.sort_order === 'number') { sets.push('sort_order = ?'); params.push(data.sort_order); }
    if (typeof data.default_region === 'string') { sets.push('default_region = ?'); params.push(data.default_region); }
    if (sets.length === 0) return BrandRepository.getById(id);
    sets.push("updated_at = datetime('now','localtime')");
    params.push(id);
    db.prepare(`UPDATE brands SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    invalidateBrandIdentity(); // 改名即时生效（key 稳定不变，展示名走 DB 重读）
    return BrandRepository.getById(id);
  }

  /** 站点数（删除守卫用）：brand_sites 中归属该品牌的站点数 */
  static siteCount(id: number): number {
    const r = getDb().prepare('SELECT COUNT(*) c FROM brand_sites WHERE brand_id = ?').get(id) as { c: number };
    return r.c;
  }

  /**
   * 级联删除品牌（事务内先清所有物再删品牌）。
   * 语义取 CASCADE：blogs / site_discovery_alerts 是品牌所有物，随品牌删除；
   * product_blogs 由 blogs 级联清理（BlogRepository.persistSiteBlogs 路径已保证）。
   * 守卫（含站点则 409 拒删）由调用方在事务外先判 siteCount。
   */
  static deleteCascade(id: number): number {
    const db = getDb();
    const txn = db.transaction((bid: number) => {
      db.prepare('DELETE FROM blogs WHERE brand_id = ?').run(bid);
      db.prepare('DELETE FROM site_discovery_alerts WHERE brand_id = ?').run(bid);
      return db.prepare('DELETE FROM brands WHERE id = ?').run(bid).changes;
    });
    const changes = txn(id);
    if (changes) invalidateBrandIdentity();
    return changes;
  }
}
