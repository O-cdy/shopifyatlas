/**
 * 共享爬虫管理器登记处（单例）。
 *
 * 问题背景：此前 REST /api/crawl/start 在闭包里 `new CrawlManager()`，
 * 外部（取消按钮、取消 API）拿不到"正在跑的那个实例" → 无法真正中止。
 *
 * 职责：
 *  - registerCrawl：爬取开始时登记（taskId → 实例）
 *  - unregisterCrawl：爬取结束/异常时注销
 *  - getActiveCrawl：取活跃实例（供取消精准命中；单任务假设下取任意一个）
 *
 * REST 启动路径与 WebSocket 启动路径都通过本登记处共享同一实例集合，
 * 取消既可走 REST /api/crawl/cancel，也可走 WS crawl:cancel。
 */
import type { CrawlManager } from './CrawlManager.js';

const active = new Map<string, CrawlManager>();

export function registerCrawl(taskId: string, mgr: CrawlManager): void {
  active.set(taskId, mgr);
}

export function unregisterCrawl(taskId: string): void {
  active.delete(taskId);
}

export function getActiveCrawl(taskId?: string): CrawlManager | undefined {
  if (taskId) return active.get(taskId);
  // 单任务假设：取任意一个活跃实例
  for (const m of active.values()) return m;
  return undefined;
}
