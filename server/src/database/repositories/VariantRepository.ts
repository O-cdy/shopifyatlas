/**
 * 变体持久化仓库（从 ProductRepository 拆分，去 God Class）
 *
 * 职责单一：产品变体（SKU）级落库 + 变体级价格历史。
 * - persistVariants：逐 SKU upsert + 价格历史 + 软失效下架变体
 * - upsertVariant：按 (product_id, COALESCE(source_variant_id, sku, title)) 去重
 * - recordVariantPriceHistory：三层（首次 / 变价 / 同价跨日快照）
 *
 * 依赖方向：本仓库只依赖 getDb + crawler types，不反向依赖 ProductRepository（无环）。
 */

import { getDb } from '../db.js';
import { buildPlaceholders, buildUpdate, buildInsert } from '../../utils/sql.js';
import { CrawledVariant } from '../../crawler/types.js';
import type { CrawledProduct } from '../../crawler/types.js';

export class VariantRepository {
  /**
   * 变体级落库 + 价格历史（R14）。
   * - variants 非空数组：逐 SKU 落库 + 价格历史（Shopify JSON / .js 路径）
   * - variants 缺失/空 但有 product 级价格：合成 1 条派生变体（Anker 等 .js 禁用的站点）
   */
  static persistVariants(
    productId: number, brandId: number, sourceProductId: string | null,
    p: Partial<CrawledProduct> & { variants?: CrawledVariant[] }, sourceUrl: string | null,
  ): void {
    const db = getDb();
    const variants = p.variants;
    const now = new Date().toISOString();

    // 有真实变体数据 → 正常路径
    if (Array.isArray(variants) && variants.length > 0) {
      const keys: string[] = [];
      for (const v of variants) {
        const vid = VariantRepository.upsertVariant(productId, brandId, sourceProductId, v);
        VariantRepository.recordVariantPriceHistory(vid, productId, v.price ?? null, v.compareAtPrice ?? null, p.currency || 'USD', v.available ?? null, sourceUrl);
        const k = v.sourceVariantId || v.sku || v.title || '';
        if (k) keys.push(k);
      }
      // 软失效本次未出现的变体（站点下架某 SKU → 不丢历史，仅置非活跃）
      if (keys.length) {
        const ph = keys.map(() => '?').join(',');
        db.prepare(`UPDATE product_variants SET is_active=0, updated_at=? WHERE product_id=? AND is_active=1 AND COALESCE(source_variant_id, sku, title) NOT IN (${ph})`)
          .run(now, productId, ...keys);
      } else {
        db.prepare(`UPDATE product_variants SET is_active=0, updated_at=? WHERE product_id=? AND is_active=1`)
          .run(now, productId);
      }
    } else if (p.price != null || sourceProductId) {
      // 无真实变体（如 Anker .js 端点禁用）→ 合成 1 条派生变体
      const synth: CrawledVariant = {
        sourceVariantId: p.sourceVariantId ?? undefined,
        sourceProductId: sourceProductId ?? undefined,
        title: p.name ?? undefined,
        sku: p.sourceSku ?? undefined,
        price: p.price ?? null,
        compareAtPrice: p.originalPrice ?? null,
        available: null,
        position: 0,
        sourceData: { _synthetic: true, reason: 'no-js-endpoint' },
      };
      const synthVid = VariantRepository.upsertVariant(productId, brandId, sourceProductId, synth);
      VariantRepository.recordVariantPriceHistory(
        synthVid, productId, synth.price ?? null, synth.compareAtPrice ?? null,
        p.currency || 'USD', null, sourceUrl,
      );
    }
  }

  /** 变体 upsert：按 (product_id, COALESCE(source_variant_id, sku, title)) 去重（与迁移唯一索引一致） */
  static upsertVariant(
    productId: number, _brandId: number, sourceProductId: string | null, v: CrawledVariant,
  ): number {
    const db = getDb();
    const existing = v.sourceVariantId
      ? db.prepare('SELECT id FROM product_variants WHERE product_id=? AND source_variant_id=?').get(productId, v.sourceVariantId)
      : db.prepare('SELECT id FROM product_variants WHERE product_id=? AND COALESCE(source_variant_id, sku, title)=?').get(productId, v.sku || v.title || '');
    const now = new Date().toISOString();
    const cols = 'product_id, source_variant_id, source_product_id, title, sku, price, compare_at_price, currency, available, option1, option2, option3, position, source_data, is_active, updated_at';
    const vals = [
      productId, v.sourceVariantId ?? null, sourceProductId ?? null, v.title ?? null, v.sku ?? null,
      v.price ?? null, v.compareAtPrice ?? null, 'USD',
      v.available === null ? null : (v.available ? 1 : 0),
      v.option1 ?? null, v.option2 ?? null, v.option3 ?? null, v.position ?? null,
      JSON.stringify(v.sourceData || {}), 1, now,
    ];
    if (existing) {
      const UV_SET_COLS = ['source_product_id','title','sku','price','compare_at_price','currency','available','option1','option2','option3','position','source_data','is_active','updated_at'] as const;
      db.prepare(buildUpdate('product_variants', [...UV_SET_COLS], ['id']))
        .run(sourceProductId ?? null, v.title ?? null, v.sku ?? null, v.price ?? null, v.compareAtPrice ?? null, 'USD',
          v.available === null ? null : (v.available ? 1 : 0),
          v.option1 ?? null, v.option2 ?? null, v.option3 ?? null, v.position ?? null,
          JSON.stringify(v.sourceData || {}), 1, now, (existing as any).id);
      return (existing as any).id as number;
    }
    const r = db.prepare(`INSERT INTO product_variants (${cols}) VALUES (${buildPlaceholders(cols)})`).run(...vals);
    return r.lastInsertRowid as number;
  }

  /**
   * 变体级价格历史（R14）：与 recordPriceHistory 同构，键 variant_id。
   * 三层：首次 / 变价 / 同价跨日每日快照。
   */
  static recordVariantPriceHistory(
    variantId: number, productId: number, price: number | null, compareAt: number | null,
    currency: string, available: boolean | null, sourceUrl: string | null,
  ): void {
    const db = getDb();
    const last = db
      .prepare('SELECT price, crawled_at FROM variant_price_history WHERE variant_id = ? ORDER BY crawled_at DESC LIMIT 1')
      .get(variantId) as { price: number | null; crawled_at: string } | undefined;
    const p = price ?? null;
    const nowIso = new Date().toISOString();
    const VPH_COLS = ['variant_id', 'product_id', 'price', 'compare_at_price', 'currency', 'available', 'source_url', 'crawled_at'] as const;
    const insert = () => db.prepare(buildInsert('variant_price_history', [...VPH_COLS])).run(variantId, productId, p, compareAt ?? null, currency || 'USD',
      available === null ? null : (available ? 1 : 0), sourceUrl || null, nowIso);

    if (!last || last.price !== p) { insert(); return; }
    const lastDay = (last.crawled_at || '').slice(0, 10);
    const today = nowIso.slice(0, 10);
    if (lastDay !== today) insert();
  }

  /* ==================== 阶段4（T2/P-MOD-2）：P1-1 手动变体 CRUD 收口 ====================
   * 以下方法自 routes/products.ts:356-428 verbatim 迁入——A3 写收口后唯一残留的路由裸 SQL 例外。
   * 校验（HTTP 关注点）留在路由层；数据访问（SQL）统一收口到本仓库。 */

  /** 手动 CRUD 端点返回的变体列（与 P1-1 交付时一致，不含 source_data/is_active 等内部列） */
  private static readonly MANUAL_COLS =
    'id, product_id, title, sku, price, compare_at_price, currency, available, option1, option2, option3, position';

  /** 按 id 查变体（手动端点响应形状） */
  static findManualById(vid: number): any {
    return getDb().prepare(`SELECT ${VariantRepository.MANUAL_COLS} FROM product_variants WHERE id = ?`).get(vid);
  }

  /** 归属校验：返回 {id, product_id} 或 undefined */
  static findOwnership(vid: number): { id: number; product_id: number } | undefined {
    return getDb().prepare('SELECT id, product_id FROM product_variants WHERE id = ?').get(vid) as any;
  }

  /** 手动创建变体：变体行 + 首条价格历史，事务原子；返回新变体 id */
  static createManual(
    productId: number, sourceProductId: string | null, sourceUrl: string | null,
    data: {
      title: string; sku?: string | null; price: number | null; compare_at_price?: number | null;
      currency?: string | null; available?: any; option1?: string | null; option2?: string | null;
      option3?: string | null; position?: number | null;
    },
  ): number {
    const db = getDb();
    return db.transaction(() => {
      const r = db.prepare(
        `INSERT INTO product_variants (product_id, source_variant_id, source_product_id, title, sku, price, compare_at_price, currency, available, option1, option2, option3, position)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        productId, null, sourceProductId ?? null, data.title,
        data.sku ?? null, data.price, data.compare_at_price ?? null, data.currency || 'USD', data.available ?? null,
        data.option1 ?? null, data.option2 ?? null, data.option3 ?? null, data.position ?? 1,
      );
      const newVid = r.lastInsertRowid as number;
      db.prepare(
        `INSERT INTO variant_price_history (variant_id, product_id, price, compare_at_price, currency, available, source_url, crawled_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`
      ).run(newVid, productId, data.price, data.compare_at_price ?? null, data.currency || 'USD', data.available ?? null, sourceUrl ?? null);
      return newVid;
    })();
  }

  /** 手动更新变体：patch 键已由路由层白名单校验；自动补 updated_at */
  static updateManualFields(vid: number, patch: Record<string, any>): void {
    const entries = Object.entries(patch);
    if (entries.length === 0) return;
    const setSql = entries.map(([col]) => `${col} = ?`).join(', ');
    const params = entries.map(([, v]) => v);
    getDb().prepare(`UPDATE product_variants SET ${setSql}, updated_at = datetime('now') WHERE id = ?`).run(...params, vid);
  }

  /** 手动删除变体：先清 variant_price_history 关联再删变体，事务原子；返回删除行数 */
  static deleteManual(vid: number): number {
    const db = getDb();
    return db.transaction(() => {
      db.prepare('DELETE FROM variant_price_history WHERE variant_id = ?').run(vid);
      return db.prepare('DELETE FROM product_variants WHERE id = ?').run(vid).changes;
    })();
  }

  /* ==================== 阶段6（T4 / P-ARCH-1）：读路径收口 ====================
   * 以下方法 SQL 原样迁移自 routes/products.ts，行为 verbatim 等价，仅位置收口进 DAO。 */

  /** 某产品下全部活跃变体（按 position/id 排序），供 GET /:id 详情组装 variants。 */
  static findByProductId(productId: number): any[] {
    return getDb().prepare(
      'SELECT id, source_variant_id, source_product_id, title, sku, price, compare_at_price, currency, available, option1, option2, option3, position FROM product_variants WHERE product_id = ? AND is_active = 1 ORDER BY position ASC, id ASC'
    ).all(productId) as any[];
  }

  /** 某变体的价格历史时间序列（升序），供 GET /:id/variants/:vid/price-history。 */
  static findVariantPriceHistory(vid: number): any[] {
    return getDb().prepare(
      'SELECT id, variant_id, price, compare_at_price, currency, available, source_url, crawled_at FROM variant_price_history WHERE variant_id = ? ORDER BY crawled_at ASC'
    ).all(vid) as any[];
  }
}
