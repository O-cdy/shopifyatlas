/**
 * 数据库初始化脚本
 * 用法: npx tsx scripts/init-db.ts
 */

import Database from 'better-sqlite3';
import { fileURLToPath } from 'url';
import path from 'path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbPath = path.join(__dirname, '../data/db/intelligence.db');

// 确保目录存在
import fs from 'fs';
const dbDir = path.dirname(dbPath);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

console.log(`[Init] 初始化数据库: ${dbPath}`);

const db = new Database(dbPath);

// 启用外键约束
db.pragma('foreign_keys = ON');

// 读取迁移SQL
const migrationPath = path.join(__dirname, '../server/src/database/migrations/001_init.sql');
const sql = fs.readFileSync(migrationPath, 'utf-8');

try {
  db.exec(sql);
  console.log('[Init] 数据库迁移执行成功!');

  // 验证表创建
  const tables = db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
  ).all() as Array<{ name: string }>;

  console.log(`[Init] 已创建 ${tables.length} 个表:`);
  for (const table of tables) {
    const count = db.prepare(`SELECT COUNT(*) as cnt FROM "${table.name}"`).get() as { cnt: number };
    console.log(`       - ${table.name}: ${count.cnt} 条记录`);
  }
} catch (error) {
  console.error('[Init] 迁移失败:', error);
  process.exit(1);
} finally {
  db.close();
}

console.log('[Init] 完成!');
