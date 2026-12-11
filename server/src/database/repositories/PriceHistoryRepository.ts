/**
 * 价格历史仓库（从 ProductRepository 拆分，去 God Class）
 *
 * 职责单一：产品级价格历史记录 + 存量回填。
 * - recordPriceHistory：三层（首次 / 变价 / 同价跨日快照）
 * - backfillPriceHistory：为尚无任何价格历史的活跃产品补首记录（幂等可重跑）
 *
 * 依赖方向：本仓库只依赖 getDb，不反向依赖 ProductRepository（无环）。
 */

import { getDb } from '../db.js';
import { buildInsert } from '../../utils/sql.js';

/** price_history 表 INSERT 列（recordPriceHistory / backfillPriceHistory 共享） */
const PH_COLS = ['product_id', 'price', 'currency', 'source_url', 'crawled_at'] as const;

export class PriceHistoryRepository {
  /**
   * 记录价格历史（供后续时间维度价格趋势图使用）。
   *
   * 写入策略（三层，兼顾“真值”与“趋势密度”）：
   *  1. 首次（无历史）→ 插入初始锚点；
   *  2. 价格相对上一条发生变化 → 插入变价事件（真值，必记）；
   *  3. 同价但上一条记录跨日 → 插入“每日快照锚点”（同日重爬不刷屏）。
   *
   * 效果：价格变动必有记录；价格不变的产品每天也至少有一条锚点，
   * 趋势图随时有“今天”的点，不再因 96% 产品只有 1 个初始点而画不出线。
   */
  static recordPriceHistory(productId: number, price: number | null, currency: string, sourceUrl: string | null): void {
    const db = getDb();
    const last = db
      .prepare('SELECT price, crawled_at FROM price_history WHERE product_id = ? ORDER BY crawled_at DESC LIMIT 1')
      .get(productId) as { price: number | null; crawled_at: string } | undefined;
    const p = price ?? null;
    const nowIso = new Date().toISOString();
    const insert = () => db.prepare(buildInsert('price_history', [...PH_COLS]))
      .run(productId, p, currency || 'USD', sourceUrl || null, nowIso);

    // 1/2：首次或变价 → 必记
    if (!last || last.price !== p) { insert(); return; }

    // 3：同价 → 仅当上一条跨日时记一条每日快照锚点（同日重爬跳过）
    const lastDay = (last.crawled_at || '').slice(0, 10);
    const today = nowIso.slice(0, 10);
    if (lastDay !== today) insert();
  }

  /**
   * 存量回填：为尚无任何价格历史的活跃产品补一条「当前价」首记录，
   * 使趋势图在下次重爬前也有数据起点。已含历史的跳过（幂等可重跑）。
   */
  static backfillPriceHistory(): { total: number; inserted: number } {
    const db = getDb();
    const rows = db.prepare(
      "SELECT id, price, currency, url, COALESCE(last_crawled_at, created_at) AS ts FROM products WHERE is_active = 1"
    ).all() as Array<{ id: number; price: number | null; currency: string; url: string | null; ts: string | null }>;
    const has = db.prepare('SELECT 1 FROM price_history WHERE product_id = ? LIMIT 1');
    const ins = db.prepare(buildInsert('price_history', [...PH_COLS]));
    let inserted = 0;
    const tx = db.transaction((items) => {
      for (const r of items) {
        if (has.get(r.id)) continue;
        ins.run(r.id, r.price ?? null, r.currency || 'USD', r.url || null, r.ts || new Date().toISOString());
        inserted++;
      }
    });
    tx(rows);
    return { total: rows.length, inserted };
  }

  /** 阶段6（T4 / P-ARCH-1）：读取某产品的价格历史时间序列（升序），收口自 routes/products.ts GET /:id/price-history。 */
  static findByProduct(productId: number): any[] {
    return getDb().prepare(
      'SELECT id, product_id, price, currency, source_url, crawled_at FROM price_history WHERE product_id = ? ORDER BY crawled_at ASC'
    ).all(productId) as any[];
  }
}
