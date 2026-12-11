/**
 * 文件操作工具
 */

import fs from 'fs';
import path from 'path';

/**
 * 确保目录存在
 */
export function ensureDir(dirPath: string): void {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

/**
 * 安全写入JSON文件
 */
export function writeJsonFile(filePath: string, data: unknown, pretty = true): void {
  ensureDir(path.dirname(filePath));
  const content = pretty ? JSON.stringify(data, null, 2) : JSON.stringify(data);
  fs.writeFileSync(filePath, content, 'utf-8');
  // 添加末尾换行
  fs.appendFileSync(filePath, '\n');
}

/**
 * 获取数据目录路径
 */
export function getDataDir(subdir?: string): string {
  const baseDir = process.env.CRAWL_RESULTS_DIR || path.join(process.cwd(), '../data/crawl-results');
  return subdir ? path.join(baseDir, subdir) : baseDir;
}
