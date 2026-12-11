/**
 * P4（#636）：单一写者锁（跨进程互斥）
 * --------------------------------------------------
 * 竞品情报系统以 SQLite 单文件为真相源，禁止两个后端进程同时写入（历史曾因双写导致
 * ECONNRESET / 孤儿任务 / WAL 不一致丢数据）。本模块用 server_lock 表（单行 id=1）实现
 * 跨进程 advisory 锁：
 *   - 启动时 acquireServerLock()：若已被「活进程」持有则拒绝启动（exit 1），并给出清晰提示；
 *     若锁过期（心跳陈旧）或持有者已死，则顶替。
 *   - 运行中每 30s heartbeatServerLock() 续命。
 *   - 优雅关闭时 releaseServerLock() 释放，避免遗留死锁阻止下次启动。
 */
import { getDb } from '../database/db.js';

const LOCK_ID = 1;
const STALE_MS = 5 * 60 * 1000; // 5 分钟无心跳视为过期

function ensureTable(): void {
  getDb().exec(
    'CREATE TABLE IF NOT EXISTS server_lock (id INTEGER PRIMARY KEY, pid INTEGER NOT NULL, heartbeat_at TEXT NOT NULL, started_at TEXT NOT NULL)'
  );
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * 尝试获取单一写者锁。返回 true 表示获取成功（可继续启动）；false 表示已被另一活实例占用。
 */
export function acquireServerLock(): boolean {
  const db = getDb();
  ensureTable();
  const now = new Date().toISOString();
  const existing = db
    .prepare('SELECT pid, heartbeat_at FROM server_lock WHERE id = ?')
    .get(LOCK_ID) as { pid: number; heartbeat_at: string } | undefined;

  if (existing) {
    const ageMs = Date.now() - new Date(existing.heartbeat_at).getTime();
    const alive = isPidAlive(existing.pid);
    if (alive && ageMs < STALE_MS) {
      console.error(
        `[Lock] 端口 ${process.env.PORT || '3001'} 已被另一活进程(PID ${existing.pid})占用（单一写者约束）。请先停止旧实例再启动，避免双写损坏数据库。`
      );
      return false;
    }
    // 持有者已死或心跳过期 → 顶替
  }
  db.prepare(
    `INSERT INTO server_lock(id, pid, heartbeat_at, started_at)
     VALUES(?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET pid = excluded.pid, heartbeat_at = excluded.heartbeat_at, started_at = excluded.started_at`
  ).run(LOCK_ID, process.pid, now, now);
  return true;
}

/** 周期性续命（在 main() 中以 setInterval 调用）。 */
export function heartbeatServerLock(): void {
  try {
    getDb()
      .prepare('UPDATE server_lock SET heartbeat_at = ? WHERE id = ? AND pid = ?')
      .run(new Date().toISOString(), LOCK_ID, process.pid);
  } catch {
    /* 忽略心跳失败 */
  }
}

/** 优雅关闭时释放锁（仅释放自己持有的那把）。 */
export function releaseServerLock(): void {
  try {
    getDb().prepare('DELETE FROM server_lock WHERE id = ? AND pid = ?').run(LOCK_ID, process.pid);
  } catch {
    /* 忽略释放失败 */
  }
}
