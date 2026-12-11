/**
 * 价格历史存量回填脚本
 * 用法: npm run backfill:price
 *
 * 作用：为「尚无任何价格历史」的活跃产品补一条「当前价」首记录，
 * 使时间维度价格趋势图在下次重爬前也有数据起点。已含历史的跳过（幂等可重跑）。
 */
import { initializeDatabase, getDb, closeDb } from '../server/src/database/db';
import { ProductRepository } from '../server/src/database/repositories/ProductRepository';

console.log('[Backfill] 初始化数据库（应用迁移）...');
initializeDatabase();

const { total, inserted } = ProductRepository.backfillPriceHistory();
console.log(`[Backfill] 活跃产品总数: ${total}`);
console.log(`[Backfill] 新增价格历史记录: ${inserted}`);

// 校验：回填后 price_history 总行数
const count = (getDb().prepare('SELECT COUNT(*) c FROM price_history').get() as { c: number }).c;
console.log(`[Backfill] price_history 当前总行数: ${count}`);

closeDb();
console.log('[Backfill] 完成');
