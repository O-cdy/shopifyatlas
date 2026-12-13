/**
 * 爬取任务仓库（从 crawl.ts router 收口直写 SQL）。
 * crawl_tasks 含运行时状态机（running → completed/cancelled/failed）+ 事务，
 * 故本仓库只收「写 + 简单读」，不搬异步 runCrawl / 进度广播 / WS 双信号逻辑。
 */
import { getDb } from '../db.js';
import { ProductRepository } from './ProductRepository.js';
import { ReportsRepository } from './ReportsRepository.js';
import { AnalysisRepository } from './AnalysisRepository.js';

export class CrawlTaskRepository {
  /** 创建任务记录（launchCrawl / resume 共用）。返回自增 id。 */
  static create(data: { taskId: string; brandsJSON: string; config: Record<string, any> }): number {
    const db = getDb();
    db.prepare(`
      INSERT INTO crawl_tasks (task_id, status, brands, config, started_at)
      VALUES (?, 'running', ?, ?, datetime('now', 'localtime'))
    `).run(data.taskId, data.brandsJSON, JSON.stringify(data.config));
    return (db.prepare('SELECT id FROM crawl_tasks WHERE task_id = ?').get(data.taskId) as any).id as number;
  }

  /** 按 task_id 或自增 id 查（router 多处用 OR 匹配） */
  static findByRef(ref: string | number): any | undefined {
    return getDb().prepare('SELECT * FROM crawl_tasks WHERE task_id = ? OR id = ?').get(ref, ref) as any;
  }

  /**
   * 完成：写入终态 + 本次统计 + 合并后的 config。
   * config 省略（undefined）时不覆盖 config——resume 路径复用此方法但保留原 config。
   */
  static complete(
    taskId: string,
    data: { status: string; totalProducts: number; errorMsg?: string | null; config?: Record<string, any> },
  ): void {
    const sets = [
      'status = ?', 'total_products = ?', 'completed_count = ?',
      'error_message = ?', "completed_at = datetime('now','localtime')",
    ];
    const params: any[] = [data.status, data.totalProducts, data.totalProducts, data.errorMsg ?? null];
    if (data.config !== undefined) { sets.push('config = ?'); params.push(JSON.stringify(data.config)); }
    params.push(taskId);
    getDb().prepare(`UPDATE crawl_tasks SET ${sets.join(', ')} WHERE task_id = ?`).run(...params);
  }

  /** 失败：写入 failed 终态 + 错误 */
  static fail(taskId: string, errorMsg: string): void {
    getDb().prepare(`
      UPDATE crawl_tasks SET status = 'failed', error_message = ?,
      completed_at = datetime('now','localtime') WHERE task_id = ?
    `).run(errorMsg, taskId);
  }

  /** M1-C1：看门狗心跳 —— 进度更新时刷新 last_progress_at，供看门狗判定超时卡死。 */
  static updateHeartbeat(taskId: string, isoTime: string): void {
    getDb().prepare(
      `UPDATE crawl_tasks SET last_progress_at = ? WHERE task_id = ?`
    ).run(isoTime, taskId);
  }

  /**
   * H1（看门狗阈值随自适应预算缩放）：把 per-task 看门狗阈值合并写入 config。
   * 用 `task_id = ? OR id = ?` 匹配（调用方可传字符串 task_id 或数字 id），
   * JSON 合并而非覆盖，避免丢失 config 中的 brands/regions/types 等其他字段。
   */
  static setWatchdogTimeout(taskId: number | string, ms: number): void {
    try {
      const row = getDb().prepare(
        'SELECT config FROM crawl_tasks WHERE task_id = ? OR id = ?'
      ).get(taskId, taskId) as any;
      if (!row) return;
      let cfg: Record<string, any> = {};
      try { cfg = row.config ? JSON.parse(row.config) : {}; } catch { cfg = {}; }
      cfg.watchdogTimeoutMs = Math.round(ms);
      getDb().prepare('UPDATE crawl_tasks SET config = ? WHERE task_id = ? OR id = ?')
        .run(JSON.stringify(cfg), taskId, taskId);
    } catch (e: any) {
      console.warn('[CrawlTaskRepository] setWatchdogTimeout 失败:', e?.message || e);
    }
  }

  /** 编辑任务范围（PUT /tasks/:id）：更新 brands + config */
  static updateByRef(ref: string | number, brandsCol: string, configJSON: string): void {
    getDb().prepare('UPDATE crawl_tasks SET brands = ?, config = ? WHERE task_id = ? OR id = ?')
      .run(brandsCol, configJSON, ref, ref);
  }

  /** 删除任务记录 */
  static deleteByRef(ref: string | number): number {
    const r = getDb().prepare('DELETE FROM crawl_tasks WHERE task_id = ? OR id = ?').run(ref, ref);
    return r.changes;
  }

  /**
   * D-2：任务级联删除（单条）。
   * 事务内：产品断链（走 ProductRepository，保留产品数据）→ 报告断开 analysis 溯源（NO ACTION FK 前置）→
   * 删除任务生成的报告 → 删除任务的分析结果 → 删任务本身。
   * 调用方应先 findByRef 判存在（404）。
   */
  static deleteCascade(ref: string | number): number {
    const db = getDb();
    const txn = db.transaction((r: string | number) => {
      ProductRepository.detachFromCrawlTask(r);
      ReportsRepository.detachAnalysisByTaskRef(r);
      ReportsRepository.deleteByTaskRef(r);
      AnalysisRepository.deleteByTaskRef(r);
      return CrawlTaskRepository.deleteByRef(r);
    });
    return txn(ref);
  }

  /**
   * D-2：任务级联删除（批量）。逐条级联，跳过不存在的任务。
   * 返回实际删除的任务数。
   */
  static deleteBatchCascade(ids: (string | number)[]): number {
    const db = getDb();
    const txn = db.transaction((arr: (string | number)[]) => {
      let total = 0;
      for (const r of arr) {
        if (!CrawlTaskRepository.findByRef(r)) continue;
        ProductRepository.detachFromCrawlTask(r);
        ReportsRepository.detachAnalysisByTaskRef(r);
        ReportsRepository.deleteByTaskRef(r);
        AnalysisRepository.deleteByTaskRef(r);
        total += CrawlTaskRepository.deleteByRef(r);
      }
      return total;
    });
    return txn(ids);
  }

  /* ==================== 阶段6（T4 / P-ARCH-1）：读路径收口 ====================
   * 以下方法 SQL 原样迁移自 routes/crawl.ts，行为 verbatim 等价，仅位置收口进 DAO。 */

  /** 爬取任务总数（GET /tasks 分页计数）。S1: extraWhere/params 供作用域注入 */
  static countAll(extraWhere = '', extraParams: any[] = []): number {
    return (getDb().prepare(`SELECT COUNT(*) as total FROM crawl_tasks WHERE 1=1${extraWhere}`).get(...extraParams) as { total: number }).total;
  }

  /** 爬取任务列表（按创建时间倒序分页）。S1: extraWhere/params 供作用域注入 */
  static list(pageSize: number, offset: number, extraWhere = '', extraParams: any[] = []): any[] {
    return getDb().prepare(
      `SELECT * FROM crawl_tasks WHERE 1=1${extraWhere} ORDER BY created_at DESC LIMIT ? OFFSET ?`
    ).all(...extraParams, pageSize, offset) as any[];
  }

  /** 某品牌（按名称）产品计数，供任务详情 perBrandProducts。 */
  static countProductsByBrandName(name: string): number {
    const row = getDb().prepare(
      'SELECT COUNT(*) c FROM products WHERE brand_id = (SELECT id FROM brands WHERE name = ?)'
    ).get(name) as { c: number };
    return row?.c || 0;
  }

  /** 按 id 列表查存在的 brand_sites（不限状态），供站点归属校验。 */
  static findSiteIds(ids: number[]): number[] {
    if (!ids.length) return [];
    const ph = ids.map(() => '?').join(',');
    return (getDb().prepare(`SELECT id FROM brand_sites WHERE id IN (${ph})`).all(...ids) as any[]).map((r: any) => r.id);
  }

  /** 按 id 列表查存在的活跃 brand_sites（is_active=1）。 */
  static findActiveSiteIds(ids: number[]): number[] {
    if (!ids.length) return [];
    const ph = ids.map(() => '?').join(',');
    return (getDb().prepare(`SELECT id FROM brand_sites WHERE id IN (${ph}) AND is_active = 1`).all(...ids) as any[]).map((r: any) => r.id);
  }

  /** 最近一次指定状态的任务（用于 resume 断点恢复）。 */
  static findLastByStatus(statuses: string[]): any | undefined {
    const ph = statuses.map(() => '?').join(',');
    return getDb().prepare(
      `SELECT * FROM crawl_tasks WHERE status IN (${ph}) ORDER BY created_at DESC LIMIT 1`
    ).get(...statuses) as any;
  }
}
