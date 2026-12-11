/**
 * 报告仓库（从 reports.ts router 收口直写 SQL）。
 * 文件落盘（fs.writeFileSync）仍由 router 编排（需先写文件再记行），
 * 本仓库只负责 DB 行：create / getById（取 file_path 供删文件）/ delete。
 * 复杂列表 JOIN（LEFT JOIN analysis_results）留在 router。
 */
import { getDb } from '../db.js';
import { buildInsert } from '../../utils/sql.js';

export class ReportsRepository {
  static create(data: {
    title: string;
    format: string;
    file_path?: string;
    file_size?: number;
    status?: string;
    analysis_id?: number | null;
    task_id?: number | null;
    summary?: any;
  }): number {
    const db = getDb();
    const cols = ['title', 'format'];
    const vals: any[] = [data.title, data.format];
    const push = (c: string, v: any) => { cols.push(c); vals.push(v); };
    if (data.file_path !== undefined) push('file_path', data.file_path);
    if (data.file_size !== undefined) push('file_size', data.file_size ?? 0);
    if (data.status !== undefined) push('status', data.status);
    if (data.analysis_id !== undefined) push('analysis_id', data.analysis_id ?? null);
    if (data.task_id !== undefined) push('task_id', data.task_id ?? null);
    if (data.summary !== undefined) push('summary', JSON.stringify(data.summary ?? {}));
    const r = db.prepare(buildInsert('reports', cols)).run(...vals);
    return r.lastInsertRowid as number;
  }

  static getById(id: number | string): any | undefined {
    return getDb().prepare('SELECT * FROM reports WHERE id = ?').get(id);
  }

  /** P1-1（R-总-7）：手动编辑报告（白名单 title/format/status/summary/analysis_id） */
  static update(id: number | string, data: {
    title?: string; format?: string; status?: string; summary?: any; analysis_id?: number | null;
  }): number {
    const db = getDb();
    const fields: string[] = [];
    const params: any[] = [];
    if (data.title !== undefined) { fields.push('title = ?'); params.push(data.title); }
    if (data.format !== undefined) { fields.push('format = ?'); params.push(data.format); }
    if (data.status !== undefined) { fields.push('status = ?'); params.push(data.status); }
    if (data.summary !== undefined) { fields.push('summary = ?'); params.push(JSON.stringify(data.summary)); }
    if (data.analysis_id !== undefined) { fields.push('analysis_id = ?'); params.push(data.analysis_id ?? null); }
    if (fields.length === 0) return 0;
    params.push(id);
    return db.prepare(`UPDATE reports SET ${fields.join(', ')} WHERE id = ?`).run(...params).changes;
  }

  static delete(id: number | string): number {
    const r = getDb().prepare('DELETE FROM reports WHERE id = ?').run(id);
    return r.changes;
  }

  /** 阶段6-T4：读收口——列表计数（支持按 analysis_id 过滤的动态 WHERE） */
  static countWithFilter(whereClause: string, params: any[]): number {
    return (getDb().prepare(`SELECT COUNT(*) as total FROM reports r${whereClause}`).get(...params) as { total: number }).total;
  }

  /** 阶段6-T4：读收口——列表（LEFT JOIN analysis_results，按 created_at 倒序分页） */
  static listWithFilter(whereClause: string, params: any[], pageSize: number, offset: number): any[] {
    return getDb().prepare(
      `SELECT r.*, a.analyzed_at AS analysis_analyzed_at
       FROM reports r
       LEFT JOIN analysis_results a ON r.analysis_id = a.id
       ${whereClause}
       ORDER BY r.created_at DESC LIMIT ? OFFSET ?`
    ).all(...params, pageSize, offset) as any[];
  }

  /**
   * D-2：任务级联清理——删除某爬取任务生成的报告（报告随任务消亡）。
   * task_id 兼容字符串（task_id）或数字（自增 id）。
   */
  static deleteByTaskRef(ref: string | number): number {
    return getDb().prepare(
      'DELETE FROM reports WHERE task_id = ? OR task_id IN (SELECT id FROM crawl_tasks WHERE task_id = ?)'
    ).run(ref, ref).changes;
  }

  /**
   * D-2：任务级联清理——先断开「仅经 analysis_id 关联」报告对将删分析的溯源引用。
   * reports.analysis_id 为 NO ACTION FK，不解除会阻断下一步 DELETE analysis_results；
   * 此类报告保留（独立交付物），仅断链。
   */
  static detachAnalysisByTaskRef(ref: string | number): void {
    getDb().prepare(
      `UPDATE reports SET analysis_id = NULL
       WHERE analysis_id IN (
         SELECT id FROM analysis_results
         WHERE crawl_task_id = ? OR crawl_task_id IN (SELECT id FROM crawl_tasks WHERE task_id = ?)
       )`
    ).run(ref, ref);
  }
}
