/**
 * SQLite 数据库连接管理
 * 使用 better-sqlite3 实现同步API
 */

import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';

let dbInstance: Database.Database | null = null;

/**
 * 获取数据库单例实例
 */
export function getDb(): Database.Database {
  if (!dbInstance) {
    const dbPath = process.env.DATABASE_PATH || path.join(__dirname, '../../../data/db/intelligence.db');

    // 确保目录存在
    const dbDir = path.dirname(dbPath);
    import('fs').then(fs => {
      if (!fs.existsSync(dbDir)) {
        fs.mkdirSync(dbDir, { recursive: true });
      }
    });

    dbInstance = new Database(dbPath);

    // 启用 WAL模式提升并发性能
    dbInstance.pragma('journal_mode = WAL');
    dbInstance.pragma('foreign_keys = ON');

    console.log(`[DB] 数据库已连接: ${dbPath}`);
  }
  return dbInstance;
}

/**
 * 关闭数据库连接
 */
export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
    console.log('[DB] 数据库连接已关闭');
  }
}

/**
 * 初始化数据库（执行迁移）
 */
export function initializeDatabase(): void {
  const db = getDb();

  // 迁移追踪表：保证每个迁移文件只执行一次（幂等）
  db.exec(
    `CREATE TABLE IF NOT EXISTS _migrations (
       name TEXT PRIMARY KEY,
       applied_at TEXT DEFAULT (datetime('now'))
     )`
  );

  // 解析迁移目录：兼容「开发(tsx, src)」与「生产构建(dist)」两种运行方式。
  // 注意：tsc 不会复制 *.sql，构建后需将 migrations 复制到 dist（见 build:server 脚本 copy-migrations）。
  // 此处同时提供回退路径，确保即使漏复制也能从 src 找到迁移，避免「全新库无表 → 全站 500」。
  const migrationCandidates = [
    path.join(__dirname, 'migrations'),                          // 开发：server/src/database/migrations
    path.join(__dirname, '../src/database/migrations'),         // 构建：server/dist/database → server/src/database/migrations
    path.join(process.cwd(), 'server/src/database/migrations'), // 兜底：从项目根定位
  ];
  const migrationDir = migrationCandidates.find((d) => fs.existsSync(d));
  if (!migrationDir) {
    console.error('[DB] 未找到迁移目录，跳过迁移。候选路径:', migrationCandidates);
    return;
  }

  // 按文件名顺序执行所有 *.sql 迁移
  const files = fs
    .readdirSync(migrationDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  for (const file of files) {
    const already = db.prepare('SELECT 1 FROM _migrations WHERE name = ?').get(file);
    if (already) continue;
    const sql = fs.readFileSync(path.join(migrationDir, file), 'utf-8');
    execMigrationIdempotent(db, sql);
    db.prepare(
      "INSERT INTO _migrations (name, applied_at) VALUES (?, datetime('now'))"
    ).run(file);
    console.log(`[DB] 已应用迁移: ${file}`);
  }
}

/**
 * 幂等执行迁移 SQL：对 `ALTER TABLE x ADD COLUMN y` 做存在性检查，
 * 列已存在则跳过，避免「手动加过列后又跑迁移」导致 duplicate column 崩溃。
 */
function execMigrationIdempotent(db: Database.Database, sql: string): void {
  const statements = sql
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const stmt of statements) {
    const m = stmt.match(/ALTER\s+TABLE\s+(\w+)\s+ADD\s+COLUMN\s+(\w+)/i);
    if (m) {
      const [, table, col] = m;
      const cols = db.pragma(`table_info(${table})`) as { name: string }[];
      if (cols.some((c) => c.name === col)) {
        console.log(`[DB] 跳过已存在列 ${table}.${col}`);
        continue;
      }
    }
    db.exec(stmt);
  }
}

export default getDb;
