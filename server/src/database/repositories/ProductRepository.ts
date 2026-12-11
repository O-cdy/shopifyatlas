/**
 * 产品仓储（数据访问层）
 *
 * 拆分说明（P2）：原 681 行 God Class 已去职责化，重逻辑迁入专职仓库：
 *   - 博客持久化      → ./BlogRepository（preloadSiteMap / persistBlogs / persistSiteBlogs）
 *   - 变体 + 变体价史 → ./VariantRepository
 *   - 产品价史 + 回填 → ./PriceHistoryRepository
 * 本类仅保留：产品 CRUD、bulkInsert（编排：落产品→博客→价史→变体）、spec 推导、backfillSpecs。
 *
 * 阶段7 #432 / 5.3-#5（层向反转修复）：原 ProductModel 位于 database/models/ 却 import 三个
 * Repository，造成 models→repositories 反向依赖。现与 variants/blogs/price-history 同级迁入
 * repositories/，依赖方向修正为「Repository → 同级 Repository」（单向，无环），统一数据访问层。
 */

import { getDb } from '../db.js';
import { buildInsert, buildUpdate } from '../../utils/sql.js';
import { ProductType, CrawledProduct } from '../../crawler/types.js';
import { BlogRepository } from './BlogRepository.js';
import { VariantRepository } from './VariantRepository.js';
import { PriceHistoryRepository } from './PriceHistoryRepository.js';
// S1·跨栈单源：区域→规格、型号→功率 均来自 @cia/shared，与前端同源，杜绝漂移。
// P0·dedup_key 命名空间不变式：判定逻辑同在 @cia/shared（与 productParser / 迁移 020 同源）。
import { SPEC_TYPE_BY_REGION, KNOWN_MODEL_WATT, computeDedupKey } from '@cia/shared';

/* ==================== 产品列定义（S2·基础列 + 差量，根治三数组近重复漂移） ==================== */
/**
 * 产品写入的【基础列】（26 列）：INSERT / UPSERT-SET / BULK-UPDATE-SET 三写入路径共享。
 * 刻意不含两个「差量」列：
 *   - brand_id：UPSERT 按 id 定位、不改 brand_id；BULK-UPDATE 按 source_product_id 定位、需带 brand_id 归属。
 *   - updated_at：INSERT 不需要；两 SET 路径需写 updated_at。
 * 二者作为各路径「差量」在下方组合，彻底消除原先 3 份 27/28 列近重复数组的维护漂移
 * （此前改一列要同步 3 处，极易漏改导致占位符/参数错位）。
 *
 * ⚠️ 顺序铁律：下方组合必须保持与原数组【逐元素一致的顺序】，因为 buildUpdate 是
 * 位置式生成 `SET col=?`（见 utils/sql.ts），run() 的参数是各调用点按原顺序手写展开——
 * 顺序一旦错位，生成的 SQL 占位符与参数将偏移（静默写入错列）。故 updated_at 插在
 * last_crawled_at 之后、brand_id 置于行首，均与原数组顺序吻合。
 */
const PROD_BASE_COLS = [
  'name', 'url', 'category', 'sub_category', 'capacity_kwh', 'type',
  'price', 'original_price', 'currency', 'specs', 'description', 'image_urls',
  'seo_keywords', 'blogs', 'source_data_path', 'crawl_result_id', 'quality_flags',
  'region', 'power_watt', 'spec_type', 'is_bundle', 'last_crawled_at',
  'source_product_id', 'source_variant_id', 'source_handle', 'source_sku', 'dedup_key',
] as const;

// 差量中间件：基础列 + updated_at（插在 last_crawled_at 之后，保持与原数组一致顺序）。
const PROD_BASE_PLUS_UPDATED = [
  ...PROD_BASE_COLS.slice(0, PROD_BASE_COLS.indexOf('last_crawled_at') + 1),
  'updated_at',
  ...PROD_BASE_COLS.slice(PROD_BASE_COLS.indexOf('last_crawled_at') + 1),
] as const;

/** INSERT 列 = 基础列前加 brand_id（行首，归属/定位键） */
const PROD_INSERT_COLS = ['brand_id', ...PROD_BASE_COLS] as const;
/** UPSERT SET 列 = 基础列 + updated_at（不含 brand_id：按 id 定位不改 brand_id） */
const PROD_UPSERT_SET_COLS = PROD_BASE_PLUS_UPDATED;
/** BULK UPDATE SET 列 = 基础列前加 brand_id + updated_at */
const PROD_BULK_UPDATE_SET_COLS = ['brand_id', ...PROD_BASE_PLUS_UPDATED] as const;

/**
 * P0（#632）：产品稳定身份键，与迁移 018/020 的 dedup_key 公式一致。
 *
 * ⚠️ 判定逻辑已上移至 @cia/shared（identity.ts）—— 禁止在本文件重写。
 * 原因：此前本函数用 `if (spid) return 'P:' + spid` 不做数字校验，于是 HTML/LD-JSON 回退路径
 * 写入的 mpn / handle（如 `canvas-bag`）也占用了 `P:` 通道，与真 ID `P:9610080911690`
 * 错开命名空间 → UNIQUE(brand_id, dedup_key) 失效 → Anker 累积 941 条重复副本（#645）。
 */

/* ==================== F5：power_watt / spec_type 推导 ==================== */
// SPEC_TYPE_BY_REGION / KNOWN_MODEL_WATT 已上移至 @cia/shared（见顶部 import），
// 与前端 SPEC_TYPE_MAP / KNOWN_MODEL_SPECS 同源，改动只需改 shared 一处。

/** 从名称解析额定功率(W)：先匹配已知型号，再回退名称中的 "XXX W" 数字 */
function extractWattFromName(name?: any): number | null {
  for (const [model, watt] of Object.entries(KNOWN_MODEL_WATT)) {
    const pattern = new RegExp(`\\b${model.replace(/\+/g, '\\+')}\\b`, 'i');
    if (pattern.test(name)) return watt || null;
  }
  const m = name?.match(/(\d+(?:\.\d+)?)\s*[wW][a-zA-Z]*(?:\s*[hH])?/);
  if (m) { const v = parseFloat(m[1]); if (!isNaN(v)) return v; }
  return null;
}

/** F5：推导额定功率(W)；优先 specs.outputPower，回退名称解析；失败回落 null */
function derivePowerWatt(name?: any, specs?: any): number | null {
  const op = specs?.outputPower;
  if (typeof op === 'string') {
    const m = op.match(/(\d+(?:\.\d+)?)\s*[wW]/);
    if (m) { const v = parseFloat(m[1]); if (!isNaN(v)) return v; }
  }
  return extractWattFromName(name);
}

/** F5：从爬取区域推导规格类型；无区域回落 null */
function deriveSpecType(region?: any): string | null {
  if (!region) return null;
  return SPEC_TYPE_BY_REGION[region] || null;
}

export interface ProductRow {
  id: number;
  brand_id: number;
  name: string;
  url: string | null;
  category: string;
  sub_category: string;
  capacity_kwh: number | null;
  type: string;
  price: number | null;
  original_price: number | null;
  currency: string;
  specs: string | null;           // JSON
  description: string | null;
  image_urls: string | null;      // JSON
  seo_keywords: string | null;    // JSON
  blogs: string | null;           // JSON
  source_data_path: string | null;
  crawl_result_id: number | null;
  quality_flags: string | null;     // JSON 数组：missing_price/missing_image/missing_capacity/missing_specs
  is_bundle: number;
  is_active: number;
  last_crawled_at: string | null;
  created_at: string;
  updated_at: string;
}

export class ProductRepository {
  /** 根据ID查找单个产品 */
  static findById(id: number): ProductRow | undefined {
    return getDb().prepare('SELECT * FROM products WHERE id = ?').get(id) as ProductRow | undefined;
  }

  /** 根据URL查找产品 */
  static findByUrl(url: string): ProductRow | undefined {
    return getDb().prepare('SELECT * FROM products WHERE url = ?').get(url) as ProductRow | undefined;
  }

  /**
   * 创建或更新产品（upsert by URL）
   */
  static upsert(product: Partial<CrawledProduct> & { brandId: number; crawlResultId?: number }): ProductRow {
    const db = getDb();
    const existing = product.url ? this.findByUrl(product.url) : null;

    const now = new Date().toISOString();
    const dk = computeDedupKey(product);

    if (existing) {
      // 更新
      // R-S2-2 修复：SET 列表第 2 列是 url，此前参数漏传 url 导致占位符与参数错位
      // （name 之后所有值静默写入错列 / better-sqlite3 报参数数不符）。
      // UPDATE 路径按 url 命中 existing，url 语义不变，仍须按列序补齐。
      db.prepare(buildUpdate('products', [...PROD_UPSERT_SET_COLS], ['id'])).run(
        product.name,
        product.url || existing.url,
        product.category,
        product.subCategory,
        product.capacityKwh ?? null,
        product.type,
        product.price ?? null,
        product.originalPrice ?? null,
        product.currency || 'USD',
        JSON.stringify(product.specs || {}),
        product.description || null,
        JSON.stringify(product.images || []),
        JSON.stringify(product.seoKeywords || []),
        JSON.stringify(product.blogs || []),
        product.sourceDataPath || null,
        product.crawlResultId ?? null,
        JSON.stringify(product.qualityFlags || []),
        product.region || 'US',
        (typeof product.powerWatt === 'number' ? product.powerWatt : derivePowerWatt(product.name, product.specs)),
        (product.specType || deriveSpecType(product.region)),
        product.type === ProductType.BUNDLE ? 1 : 0,
        now,
        now,
        product.sourceProductId || null,
        product.sourceVariantId || null,
        product.sourceHandle || null,
        product.sourceSku || null,
        dk,
        existing.id
      );

      const updated = this.findById(existing.id)!;
      PriceHistoryRepository.recordPriceHistory(updated.id, product.price ?? null, product.currency || 'USD', product.url || null);
      return updated;
    } else {
      // 插入
      const result = db.prepare(buildInsert('products', [...PROD_INSERT_COLS])).run(
        product.brandId,
        product.name,
        product.url || null,
        product.category,
        product.subCategory,
        product.capacityKwh ?? null,
        product.type,
        product.price ?? null,
        product.originalPrice ?? null,
        product.currency || 'USD',
        JSON.stringify(product.specs || {}),
        product.description || null,
        JSON.stringify(product.images || []),
        JSON.stringify(product.seoKeywords || []),
        JSON.stringify(product.blogs || []),
        product.sourceDataPath || null,
        product.crawlResultId ?? null,
        JSON.stringify(product.qualityFlags || []),
        product.region || 'US',
        (typeof product.powerWatt === 'number' ? product.powerWatt : derivePowerWatt(product.name, product.specs)),
        (product.specType || deriveSpecType(product.region)),
        product.type === ProductType.BUNDLE ? 1 : 0,
        now,
        product.sourceProductId || null,
        product.sourceVariantId || null,
        product.sourceHandle || null,
        product.sourceSku || null,
        dk
      );

      const created = this.findById(result.lastInsertRowid as number)!;
      PriceHistoryRepository.recordPriceHistory(created.id, product.price ?? null, product.currency || 'USD', product.url || null);
      return created;
    }
  }

  /** 获取所有活跃产品(用于分析) */
  static findAllActive(): ProductRow[] {
    return getDb().prepare(
      'SELECT p.*, b.name as brand_name FROM products p JOIN brands b ON p.brand_id = b.id WHERE p.is_active = 1'
    ).all() as ProductRow[];
  }

  /** 按品牌统计产品数量 */
  static countByBrand(): Array<{ brand_id: number; brand_name: string; count: number }> {
    return getDb().prepare(`
      SELECT p.brand_id, b.name as brand_name, COUNT(p.id) as count
      FROM products p JOIN brands b ON p.brand_id = b.id
      WHERE p.is_active = 1 GROUP BY p.brand_id ORDER BY b.sort_order
    `).all() as any[];
  }

  /* ==================== 阶段6（T4 / P-ARCH-1）：读路径收口 ====================
   * 以下方法 SQL 原样迁移自 routes/products.ts，行为 verbatim 等价，仅位置收口进 DAO。
   * 动态片段（whereSQL / orderCol / orderDir）均由路由层经白名单校验后传入，
   * 仓库内不做拼接安全假设，沿用原路由的参数化与校验边界。 */

  /** 产品列表总数（与 GET / 共用 buildProductFilters 生成的 whereSQL + params）。 */
  static countByFilters(whereSQL: string, params: any[]): number {
    const row = getDb().prepare(
      `SELECT COUNT(*) as total FROM products p JOIN brands b ON p.brand_id = b.id ${whereSQL}`
    ).get(...params) as { total: number };
    return row.total;
  }

  /**
   * 阶段C(#456)：分面计数 —— 在「排除 dim 自身」的筛选条件下，按 dim 维度统计各取值命中数，
   * 供前端筛选下拉预显（避免盲筛）。dim 来自固定白名单（与 orderCol 同模式，非用户输入，安全插值）。
   * quality_flags 为多值 JSON，语义与单列不同，本方法不覆盖，改由 qualityFacetCounts 处理（#461）。
   */
  static facetCounts(
    dim: 'brand' | 'category' | 'sub_category' | 'type' | 'region',
    whereSQL: string,
    params: any[],
  ): Array<{ value: string; count: number }> {
    const col = dim === 'brand' ? 'b.name' : `p.${dim}`;
    const rows = getDb().prepare(`
      SELECT ${col} as value, COUNT(*) as count
      FROM products p JOIN brands b ON p.brand_id = b.id
      ${whereSQL}
      GROUP BY ${col}
      ORDER BY count DESC, value ASC
    `).all(...params) as Array<{ value: string | null; count: number }>;
    return rows
      .filter(r => r.value !== null && r.value !== '')
      .map(r => ({ value: String(r.value), count: r.count }));
  }

  /**
   * 阶段2(#461)：质量维度分面计数。质量不是单列枚举（多值 JSON + 列空形态叠加），无法 GROUP BY，
   * 故按候选值逐个套用「与列表筛选完全相同的谓词」做条件计数，一次全表扫描用 CASE WHEN 聚合出全部候选值。
   *
   * 谓词由调用方从 database/productQuality.ts 取得（本仓库不复写判据，避免第二份口径）；
   * 其 SQL 片段为固定字面量、变量部分一律走 ? 参数，故拼接安全。
   *
   * 【占位符顺序】SQLite 按 ? 在 SQL 文本中的出现次序绑定，SELECT 子句在 WHERE 之前，
   * 因此必须「先展开各候选谓词的参数，再接 whereSQL 的参数」，顺序颠倒会静默算错而不报错。
   *
   * 零命中的候选值保留 count:0（不过滤），让下拉能明确显示「(0)」。
   */
  static qualityFacetCounts(
    whereSQL: string,
    params: any[],
    variants: ReadonlyArray<{ value: string; sql: string; params: any[] }>,
  ): Array<{ value: string; count: number }> {
    if (variants.length === 0) return [];
    const selects = variants.map((v, i) => `SUM(CASE WHEN ${v.sql} THEN 1 ELSE 0 END) as c${i}`).join(', ');
    const selectParams = variants.flatMap(v => v.params);
    const row = getDb().prepare(`
      SELECT ${selects}
      FROM products p JOIN brands b ON p.brand_id = b.id
      ${whereSQL}
    `).get(...selectParams, ...params) as Record<string, number | null> | undefined;
    return variants.map((v, i) => ({ value: v.value, count: Number(row?.[`c${i}`] ?? 0) }));
  }

  /** 产品列表数据（含变体计数 LEFT JOIN，按白名单列排序）。 */
  static listByFilters(opts: {
    whereSQL: string; params: any[]; orderCol: string; orderDir: string; limit: number; offset: number;
  }): any[] {
    const { whereSQL, params, orderCol, orderDir, limit, offset } = opts;
    return getDb().prepare(`
      SELECT p.*, b.name as brand_name, COALESCE(vc.cnt, 0) as variant_count
      FROM products p JOIN brands b ON p.brand_id = b.id
      LEFT JOIN (SELECT product_id, COUNT(*) cnt FROM product_variants WHERE is_active = 1 GROUP BY product_id) vc ON vc.product_id = p.id
      ${whereSQL}
      ORDER BY ${orderCol} ${orderDir}
      LIMIT ? OFFSET ?
    `).all(...params, limit, offset) as any[];
  }

  /** 产品导出行（同筛选条件、不分页；列与 GET /export 完全一致）。 */
  static exportRows(whereSQL: string, params: any[]): any[] {
    return getDb().prepare(`
      SELECT p.id, b.name AS brand_name, p.name, p.url, p.category, p.sub_category, p.type,
             p.price, p.original_price, p.currency, p.capacity_kwh, p.power_watt, p.spec_type,
             p.region, p.is_bundle, p.last_crawled_at, p.quality_flags, p.created_at, p.updated_at,
             COALESCE(vc.cnt, 0) AS variant_count
      FROM products p JOIN brands b ON p.brand_id = b.id
      LEFT JOIN (SELECT product_id, COUNT(*) cnt FROM product_variants WHERE is_active = 1 GROUP BY product_id) vc ON vc.product_id = p.id
      ${whereSQL}
      ORDER BY p.brand_id, p.name
    `).all(...params) as any[];
  }

  /** 产品溯源元信息（id/name/url/source_data_path），供 GET /:id/source。 */
  static findSourceMetaById(id: number): { id: number; name: string; url: string; source_data_path: string } | undefined {
    return getDb().prepare(
      'SELECT id, name, url, source_data_path FROM products WHERE id = ?'
    ).get(id) as any;
  }

  /** 产品下全部活跃变体（按 position/id 排序），供 GET /:id 详情。
   *  委托 VariantRepository.findByProductId（同一条 SQL，变体逻辑在 VariantRepository 单源）。 */
  static findVariantsByProductId(productId: number): any[] {
    return VariantRepository.findByProductId(productId);
  }

  /** 各区域产品数（供 /api/regions 灰显判定；R-S5-1 从 catalog.ts 收口） */
  static regionCounts(): Record<string, number> {
    const rows = getDb().prepare('SELECT region, COUNT(*) c FROM products GROUP BY region').all() as Array<{ region: string; c: number }>;
    const map: Record<string, number> = {};
    for (const r of rows) map[r.region] = r.c;
    return map;
  }

  /** 删除产品 */
  static delete(id: number): boolean {
    const result = getDb().prepare('UPDATE products SET is_active = 0 WHERE id = ?').run(id);
    return result.changes > 0;
  }

  /**
   * 更新产品字段（内联编辑）
   * 允许修改：name, category, sub_category, capacity_kwh, type, price,
   *           original_price, power_watt, spec_type, specs
   */
  static update(id: number, data: {
    name?: string; category?: string; sub_category?: string;
    capacity_kwh?: number | null; type?: string;
    price?: number | null; original_price?: number | null;
    power_watt?: number | null; spec_type?: string;
    specs?: Record<string, any> | string | null;
  }): ProductRow | undefined {
    const db = getDb();
    const existing = this.findById(id);
    if (!existing) return undefined;

    const allowed = ['name', 'category', 'sub_category', 'capacity_kwh', 'type',
      'price', 'original_price', 'power_watt', 'spec_type', 'specs'];
    const sets: string[] = [];
    const params: any[] = [];

    for (const [k, v] of Object.entries(data)) {
      if (!allowed.includes(k)) continue;
      // undefined 表示“不修改该字段”；null 仅用于可空列（清空）
      if (v === undefined) continue;
      if (k === 'specs' && typeof v === 'object') {
        sets.push(`${k} = ?`);
        params.push(JSON.stringify(v));
      } else {
        sets.push(`${k} = ?`);
        params.push(v ?? null);
      }
    }

    if (sets.length === 0) return existing;

    sets.push('updated_at = ?');
    params.push(new Date().toISOString());
    params.push(id);

    db.prepare(`UPDATE products SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    return this.findById(id);
  }

  /**
   * P1-1（R-总-7）：手动创建产品（运营补录自主权）。
   * 白名单 + 可选字段；NOT NULL 基础列（brand_id/name/category/sub_category/type）必填，
   * 其余列缺省走 DB 默认值（currency='USD'/is_active=1/region='US'/spec_type='未识别'）。
   * 与 bulkInsert 解耦：此处是「单条人工录入」，不需要去重键/变体级联，逻辑独立、易验证。
   */
  static create(data: {
    brandId: number; name: string; category: string; sub_category: string; type: string;
    url?: string; capacity_kwh?: number; price?: number; original_price?: number; currency?: string;
    specs?: any; description?: string; image_urls?: any; seo_keywords?: any; is_bundle?: number;
    region?: string; power_watt?: number; spec_type?: string; source_handle?: string; source_sku?: string;
    source_product_id?: string; source_variant_id?: string; crawl_result_id?: number;
  }): number {
    const db = getDb();
    const cols = ['brand_id', 'name', 'category', 'sub_category', 'type'];
    const vals: any[] = [data.brandId, data.name, data.category, data.sub_category, data.type];
    const push = (col: string, v: any) => { cols.push(col); vals.push(v); };

    if (data.url !== undefined) push('url', data.url);
    if (data.capacity_kwh !== undefined) push('capacity_kwh', data.capacity_kwh);
    if (data.price !== undefined) push('price', data.price);
    if (data.original_price !== undefined) push('original_price', data.original_price);
    if (data.currency !== undefined) push('currency', data.currency);
    if (data.specs !== undefined) push('specs', JSON.stringify(data.specs ?? {}));
    if (data.description !== undefined) push('description', data.description);
    if (data.image_urls !== undefined) push('image_urls', JSON.stringify(data.image_urls ?? []));
    if (data.seo_keywords !== undefined) push('seo_keywords', JSON.stringify(data.seo_keywords ?? []));
    if (data.is_bundle !== undefined) push('is_bundle', data.is_bundle);
    if (data.region !== undefined) push('region', data.region);
    if (data.power_watt !== undefined) push('power_watt', data.power_watt);
    if (data.spec_type !== undefined) push('spec_type', data.spec_type);
    if (data.source_handle !== undefined) push('source_handle', data.source_handle);
    if (data.source_sku !== undefined) push('source_sku', data.source_sku);
    if (data.source_product_id !== undefined) push('source_product_id', data.source_product_id);
    if (data.source_variant_id !== undefined) push('source_variant_id', data.source_variant_id);
    if (data.crawl_result_id !== undefined) push('crawl_result_id', data.crawl_result_id);

    // P0（#632）：手动录入同样写入稳定身份键，受 UNIQUE(brand_id, dedup_key) 约束保护。
    const dk = computeDedupKey(data);
    push('dedup_key', dk);

    const r = db.prepare(buildInsert('products', cols)).run(...vals);
    return r.lastInsertRowid as number;
  }

  /**
   * D-2：任务级联清理——解除产品与指定爬取任务的关联。
   * 保留产品数据，仅置空 crawl_result_id（产品是任务产出，不随任务消失）。
   * ref 兼容 task_id（字符串）或自增 id（数字）。
   */
  static detachFromCrawlTask(ref: string | number): void {
    getDb().prepare(
      'UPDATE products SET crawl_result_id = NULL WHERE crawl_result_id = ? OR crawl_result_id IN (SELECT id FROM crawl_tasks WHERE task_id = ?)'
    ).run(ref, ref);
  }

  /**
   * 批量写入产品 + 变体级落库。
   *
   * ⚠️ 去重键重构（R14）：此前用 INSERT...ON CONFLICT(url)，
   *   handle 一旦变更即产生新行、旧 price_history 悬空。
   *   现改为：先按 (brand_id, source_product_id) 查（平台商品 ID 跨爬稳定），
   *   命中则就地 UPDATE（含 url，故 URL 变更不丢历史、不违唯一约束）；
   *   未命中才 INSERT。url 仍作兜底查。
   *
   * ⚠️ 变体级（R14）：每产品附带的 variants[] 逐条 upsert 进
   *   product_variants，并逐变体记录 variant_price_history（委托 VariantRepository）。
   *   组合品（bundle）每个 SKU 的独立价与其趋势现在都可追踪。
   */
  static bulkInsert(products: Array<Partial<CrawledProduct> & { brandId: number; crawlResultId?: number }>): number {
    const db = getDb();
    const findById = db.prepare('SELECT id FROM products WHERE brand_id=? AND source_product_id=?');
    const findByUrl = db.prepare('SELECT id FROM products WHERE url=?');
    const findByDedupKey = db.prepare('SELECT id FROM products WHERE brand_id=? AND dedup_key=?');
    const updateStmt = db.prepare(
      buildUpdate('products', [...PROD_BULK_UPDATE_SET_COLS], ['id'])
    );
    const insertStmt = db.prepare(
      buildInsert('products', [...PROD_INSERT_COLS])
    );

    // R-A2：一次性预热 brand_sites → 内存 Map，BlogRepository.persistBlogs 内 0 次额外 site_id SELECT
    BlogRepository.preloadSiteMap();
    const now = new Date().toISOString();
    let count = 0;
    const tx = db.transaction((items) => {
      for (const p of items) {
        const brandId = p.brandId;
        const url = p.url || null;
        // R-A1 收口双写：博客统一落 blogs + product_blogs 表，products.blogs JSON 停写（恒 '[]'）
        const blogsJson = '[]';
        // P0（#632）：优先按稳定身份键 dedup_key 去重（硬约束兜底），再回退 spid/url 旧路径。
        const dk = computeDedupKey(p);
        const exist = findByDedupKey.get(brandId, dk)
          || (p.sourceProductId ? findById.get(brandId, p.sourceProductId) : null)
          || (url ? findByUrl.get(url) : null);
        let productId: number;
        if (exist) {
          updateStmt.run(
            brandId, p.name, url, p.category, p.subCategory,
            p.capacityKwh ?? null, p.type, p.price ?? null,
            p.originalPrice ?? null, p.currency || 'USD',
            JSON.stringify(p.specs || {}), p.description || null,
            JSON.stringify(p.images || []), JSON.stringify(p.seoKeywords || []),
            blogsJson, p.sourceDataPath || null,
            p.crawlResultId ?? null, JSON.stringify(p.qualityFlags || []),
            p.region || 'US',
            (typeof p.powerWatt === 'number' ? p.powerWatt : derivePowerWatt(p.name, p.specs)),
            (p.specType || deriveSpecType(p.region)),
            p.type === ProductType.BUNDLE ? 1 : 0, now, now,
            p.sourceProductId || null,
            p.sourceVariantId || null,
            p.sourceHandle || null,
            p.sourceSku || null,
            dk,
            (exist as any).id
          );
          productId = (exist as any).id;
        } else {
          const r = insertStmt.run(
            brandId, p.name, url, p.category, p.subCategory,
            p.capacityKwh ?? null, p.type, p.price ?? null,
            p.originalPrice ?? null, p.currency || 'USD',
            JSON.stringify(p.specs || {}), p.description || null,
            JSON.stringify(p.images || []), JSON.stringify(p.seoKeywords || []),
            blogsJson, p.sourceDataPath || null,
            p.crawlResultId ?? null, JSON.stringify(p.qualityFlags || []),
            p.region || 'US',
            (typeof p.powerWatt === 'number' ? p.powerWatt : derivePowerWatt(p.name, p.specs)),
            (p.specType || deriveSpecType(p.region)),
            p.type === ProductType.BUNDLE ? 1 : 0, now,
            p.sourceProductId || null,
            p.sourceVariantId || null,
            p.sourceHandle || null,
            p.sourceSku || null,
            dk
          );
          productId = r.lastInsertRowid as number;
        }
        // 博客写入 blogs + product_blogs 表（Phase A/C）：委托 BlogRepository
        BlogRepository.persistBlogs(productId, brandId, p.region || 'US', (p.blogs as any[]) || []);
        // 产品级价格历史（代表价 = 变体最低价），供趋势图（委托 PriceHistoryRepository）
        PriceHistoryRepository.recordPriceHistory(productId, p.price ?? null, p.currency || 'USD', url);
        // 变体级：逐 SKU 落库 + 价格历史（委托 VariantRepository）
        VariantRepository.persistVariants(productId, brandId, p.sourceProductId || null, p as any, url);
        count++;
      }
    });

    tx(products);
    return count;
  }

  /**
   * 单产品价格历史记录（委托 PriceHistoryRepository）。
   * 保留为 Model 稳定公开 API：upsert 内部与测试均经此路径触发价史写入，
   * 实际插入/三层去重逻辑在 PriceHistoryRepository。
   */
  static recordPriceHistory(productId: number, price: number | null, currency: string, sourceUrl: string | null): void {
    PriceHistoryRepository.recordPriceHistory(productId, price, currency, sourceUrl);
  }

  /**
   * 存量回填：为尚无任何价格历史的活跃产品补一条「当前价」首记录，
   * 使趋势图在下次重爬前也有数据起点。已含历史的跳过（幂等可重跑）。
   * （实际写入委托 PriceHistoryRepository，保持脚本 ProductRepository.backfillPriceHistory() 调用不变）
   */
  static backfillPriceHistory(): { total: number; inserted: number } {
    return PriceHistoryRepository.backfillPriceHistory();
  }

  /**
   * F5：回填存量产品的 power_watt / spec_type（仅当为空时），幂等可重跑。
   * 复用与写入路径一致的推导逻辑，保证爬取与回填结果一致。
   */
  static backfillSpecs(): { total: number; updated: number } {
    const db = getDb();
    const rows = db.prepare(
      'SELECT id, name, region, specs, power_watt, spec_type FROM products WHERE is_active = 1'
    ).all() as Array<{ id: number; name: string; region: string | null; specs: string | null; power_watt: number | null; spec_type: string | null }>;

    const upd = db.prepare('UPDATE products SET power_watt = ?, spec_type = ?, updated_at = ? WHERE id = ?');
    const now = new Date().toISOString();
    let updated = 0;

    for (const r of rows) {
      let parsedSpecs: { outputPower?: string } | null = null;
      if (r.specs) {
        try { parsedSpecs = JSON.parse(r.specs); } catch { parsedSpecs = null; }
      }
      const watt = (r.power_watt != null && r.power_watt !== 0)
        ? r.power_watt
        : derivePowerWatt(r.name, parsedSpecs);
      const stype = r.spec_type || deriveSpecType(r.region);

      const wattChanged = watt != null && watt !== r.power_watt;
      const specChanged = !!stype && stype !== r.spec_type;
      if (wattChanged || specChanged) {
        upd.run(watt, stype, now, r.id);
        updated++;
      }
    }
    return { total: rows.length, updated };
  }

  /**
   * 硬删除产品（FK cascade 清 price_history / product_variants / variant_price_history / product_blogs）。
   * 从 products.ts router 收口而来：此前 router 直写 `DELETE FROM products`，
   * 现统一经本 DAO（行为零变化）。
   */
  static hardDelete(id: number): boolean {
    const r = getDb().prepare('DELETE FROM products WHERE id = ?').run(id);
    return r.changes > 0;
  }

  /**
   * 批量硬删除（事务内逐条校验存在性；不存在记失败原因，不中断其余）。
   * 从 products.ts `/batch-delete` router 收口而来。
   */
  static hardDeleteBatch(ids: number[]): Array<{ id: number; ok: boolean; reason?: string }> {
    const db = getDb();
    const tx = db.transaction((list: number[]) => {
      const results: Array<{ id: number; ok: boolean; reason?: string }> = [];
      for (const id of list) {
        const exist = db.prepare('SELECT id FROM products WHERE id = ?').get(id);
        if (!exist) { results.push({ id, ok: false, reason: '不存在' }); continue; }
        db.prepare('DELETE FROM products WHERE id = ?').run(id);
        results.push({ id, ok: true });
      }
      return results;
    });
    return tx(ids);
  }
}
