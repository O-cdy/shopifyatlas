/**
 * 博客持久化仓库（从 ProductRepository 拆分，去 God Class）
 *
 * 职责单一：站点级博客文章 + 产品↔博客关联的落库。
 * - preloadSiteMap：一次性预热 brand_sites → 内存 Map（R-A2，单次爬取 0 次额外 SELECT）
 * - persistBlogs：产品关联模式（写 blogs + product_blogs 关联）
 * - persistSiteBlogs：纯博客模式（只写 blogs，不建关联）
 *
 * 依赖方向：本仓库只依赖 getDb，不反向依赖 ProductRepository（无环）。
 */

import { getDb } from '../db.js';
import { buildInsert } from '../../utils/sql.js';

/**
 * 站点 id 缓存（R-A2）：
 * 模块级 Map，由 preloadSiteMap() 在**每次爬取批次**开头 clear + reload，
 * 故为 per-batch 上下文，而非进程级全局泄漏。persistBlogs / persistSiteBlogs
 * 命中它可做到单次爬取 0 次额外 SELECT；未预热（如单元测试路径）走兜底
 * SELECT 并回填此缓存。
 */
let siteIdCache = new Map<string, number>();

/** blogs 表 INSERT 列（persistBlogs / persistSiteBlogs 共享） */
const BLOG_COLS = ['site_id','brand_id','region','language','title','url','excerpt','published_at','created_at'] as const;

export class BlogRepository {
  /** R-A2：一次性预热 brand_sites → 内存 Map（详见 persistBlogs 注释） */
  static preloadSiteMap(): void {
    const db = getDb();
    const rows = db.prepare('SELECT id, brand_id, region, locale, is_primary FROM brand_sites').all() as Array<
      { id: number; brand_id: number; region: string; locale: string | null; is_primary: number }
    >;
    siteIdCache.clear();
    for (const r of rows) {
      if (r.locale) siteIdCache.set(`${r.brand_id}:${r.region}:${r.locale}`, r.id);
      if (r.is_primary) siteIdCache.set(`${r.brand_id}:${r.region}:__primary__`, r.id);
    }
  }

  /**
   * Phase A/C：将产品关联的博客写入独立 blogs 表（语言级实体）+ product_blogs 关联表（收口双写）。
   * - blogs 表：按 (brand_id, region, blog.locale) 反查 site_id；UNIQUE(COALESCE(site_id,-1), url) 幂等 upsert。
   * - language 冗余列存 bare lang（fr/en/de），便于跨品牌查「所有法语博客」(WHERE language='fr')。
   * - product_blogs：记录「产品 ↔ 博客」多对多关联，同一博客被多产品复用只存一行博客。
   * - site_id 反查失败（罕见）时以 NULL 兜底，不中断落库。
   * - site_id 全部走 preloadSiteMap 预热的内存 Map（R-A2），单次爬取内 0 次额外 SELECT。
   */
  static persistBlogs(productId: number, brandId: number, region: string, blogs: any[], reason = 'crawl'): void {
    if (!Array.isArray(blogs) || blogs.length === 0) return;
    const db = getDb();
    const upsert = db.prepare(
      buildInsert('blogs', [...BLOG_COLS]) +
      " ON CONFLICT(COALESCE(site_id, -1), url) DO UPDATE SET title = excluded.title, excerpt = excluded.excerpt, published_at = excluded.published_at RETURNING id"
    );
    const linkStmt = db.prepare(
      buildInsert('product_blogs', ['product_id', 'blog_id', 'reason', 'created_at']) +
      " ON CONFLICT(product_id, blog_id) DO NOTHING"
    );
    // 兜底：预热 Map 未命中时才回退 SELECT（例如 preloadSiteMap 未调用的单元测试路径）
    const siteStmt = db.prepare('SELECT id FROM brand_sites WHERE brand_id=? AND region=? AND locale=? LIMIT 1');
    const primaryStmt = db.prepare('SELECT id FROM brand_sites WHERE brand_id=? AND region=? AND is_primary=1 LIMIT 1');
    const reg = region || 'US';
    for (const b of blogs) {
      if (!b || !b.url) continue;
      const locale = (b.locale as string) || 'en-US';
      const bareLang = locale.split('-')[0].toLowerCase();
      let siteId = siteIdCache.get(`${brandId}:${reg}:${locale}`);
      if (siteId === undefined) siteId = siteIdCache.get(`${brandId}:${reg}:__primary__`);
      if (siteId === undefined) {
        const row = (siteStmt.get(brandId, reg, locale) as { id: number } | undefined)
          || (primaryStmt.get(brandId, reg) as { id: number } | undefined);
        siteId = row ? row.id : -1;
        siteIdCache.set(`${brandId}:${reg}:${locale}`, siteId);
      }
      const blogRow = upsert.get(
        siteId > 0 ? siteId : null,
        brandId,
        reg,
        bareLang,
        b.title || null,
        b.url,
        b.summary || null,
        b.publishDate || null,
        new Date().toISOString(),
      ) as { id: number } | undefined;
      if (blogRow && blogRow.id) linkStmt.run(productId, blogRow.id, reason, new Date().toISOString());
    }
  }

  /**
   * 博客独立模式（用户仅勾选「博客」、未勾「产品」）：只把站点级博客文章入库 blogs 表，
   * **不写** product_blogs 关联（无 productId，也不做关键词匹配）。
   * - 复用 preloadSiteMap 预热的内存 Map 解析 site_id（命中/primary/兜底 SELECT）。
   * - language 冗余列存 bare lang（fr/en/de），与 persistBlogs 保持一致。
   * - UNIQUE(COALESCE(site_id,-1), url) 幂等 upsert；返回入库条数。
   * 调用方需先确保 siteIdCache 已预热（如 BlogRepository.preloadSiteMap()）。
   */
  static persistSiteBlogs(brandId: number, region: string, locale: string, posts: any[]): number {
    if (!Array.isArray(posts) || posts.length === 0) return 0;
    const db = getDb();
    const upsert = db.prepare(
      buildInsert('blogs', [...BLOG_COLS]) +
      " ON CONFLICT(COALESCE(site_id, -1), url) DO UPDATE SET title = excluded.title, excerpt = excluded.excerpt, published_at = excluded.published_at"
    );
    const reg = region || 'US';
    const bareLang = (locale || 'en-US').split('-')[0].toLowerCase();
    let siteId = siteIdCache.get(`${brandId}:${reg}:${locale}`);
    if (siteId === undefined) siteId = siteIdCache.get(`${brandId}:${reg}:__primary__`);
    if (siteId === undefined) {
      const row = (db.prepare('SELECT id FROM brand_sites WHERE brand_id=? AND region=? AND locale=? LIMIT 1').get(brandId, reg, locale) as { id: number } | undefined)
        || (db.prepare('SELECT id FROM brand_sites WHERE brand_id=? AND region=? AND is_primary=1 LIMIT 1').get(brandId, reg) as { id: number } | undefined);
      siteId = row ? row.id : -1;
      if (siteId > 0) siteIdCache.set(`${brandId}:${reg}:${locale}`, siteId);
    }
    let count = 0;
    for (const b of posts) {
      if (!b || !b.url) continue;
      upsert.run(
        siteId > 0 ? siteId : null,
        brandId,
        reg,
        bareLang,
        b.title || null,
        b.url,
        b.summary || null,
        b.publishDate || null,
        new Date().toISOString(),
      );
      count++;
    }
    return count;
  }

  /** 按 id 取单条（存在性校验用） */
  static getById(id: number): { id: number } | undefined {
    return getDb().prepare('SELECT id FROM blogs WHERE id = ?').get(id) as { id: number } | undefined;
  }

  /**
   * P1-1（R-总-7）：手动创建博客（运营补录自主权）。
   * NOT NULL 必填：brand_id / region / language / url；其余可选。
   * 命中 UNIQUE(url) 抛错，由调用方转 409（与 update 行为一致）。
   */
  static create(data: {
    brand_id: number; region: string; language: string; url: string;
    title?: string; excerpt?: string; published_at?: string | null; image_url?: string; site_id?: number | null;
  }): number {
    const db = getDb();
    const r = db.prepare(
      `INSERT INTO blogs (site_id, brand_id, region, language, title, url, excerpt, published_at, image_url)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      data.site_id ?? null,
      data.brand_id,
      data.region,
      data.language,
      data.title || null,
      data.url,
      data.excerpt || null,
      data.published_at ?? null,
      data.image_url || null,
    );
    return r.lastInsertRowid as number;
  }

  /**
   * 编辑博客（白名单：title / excerpt / url / published_at / language）。
   * 命中 UNIQUE(url) 抛错，由调用方转 409（行为与 router 直写一致）。
   */
  static update(id: number, data: {
    title?: string; excerpt?: string; url?: string; published_at?: string; language?: string;
  }): void {
    const db = getDb();
    const fields: string[] = [];
    const params: any[] = [];
    if (data.title !== undefined) { fields.push('title = ?'); params.push(data.title || null); }
    if (data.excerpt !== undefined) { fields.push('excerpt = ?'); params.push(data.excerpt || null); }
    if (data.url !== undefined) {
      if (!data.url || !String(data.url).trim()) throw new Error('url 不能为空');
      fields.push('url = ?'); params.push(String(data.url).trim());
    }
    if (data.published_at !== undefined) { fields.push('published_at = ?'); params.push(data.published_at || null); }
    if (data.language !== undefined) { fields.push('language = ?'); params.push(String(data.language || '').toLowerCase() || null); }
    if (fields.length === 0) throw new Error('无可更新字段');
    params.push(id);
    db.prepare(`UPDATE blogs SET ${fields.join(', ')} WHERE id = ?`).run(...params);
  }

  /** 硬删除单条博客（FK cascade 清 product_blogs 关联） */
  static delete(id: number): number {
    const r = getDb().prepare('DELETE FROM blogs WHERE id = ?').run(id);
    return r.changes;
  }

  /** 批量硬删除（事务内逐条，返回成功/失败明细） */
  static deleteBatch(ids: number[]): Array<{ id: number; ok: boolean; reason?: string }> {
    const db = getDb();
    const tx = db.transaction((list: number[]) => {
      const results: Array<{ id: number; ok: boolean; reason?: string }> = [];
      for (const id of list) {
        const r = db.prepare('DELETE FROM blogs WHERE id = ?').run(id);
        results.push(r.changes > 0 ? { id, ok: true } : { id, ok: false, reason: '不存在' });
      }
      return results;
    });
    return tx(ids);
  }

  /* ==================== 阶段6（T4 / P-ARCH-1）：读路径收口 ====================
   * 以下方法 SQL 原样迁移自 routes/blogs.ts，行为 verbatim 等价，仅位置收口进 DAO。
   * SELECT_COLS / ORDER_BY 自路由层常量上移，供列表/导出/详情三处复用，消除重复片段。 */

  /** 列表列（含品牌名/站点 locale/url），供列表/导出/详情复用（原 routes/blogs.ts 模块常量） */
  private static readonly SELECT_COLS = `
    SELECT bl.id, bl.brand_id, bl.region, bl.language, bl.title, bl.url, bl.excerpt,
           bl.published_at, bl.image_url, bl.site_id, bl.created_at,
           b.name AS brand_name,
           bs.locale AS site_locale, bs.site_url AS site_url
    FROM blogs bl
    JOIN brands b ON b.id = bl.brand_id
    LEFT JOIN brand_sites bs ON bs.id = bl.site_id
  `;
  /** published_at 可空：空值排最后，其余按时间倒序（原 routes/blogs.ts 模块常量） */
  private static readonly ORDER_BY = 'ORDER BY (bl.published_at IS NULL), bl.published_at DESC, bl.id DESC';

  /** 列表总数（与 buildFilters 共用过滤条件） */
  static countByFilters(where: string, params: any[]): number {
    return (getDb().prepare(`SELECT COUNT(*) AS c FROM blogs bl WHERE ${where}`).get(...params) as { c: number }).c;
  }

  /** 列表数据（分页） */
  static findList(where: string, params: any[], pageSize: number, offset: number): any[] {
    return getDb().prepare(
      `${BlogRepository.SELECT_COLS} WHERE ${where} ${BlogRepository.ORDER_BY} LIMIT ? OFFSET ?`
    ).all(...params, pageSize, offset) as any[];
  }

  /** 导出数据（同过滤条件，不分页） */
  static findExportRows(where: string, params: any[]): any[] {
    return getDb().prepare(`${BlogRepository.SELECT_COLS} WHERE ${where} ${BlogRepository.ORDER_BY}`).all(...params) as any[];
  }

  /** 按 id 取详情（含品牌名/站点信息），供 GET /:id 与创建后回显 */
  static findByIdDetailed(id: number): any | undefined {
    return getDb().prepare(`${BlogRepository.SELECT_COLS} WHERE bl.id = ?`).get(id) as any;
  }

  /** facets：语言分布（跨全表，供筛选下拉稳定展示） */
  static facetsLanguages(): any[] {
    return getDb().prepare('SELECT language, COUNT(*) AS count FROM blogs GROUP BY language ORDER BY count DESC').all();
  }

  /** facets：品牌分布（含品牌名） */
  static facetsBrands(): any[] {
    return getDb().prepare(
      'SELECT bl.brand_id AS id, b.name, COUNT(*) AS count FROM blogs bl JOIN brands b ON b.id = bl.brand_id GROUP BY bl.brand_id ORDER BY count DESC'
    ).all();
  }

  /** facets：区域分布（路由层再拼 REGION_LABELS 标签） */
  static facetsRegions(): any[] {
    return getDb().prepare('SELECT region, COUNT(*) AS count FROM blogs GROUP BY region ORDER BY count DESC').all();
  }
}
