/**
 * 仪表盘读仓库（阶段6-T4：从 dashboard.ts router 收口直写 SQL）。
 *
 * 设计原则：
 * - 仅收口「读」；写入由 SnapshotService 负责（D-3 单源）。
 * - 方法返回原始查询行（与 router 原 db.prepare 结果形状一致），
 *   聚合/格式化/兜底（如 primaryBrand?.name || 'Bluetti'）仍留在 router，
 *   实现「数据访问」与「展示编排」正交。
 * - rFilter 为 router 经 ALLOWED_REGIONS 白名单校验后传入的 SQL 片段，
 *   仓库内直接内联（与 ProductRepository.listByFilters 等既有收口一致，安全由路由层保证）。
 */
import { getDb } from '../db.js';
import { comparablePriceSql, pricedSql } from '../comparablePrice.js';

/** S1 作用域片段（来自 L3 brandScopeClause），默认空 = legacy 全库 */
export interface ScopeClause { sql: string; params: any[] }
const NO_SCOPE: ScopeClause = { sql: '', params: [] };
// 阶段3(#462 / P4)：数据质量计数复用 productQuality.ts 的单源谓词，消除仪表盘与筛选侧口径漂移。
// 关键：仪表盘「缺图 N 条」必须 == 质量筛选「缺图」实际筛出的条数，否则下钻会看到数字对不上。
import { qualityPredicate } from '../productQuality.js';

export class DashboardRepository {
  /**
   * 仪表盘统计：10 个独立聚合的原始行。
   * S1：scope 片段仅作用于「产品事实表」聚合；任务数/报告数是系统级计数，保持全库。
   * 主品牌口径（is_competitor=0）在 scoped 时由 primaryBrandId 决定，见下方 primaryBrand。
   */
  static statsOverview(rFilter: string, scope: ScopeClause = NO_SCOPE, primaryBrandId: number | null = null): {
    products: any;
    todayNew: any;
    activeTasks: any;
    reportCount: any;
    bluettiProducts: any;
    competitorProducts: any;
    avgBluettiPrice: any;
    avgCompetitorPrice: any;
    primaryBrand: any;
    pricedCount: any;
  } {
    const db = getDb();
    const sp = scope.params;
    const products = db.prepare(`SELECT COUNT(*) as total FROM products p WHERE p.is_active = 1${rFilter}${scope.sql}`).get(...sp) as any;
    const todayNew = db.prepare(
      `SELECT COUNT(*) as count FROM products p WHERE p.is_active = 1${rFilter}${scope.sql} AND date(p.created_at) = date('now', 'localtime')`
    ).get(...sp) as any;
    const activeTasks = db.prepare(
      "SELECT COUNT(*) as count FROM crawl_tasks WHERE status IN ('pending','running')"
    ).get() as any;
    const reportCount = db.prepare(
      "SELECT COUNT(*) as count FROM reports WHERE status = 'completed'"
    ).get() as any;
    // 本品口径：scoped 时用项目主品牌 id；legacy 时沿用历史 is_competitor=0
    const primaryPredicate = primaryBrandId !== null ? 'b.id = ?' : 'b.is_competitor = 0';
    const primaryParams = primaryBrandId !== null ? [primaryBrandId] : [];
    const competitorPredicate = primaryBrandId !== null ? 'b.id != ?' : 'b.is_competitor = 1';
    const competitorParams = primaryBrandId !== null ? [primaryBrandId] : [];
    const bluettiProducts = db.prepare(
      `SELECT COUNT(*) as count FROM products p JOIN brands b ON p.brand_id = b.id WHERE p.is_active = 1${rFilter}${scope.sql} AND ${primaryPredicate}`
    ).get(...sp, ...primaryParams) as any;
    const competitorProducts = db.prepare(
      `SELECT COUNT(*) as count FROM products p JOIN brands b ON p.brand_id = b.id WHERE p.is_active = 1${rFilter}${scope.sql} AND ${competitorPredicate}`
    ).get(...sp, ...competitorParams) as any;
    const avgBluettiPrice = db.prepare(
      `SELECT AVG(p.price) as avg FROM products p JOIN brands b ON p.brand_id = b.id WHERE p.is_active = 1${rFilter}${scope.sql} AND ${primaryPredicate} AND ${comparablePriceSql('p')}`
    ).get(...sp, ...primaryParams) as any;
    const avgCompetitorPrice = db.prepare(
      `SELECT AVG(p.price) as avg FROM products p JOIN brands b ON p.brand_id = b.id WHERE p.is_active = 1${rFilter}${scope.sql} AND ${competitorPredicate} AND ${comparablePriceSql('p')}`
    ).get(...sp, ...competitorParams) as any;
    const primaryBrand = primaryBrandId !== null
      ? db.prepare('SELECT name FROM brands WHERE id = ?').get(primaryBrandId) as any
      : db.prepare('SELECT name FROM brands WHERE is_competitor = 0 ORDER BY sort_order LIMIT 1').get() as any;
    const pricedCount = db.prepare(
      `SELECT COUNT(*) as count FROM products p JOIN brands b ON p.brand_id = b.id WHERE p.is_active = 1${rFilter}${scope.sql} AND ${pricedSql('p')}`
    ).get(...sp) as any;
    return { products, todayNew, activeTasks, reportCount, bluettiProducts, competitorProducts, avgBluettiPrice, avgCompetitorPrice, primaryBrand, pricedCount };
  }

  /**
   * 数据质量：按质量标记计数（缺失项）。
   * 阶段3(#462 / P4)：改为复用 productQuality.ts 的 qualityPredicate 单源——
   * 原实现仅 `quality_flags LIKE ?`，会漏掉「标记漏打但 image_urls 确为空」的缺图行，
   * 导致仪表盘缺图数 < 质量筛选实际筛出数（真库已量化差值=1）。
   * 复用后仪表盘与筛选侧判据 100% 一致，且避免第三份手抄口径。
   * rFilter 为 router 经 ALLOWED_REGIONS 校验后传入的 SQL 片段（直接内联，安全由路由层保证）；
   * flag 仅由 router 以白名单字符串字面量传入，不经 SQL 拼接。
   */
  static countByQualityFlag(rFilter: string, flag: string, scope: ScopeClause = NO_SCOPE): number {
    const q = qualityPredicate(flag);
    return (getDb().prepare(
      `SELECT COUNT(*) AS c FROM products p WHERE p.is_active = 1${rFilter}${scope.sql} AND ${q.sql}`
    ).get(...scope.params, ...q.params) as any).c as number;
  }

  /** 数据质量：总量 + 无缺陷（clean）计数。clean 谓词复用 qualityPredicate('clean') 单源。 */
  static dataQualityTotals(rFilter: string, scope: ScopeClause = NO_SCOPE): { total: number; clean: number } {
    const db = getDb();
    const total = (db.prepare(`SELECT COUNT(*) AS c FROM products p WHERE p.is_active = 1${rFilter}${scope.sql}`).get(...scope.params) as any).c as number;
    const cleanPred = qualityPredicate('clean');
    const clean = (db.prepare(
      `SELECT COUNT(*) AS c FROM products p WHERE p.is_active = 1${rFilter}${scope.sql} AND ${cleanPred.sql}`
    ).get(...scope.params, ...cleanPred.params) as any).c as number;
    return { total, clean };
  }

  /** 每日快照列表（升序返回由 router 处理 .reverse()） */
  static listSnapshots(days: number): any[] {
    return getDb().prepare(
      `SELECT * FROM daily_stats_snapshot ORDER BY snapshot_date DESC LIMIT ?`
    ).all(Math.min(days, 90)) as any[];
  }

  /** 单日快照（供环比对比） */
  static snapshotByDate(date: string): any {
    return getDb().prepare('SELECT * FROM daily_stats_snapshot WHERE snapshot_date=?').get(date) as any;
  }

  /** 摘要视图：品牌分布 / 品类分布 / 最近任务 / 最近报告 / 本品与竞品均价 */
  static summaryOverview(): {
    brandCounts: any[];
    categoryDist: any[];
    recentTasks: any[];
    recentReports: any[];
    bluettiAvg: any;
    competitorsAvg: any[];
  } {
    const db = getDb();
    const brandCounts = db.prepare(
      `SELECT b.name,
              COUNT(p.id) as count,
              (SELECT COUNT(*) FROM brand_sites s WHERE s.brand_id = b.id AND s.is_active = 1) as site_count
       FROM brands b LEFT JOIN products p ON p.brand_id = b.id AND p.is_active = 1
       GROUP BY b.id ORDER BY b.sort_order`
    ).all() as any[];
    const categoryDist = db.prepare(
      `SELECT category, COUNT(*) as count
       FROM products WHERE is_active = 1 GROUP BY category ORDER BY count DESC`
    ).all() as any[];
    const recentTasks = db.prepare(
      `SELECT task_id, status, brands, total_products, completed_count, created_at
       FROM crawl_tasks ORDER BY created_at DESC LIMIT 5`
    ).all() as any[];
    const recentReports = db.prepare(
      `SELECT id, title, format, status, file_path, created_at
       FROM reports WHERE status = 'completed' ORDER BY created_at DESC LIMIT 5`
    ).all() as any[];
    const bluettiAvg = db.prepare(
      `SELECT AVG(p.price) as avg FROM products p JOIN brands b ON p.brand_id = b.id WHERE p.is_active = 1 AND b.is_competitor = 0 AND ${comparablePriceSql('p')}`
    ).get() as any;
    const competitorsAvg = db.prepare(
      `SELECT b.name, AVG(p.price) as avg FROM products p JOIN brands b ON p.brand_id = b.id WHERE p.is_active = 1 AND b.is_competitor = 1 AND ${comparablePriceSql('p')} GROUP BY b.name`
    ).all() as any[];
    return { brandCounts, categoryDist, recentTasks, recentReports, bluettiAvg, competitorsAvg };
  }
}
