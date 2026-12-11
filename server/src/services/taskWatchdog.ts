/**
 * M1-C2：爬取任务看门狗（watchdog）
 * ----------------------------------------------------
 * 背景：爬虫可能因断网 / 无头浏览器崩溃 / 卡死（如 Anker Cloudflare 质询挂起）
 * 而永久停留在 status='running'，导致任务历史「永远运行中」、且前端单一对账轮询
 * 因任务未终态而一直等待。N10 仅回收「服务重启孤儿」，对「运行期卡死」无能为力。
 *
 * 机制：
 *   - 每次 progress:update（非终态）经 CrawlTaskRepository.updateHeartbeat 写 last_progress_at；
 *   - 本看门狗每 60s 巡检 crawl_tasks，将 status='running' 且 last_progress_at 早于
 *     (now - 15min) 的任务翻为 failed(reason='看门狗超时')，使其进入终态、前端自愈。
 *   - 存量任务 last_progress_at 为 NULL，不命中（仅「有心跳且超时」才判死），不影响历史。
 *
 * 正交边界：只读 crawl_tasks + 写终态，不碰进度广播 / 爬虫执行 / 产品数据。
 */
import * as cron from 'node-cron';
import { getDb } from '../database/db.js';

/** 心跳超时阈值（毫秒）：默认 15min；H1 后支持 per-task 由 config.watchdogTimeoutMs 覆盖。 */
export const WATCHDOG_TIMEOUT_MS = 15 * 60 * 1000; // 15 分钟
/** H1：看门狗阈值允许区间——低于下限会误杀合法慢抓，高于上限可能掩盖真卡死。 */
export const WATCHDOG_TIMEOUT_MIN_MS = 15 * 60 * 1000; // 15 分钟
export const WATCHDOG_TIMEOUT_MAX_MS = 30 * 60 * 1000; // 30 分钟

let job: cron.ScheduledTask | null = null;

/**
 * 解析 per-task 看门狗阈值：优先用 config.watchdogTimeoutMs（H1 自适应写入），
 * 缺省回退 15min；最终结果夹在 [MIN, MAX] 区间，防止误配导致秒杀或永久挂起。
 */
function resolveWatchdogTimeout(config: string | null | undefined): number {
  let ms = WATCHDOG_TIMEOUT_MS;
  if (config) {
    try {
      const cfg = JSON.parse(config);
      if (typeof cfg.watchdogTimeoutMs === 'number' && cfg.watchdogTimeoutMs > 0) {
        ms = cfg.watchdogTimeoutMs;
      }
    } catch { /* 坏 JSON 忽略，用默认 */ }
  }
  return Math.min(WATCHDOG_TIMEOUT_MAX_MS, Math.max(WATCHDOG_TIMEOUT_MIN_MS, ms));
}

/**
 * 单次巡检：将超时无心跳的 running 任务翻 failed。
 * 抽出为独立函数，便于手动触发 / 测试，亦被 cron 周期调用。
 */
export function runWatchdog(): number {
  try {
    const rows = getDb().prepare(
      `SELECT id, task_id, config, last_progress_at FROM crawl_tasks
       WHERE status = 'running'
         AND last_progress_at IS NOT NULL`
    ).all() as Array<{ id: number; task_id: string; config: string | null; last_progress_at: string }>;

    if (rows.length === 0) return 0;

    const now = Date.now();
    const killList: Array<{ id: number; task_id: string; thresholdMs: number }> = [];
    for (const r of rows) {
      const thresholdMs = resolveWatchdogTimeout(r.config);
      const last = new Date(r.last_progress_at).getTime();
      if (!Number.isFinite(last)) continue;
      if (last < now - thresholdMs) killList.push({ id: r.id, task_id: r.task_id, thresholdMs });
    }

    if (killList.length === 0) return 0;

    const update = getDb().prepare(
      `UPDATE crawl_tasks
       SET status = 'failed',
           error_message = ?,
           completed_at = datetime('now','localtime')
       WHERE id = ?`
    );
    const txn = getDb().transaction((items: Array<{ id: number; msg: string }>) => {
      for (const it of items) update.run(it.msg, it.id);
    });
    txn(killList.map((k) => ({
      id: k.id,
      msg: `看门狗超时：超过 ${Math.round(k.thresholdMs / 60000)} 分钟无进度更新，已自动标记为失败`,
    })));

    for (const k of killList) {
      console.log(`[Watchdog] 任务 ${k.task_id} 超时无心跳（>${Math.round(k.thresholdMs / 60000)}min），已标记为 failed`);
    }
    return killList.length;
  } catch (e: any) {
    console.error('[Watchdog] 巡检失败:', e?.message || e);
    return 0;
  }
}

/** 启动看门狗 cron（每 60s 巡检一次）。幂等：重复调用不重复注册。 */
export function startTaskWatchdog(): void {
  if (job) return;
  job = cron.schedule('*/60 * * * * *', () => {
    const n = runWatchdog();
    if (n > 0) console.log(`[Watchdog] 本轮巡检回收 ${n} 个卡死任务`);
  }, { scheduled: true });
  console.log('[Watchdog] 看门狗已启动（每 60s 巡检 running 任务心跳，默认阈值 15min，大任务自适应缩放至 30min）');
}

/** 停止看门狗（测试 / 优雅关闭用）。 */
export function stopTaskWatchdog(): void {
  if (job) { job.stop(); job = null; }
}
