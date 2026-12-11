// 构建后复制脚本：将 server/src/database/migrations/*.sql 复制到 dist/database/migrations
// 原因：tsc 只编译 .ts，不会复制 .sql 迁移文件；若遗漏，构建后的生产服务初始化时
// 找不到迁移目录，会跳过全部建表 → 全新库无任何表，所有 /api 返回 500。
import { cpSync, mkdirSync, existsSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const root = fileURLToPath(new URL('..', import.meta.url)); // 项目根
const src = join(root, 'server/src/database/migrations');
const dest = join(root, 'server/dist/database/migrations');

if (!existsSync(src)) {
  console.error('[copy-migrations] 源目录不存在:', src);
  process.exit(1);
}
mkdirSync(dirname(dest), { recursive: true });
cpSync(src, dest, { recursive: true });
console.log('[copy-migrations] 已复制迁移文件:', src, '->', dest);
