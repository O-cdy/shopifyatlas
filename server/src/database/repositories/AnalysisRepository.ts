/**
 * 分析结果仓库（从 analysis.ts router 收口直写 SQL）。
 * 仅覆盖「写 + 简单读」，复杂矩阵/列表 JOIN 仍留在 router（不属于被复制的写 SQL）。
 */
import { getDb } from '../db.js';
import { buildInsert } from '../../utils/sql.js';

export class AnalysisRepository {
  static create(data: {
    matrix: any;
    insights: any;
    recommendations?: string;
    analyzedAt?: string;
    /** 阶段2（逻辑链闭环）：可选关联爬取任务（crawl_tasks.id），自动流水线传入；手动/规则路径不传，行为不变 */
    crawlTaskId?: number;
  }): number {
    const db = getDb();
    const cols = ['matrix', 'insights', 'recommendations', 'analyzed_at'];
    const vals: any[] = [
      JSON.stringify(data.matrix ?? []),
      JSON.stringify(data.insights ?? []),
      data.recommendations || '基于规则引擎自动分析',
      data.analyzedAt || new Date().toISOString(),
    ];
    if (data.crawlTaskId !== undefined && data.crawlTaskId !== null) {
      cols.push('crawl_task_id');
      vals.push(data.crawlTaskId);
    }
    const r = db.prepare(buildInsert('analysis_results', cols)).run(...vals);
    return r.lastInsertRowid as number;
  }

  /**
   * P0-1（R-总-1）：reports.analysis_id → analysis_results 是 NO ACTION 外键，
   * 被报告引用的分析直删会被 FK 阻断（SQLITE_CONSTRAINT）。
   * 语义取 SET NULL：报告是独立交付物（磁盘文件仍在），仅断开溯源链接，不随分析删除。
   */
  static delete(id: number | string): number {
    const db = getDb();
    const txn = db.transaction((aid: number | string) => {
      db.prepare('UPDATE reports SET analysis_id = NULL WHERE analysis_id = ?').run(aid);
      return db.prepare('DELETE FROM analysis_results WHERE id = ?').run(aid).changes;
    });
    return txn(id);
  }

  static findById(id: number | string): any | undefined {
    return getDb().prepare('SELECT * FROM analysis_results WHERE id = ?').get(id);
  }

  static findLatest(): any | undefined {
    return getDb().prepare('SELECT * FROM analysis_results ORDER BY created_at DESC LIMIT 1').get();
  }

  /** 阶段6-T4：读收口——列表（首页展示用，仅取必要列）。S1: extraWhere/params 供作用域注入 */
  static list(pageSize: number, extraWhere = '', extraParams: any[] = []): any[] {
    return getDb().prepare(
      `SELECT id, crawl_task_id, recommendations, analyzed_at, created_at FROM analysis_results WHERE 1=1${extraWhere} ORDER BY created_at DESC LIMIT ?`
    ).all(...extraParams, pageSize) as any[];
  }

  /** 阶段6-T4：读收口——总数。S1: extraWhere/params 供作用域注入 */
  static countAll(extraWhere = '', extraParams: any[] = []): number {
    return (getDb().prepare(`SELECT COUNT(*) AS c FROM analysis_results WHERE 1=1${extraWhere}`).get(...extraParams) as any).c;
  }

  /** S1: 项目作用域下最新分析（legacy findLatest 保持全库不动） */
  static findLatestScoped(extraWhere: string, extraParams: any[]): any | undefined {
    return getDb().prepare(
      `SELECT * FROM analysis_results WHERE 1=1${extraWhere} ORDER BY created_at DESC LIMIT 1`
    ).get(...extraParams);
  }

  /**
   * D-2：任务级联清理——删除某爬取任务的分析结果。
   * ref 兼容 task_id（字符串）或自增 id（数字）。
   */
  static deleteByTaskRef(ref: string | number): number {
    return getDb().prepare(
      'DELETE FROM analysis_results WHERE crawl_task_id = ? OR crawl_task_id IN (SELECT id FROM crawl_tasks WHERE task_id = ?)'
    ).run(ref, ref).changes;
  }
}
