/**
 * 爬后自动流水线（阶段2 / 2026-07-30 复盘 P0：逻辑链闭环）
 *
 * 问题：crawl→analysis→report 存在人为断点 —— 爬取完成后分析与报告
 * 均需手动触发（POST /api/analysis/run、POST /api/reports/generate），
 * "情报系统"的核心价值链从未自动走通。
 *
 * 方案：crawlService.runCrawl 成功分支（completed 且含产品爬取）在
 * 终态落库 + agent:done 双信号之后，异步调用 runPostCrawlPipeline()：
 *   1. PriceAnalyzer.generatePriceMatrix() + ruleBasedAnalysis()（与 /run 同源）
 *   2. AnalysisRepository.create({... crawlTaskId})（关联 crawl_tasks.id 可溯源）
 *   3. reportService.generateReports()（md+html 双格式，与手动生成同一编排）
 *   4. broadcast 'pipeline:done' 信息性事件（前端未知类型 default 忽略，
 *      不影响任务终态 —— 终态 'done'/'error'/'cancelled' 仅限 CrawlManager 铁律）
 *
 * 防御边界（与 G3 行业推断同一范式）：
 *   - 全程 try/catch，任何失败仅日志 + pipeline:done(ok:false)，绝不改写
 *     已落库的爬取任务终态（爬取成功 ≠ 分析必须成功）。
 *   - 环境开关 AUTO_ANALYSIS=0 可整体关闭（默认开启）。
 *   - 博客独立模式（types 不含 product）由调用方跳过 —— 无价格数据可析。
 */
import path from 'path';
import { AnalysisRepository } from '../database/repositories/AnalysisRepository.js';
import { SnapshotService } from './snapshotService.js';
import { broadcast } from '../websocket.js';

/** 与 routes/reports.ts 同基准：本文件编译至 server/dist/services/，回退三层到项目根 */
const REPORTS_DIR = path.join(__dirname, '../../../data/reports');

/** 流水线是否启用（默认开启；AUTO_ANALYSIS=0 显式关闭） */
export function isAutoPipelineEnabled(): boolean {
  return process.env.AUTO_ANALYSIS !== '0';
}

export interface PipelineResult {
  ok: boolean;
  analysisId?: number;
  reports?: { format: string; path: string }[];
  error?: string;
}

/**
 * 执行爬后流水线：分析 → 落库 → 报告。
 * @param taskId       爬取任务字符串 ID（crawl-xxx，用于日志与 WS 事件）
 * @param crawlTaskId  crawl_tasks 自增 ID（写入 analysis_results.crawl_task_id 溯源）
 */
export async function runPostCrawlPipeline(taskId: string, crawlTaskId: number): Promise<PipelineResult> {
  try {
    // 懒加载：PriceAnalyzer 仅在流水线真正执行时载入（与 /api/analysis/run 一致）
    const { PriceAnalyzer } = await import('../analyzer/PriceAnalyzer.js');
    const analyzer = new PriceAnalyzer();
    const matrix = await analyzer.generatePriceMatrix();
    const insights = analyzer.ruleBasedAnalysis(matrix);

    const analysisId = AnalysisRepository.create({
      matrix,
      insights,
      recommendations: `爬取任务 ${taskId} 完成后自动分析`,
      analyzedAt: new Date().toISOString(),
      crawlTaskId,
    });

    // 报告生成复用 A5-b 收口的编排层（md+html 缺省双格式）
    const { generateReports } = await import('../report/reportService.js');
    const analysisRow = AnalysisRepository.findById(analysisId);
    const reports = await generateReports(analysisRow, undefined, REPORTS_DIR);

    console.log(`[Pipeline] 任务 ${taskId} 自动分析完成 analysis=${analysisId}，生成报告 ${reports.length} 份`);
    // D-3（阶段7 #432 / 4.3-#2）：爬取→分析→报告 全链路跑通即补写当日快照，
    // 使仪表盘在 23:59 cron 之前也能反映最新数据；失败绝不阻断流水线结果。
    try { SnapshotService.writeDaily(); } catch (se: any) {
      console.error('[Pipeline] 快照补写失败（不影响流水线结果）:', se?.message || se);
    }
    notifyPipelineDone(taskId, { ok: true, analysisId, reports });
    return { ok: true, analysisId, reports };
  } catch (err: any) {
    const msg = err?.message || String(err);
    console.error(`[Pipeline] 任务 ${taskId} 自动流水线失败（不影响爬取终态）:`, msg);
    notifyPipelineDone(taskId, { ok: false, error: msg });
    return { ok: false, error: msg };
  }
}

/** 信息性 WS 事件：前端未订阅时 default 分支静默忽略，不参与任务终态机 */
function notifyPipelineDone(taskId: string, result: PipelineResult): void {
  try {
    broadcast({
      type: 'pipeline:done',
      payload: {
        taskId,
        ok: result.ok,
        analysisId: result.analysisId ?? null,
        reports: result.reports ?? [],
        error: result.error ?? null,
        timestamp: new Date().toISOString(),
      },
    });
  } catch { /* WS 未就绪不阻塞 */ }
}
