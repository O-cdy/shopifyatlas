/**
 * 每日快照服务（D-3：抽共享单源，消除 index.ts:55 vs dashboard.ts:138 双写漂移）。
 * 计算当日聚合（产品总数 / 今日新增 / 本品·竞品数 / 均价差 / 价格覆盖率 / 活跃任务 / 报告数）
 * 并 INSERT OR REPLACE 入 daily_stats_snapshot。
 * 供「N9 每日 23:59 cron」与「手动 POST /api/dashboard/snapshot」共用，杜绝两处逻辑分叉。
 */
import { getDb } from '../database/db.js';
import { comparablePriceSql, pricedSql } from '../database/comparablePrice.js';

export const SnapshotService = {
  /** 计算当日聚合并落库；返回被写入的日期（YYYY-MM-DD）。 */
  writeDaily(): { date: string } {
    const db = getDb();
    const today = new Date().toISOString().slice(0, 10);
    const stats = db.prepare(`
      SELECT
        COUNT(*) AS total_products,
        SUM(CASE WHEN date(p.created_at)=date('now','localtime') THEN 1 ELSE 0 END) AS today_new,
        SUM(CASE WHEN b.is_competitor=0 THEN 1 ELSE 0 END) AS bluetti_products,
        SUM(CASE WHEN b.is_competitor=1 THEN 1 ELSE 0 END) AS competitor_products,
        AVG(CASE WHEN b.is_competitor=0 AND ${comparablePriceSql('p')} THEN p.price END) AS avg_bluetti_price,
        AVG(CASE WHEN b.is_competitor=1 AND ${comparablePriceSql('p')} THEN p.price END) AS avg_competitor_price,
        ROUND(100.0 * SUM(CASE WHEN ${pricedSql('p')} THEN 1 ELSE 0 END) / COUNT(*), 2) AS price_coverage,
        (SELECT COUNT(*) FROM crawl_tasks WHERE status IN ('pending','running')) AS active_tasks,
        (SELECT COUNT(*) FROM reports WHERE status='completed') AS report_count
      FROM products p JOIN brands b ON p.brand_id=b.id
      WHERE p.is_active=1
    `).get() as any;

    // R10：价差仅在双方均有价样本时计算
    const gap = (stats.avg_bluetti_price != null && stats.avg_competitor_price != null)
      ? Math.round((stats.avg_bluetti_price - stats.avg_competitor_price) * 100) / 100
      : null;

    db.prepare(`
      INSERT OR REPLACE INTO daily_stats_snapshot (
        snapshot_date, total_products, today_new, bluetti_products,
        competitor_products, avg_bluetti_price, avg_competitor_price,
        avg_price_gap, price_coverage, active_tasks, report_count
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      today,
      stats.total_products || 0, stats.today_new || 0,
      stats.bluetti_products || 0, stats.competitor_products || 0,
      Math.round((stats.avg_bluetti_price || 0) * 100) / 100,
      Math.round((stats.avg_competitor_price || 0) * 100) / 100,
      gap,
      stats.price_coverage || 0,
      stats.active_tasks || 0, stats.report_count || 0,
    );
    return { date: today };
  },
};
