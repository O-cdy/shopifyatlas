/**
 * 站点发现告警仓库（从 catalog.ts router 收口直写 SQL）。
 * 仅覆盖 site_discovery_alerts 的确认/驳回写；列表读留在 router。
 */
import { getDb } from '../db.js';

export class SiteAlertRepository {
  static ack(id: number, status: string, notes: string): void {
    getDb().prepare(
      "UPDATE site_discovery_alerts SET status = ?, checked_at = datetime('now'), notes = ? WHERE id = ?"
    ).run(status, notes || '', id);
  }

  /** 告警列表（带 brand_name），可选 status 过滤，供 /api/site-alerts（R-S5-1 从 catalog.ts 收口） */
  static list(status?: string): any[] {
    const db = getDb();
    const sql = status
      ? `SELECT a.*, b.name as brand_name FROM site_discovery_alerts a
           JOIN brands b ON b.id = a.brand_id WHERE a.status = ? ORDER BY a.created_at DESC`
      : `SELECT a.*, b.name as brand_name FROM site_discovery_alerts a
           JOIN brands b ON b.id = a.brand_id ORDER BY a.created_at DESC`;
    return (status ? db.prepare(sql).all(status) : db.prepare(sql).all()) as any[];
  }
}
