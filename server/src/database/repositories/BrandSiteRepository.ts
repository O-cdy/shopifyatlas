/**
 * 品牌站点仓库（从 catalog.ts router 收口直写 SQL）。
 * 仅覆盖 brand_sites 的写 + 简单读；站点树重建（rebuildSiteTree）仍由
 * router 在 region 变更后编排（依赖 SiteDiscoverer 实例），不搬入仓库。
 */
import { getDb } from '../db.js';

export class BrandSiteRepository {
  static getById(id: number): any | undefined {
    return getDb().prepare('SELECT * FROM brand_sites WHERE id = ?').get(id);
  }

  /** 某品牌下的全部站点（按 is_primary DESC, region） */
  static listByBrand(brandId: number): any[] {
    return getDb().prepare('SELECT * FROM brand_sites WHERE brand_id = ? ORDER BY is_primary DESC, region').all(brandId) as any[];
  }

  /** 全部活跃站点（跨品牌，带 brand_name），供 /api/sites 列表（R-S5-1 从 catalog.ts 收口） */
  static listAll(): any[] {
    return getDb().prepare(
      `SELECT bs.*, b.name as brand_name FROM brand_sites bs
         JOIN brands b ON b.id = bs.brand_id
         WHERE bs.is_active = 1
         ORDER BY b.sort_order, bs.is_primary DESC, bs.region`
    ).all() as any[];
  }

  static childrenCount(id: number): number {
    const r = getDb().prepare('SELECT COUNT(*) c FROM brand_sites WHERE parent_site_id = ?').get(id) as { c: number };
    return r.c;
  }

  static update(id: number, data: { region?: string; locale?: string; is_active?: 0 | 1 }): void {
    const db = getDb();
    const sets: string[] = [];
    const params: any[] = [];
    if (typeof data.region === 'string' && data.region) { sets.push('region = ?'); params.push(data.region); }
    if (typeof data.locale === 'string') { sets.push('locale = ?'); params.push(data.locale); }
    if (typeof data.is_active === 'number') { sets.push('is_active = ?'); params.push(data.is_active); }
    if (sets.length === 0) return;
    sets.push("updated_at = datetime('now')");
    params.push(id);
    db.prepare(`UPDATE brand_sites SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  }

  static delete(id: number): number {
    const r = getDb().prepare('DELETE FROM brand_sites WHERE id = ?').run(id);
    return r.changes;
  }

  /* ==================== 阶段6（T4 / P-ARCH-1）：读路径收口 ==================== */

  /** 按 id 列表反查站点（含品牌名与区域），供 /api/crawl/start 站点模式反推展示品牌/区域。 */
  static findByIdsWithBrand(ids: number[]): Array<{ name: string; region: string }> {
    if (!ids.length) return [];
    const ph = ids.map(() => '?').join(',');
    return getDb().prepare(
      `SELECT b.name, bs.region FROM brand_sites bs JOIN brands b ON b.id = bs.brand_id WHERE bs.id IN (${ph})`
    ).all(...ids) as Array<{ name: string; region: string }>;
  }

  /** 全部启用站点的去重区域列表，供非 US 区域爬取的站点发现守卫。 */
  static distinctActiveRegions(): string[] {
    return (getDb().prepare('SELECT DISTINCT region FROM brand_sites WHERE is_active = 1').all() as any[]).map((r: any) => r.region);
  }
}
