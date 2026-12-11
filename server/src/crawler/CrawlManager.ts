/**
 * 爬虫管理器
 *
 * 负责协调4个品牌的爬虫，控制并发和进度汇总。
 * 支持：
 *  - 数据溯源：每个产品记录 crawl_result_id（关联爬取任务）
 *  - 断点续跑：通过 _checkpoint.json 记录已完成品牌，中断后可跳过
 */

import { EventEmitter } from 'events';
import path from 'path';
import fs from 'fs';
import { Brand, CrawlStartRequest, CrawledProduct, CrawlProgressEvent } from './types.js';
import { getPolitenessPolicy } from './PolitenessPolicy.js';
import { getRuntimeBrandKeys, toExecBrandKey, dispName } from '../services/brandKeys.js';
import { BaseCrawler } from './BaseCrawler.js';
import { GenericShopifyCrawler } from './GenericShopifyCrawler.js';
import { ProductRepository } from '../database/repositories/ProductRepository.js';
import { BlogRepository } from '../database/repositories/BlogRepository.js';
import { CrawlTaskRepository } from '../database/repositories/CrawlTaskRepository.js';
import { getDb } from '../database/db.js';
import { getDataDir } from '../utils/fileUtils.js';
import logger from '../utils/logger.js';
import { ALLOWED_REGIONS } from '../regions.js';

/** 品牌键归一化 —— 单一真相源在 services/brandKeys（brands.brand_key，迁移 023）。
 * 此前本地 KNOWN_BRAND_KEYS 是 4 品牌静态映射，改名即漂移；现改为读 DB 真源。
 * null 语义保留：空串 → null（调用方据此跳过无效品牌）。 */
function normalizeBrandKey(b: string): string | null {
  const key = toExecBrandKey(b || '');
  return key || null;
}

interface Checkpoint {
  taskId?: number;
  brands: string[];
  /** 已完成品牌（兼容旧续跑逻辑） */
  completed: string[];
  /** 已完成「品牌×区域」组（如 'bluetti:CA'），粒度比品牌更细 —— 续跑按组跳过 */
  completedGroups: string[];
  /** 原始请求快照（brands/regions/siteIds/types），供续跑忠实重建任务 */
  request?: { brands?: string[]; regions?: string[]; types?: string[]; siteIds?: number[] };
  status: 'running' | 'cancelled' | 'completed';
  startedAt: string;
  updatedAt: string;
}

export class CrawlManager extends EventEmitter {
  /** 爬虫缓存：按 brand 复用实例（配置驱动工厂生成，不再写死 4 个子类） */
  private crawlerCache: Map<string, BaseCrawler> = new Map();
  /** P1：品牌展示名动态映射（键=归一化品牌键，值=brands.name）；execute 时从 DB 填充 */
  private dynamicBrandNames = new Map<string, string>();
  /** 已绑定进度转发的爬虫实例（避免重复监听） */
  private attachedCrawlers = new Set<BaseCrawler>();
  /** 取消标志：被置 true 后，爬取循环在「品牌×区域」组边界停止 */
  aborted = false;
  private currentCheckpointKey = 'default';

  constructor() {
    super();
  }

  /**
   * 配置驱动爬虫工厂：按品牌返回对应爬虫实例（按 brand 缓存复用）。
   * P1（D3）：所有品牌统一走 GenericShopifyCrawler —— Anker 亦为 Shopify 建站
   * （仅禁用 /products.json 与 /cart.js 接口），由 autoProbe 探测后自动回退到
   * ShopifyJS / DomRender 策略，无需专用子类。站点 URL 来自 brand_sites（运行时注入）。
   */
  private async getCrawler(
    brand: string,
    job: { siteUrl: string; region: string; locale: string },
  ): Promise<BaseCrawler | null> {
    const cached = this.crawlerCache.get(brand);
    if (cached) {
      // #260：确保取消回调始终指向当前 manager 实例的最新 aborted 状态
      cached.abortCheck = () => this.aborted;
      return cached;
    }

    const crawler: BaseCrawler = new GenericShopifyCrawler({
      brand,
      brandDisplayName: this.getBrandDisplayName(brand),
      baseUrl: job.siteUrl,
      region: job.region,
      locale: job.locale,
    });
    // 自动探测平台与接口能力（best-effort；决定 JSON 批量 / .js / DOM 回退策略）
    await (crawler as unknown as GenericShopifyCrawler).autoProbe();

    // 进度事件转发（同一实例仅绑定一次）
    if (!this.attachedCrawlers.has(crawler)) {
      crawler.on('progress', (event: CrawlProgressEvent) => this.emit('progress', event));
      this.attachedCrawlers.add(crawler);
    }

    this.crawlerCache.set(brand, crawler);
    // #260：注入取消信号回调，使 /api/crawl/cancel 能及时中断该爬虫的重试/退避循环
    crawler.abortCheck = () => this.aborted;
    return crawler;
  }

  /**
   * 执行全量爬取或指定品牌爬取
   * @param request.brands 目标品牌
   * @param request.crawlTaskId 关联爬取任务ID（溯源）
   * @param request.resumeFrom 断点续跑：已完成的品牌（跳过）
   * @param request.checkpointKey 检查点标识（默认 default）
   */
  async execute(request: CrawlStartRequest  ): Promise<{
    totalProducts: number;
    byBrand: Record<string, number>;
    warnings: string[];
  }> {
    // 限流模式（UI「全量爬取（限流模式）」）：每任务覆盖同 host 最小请求间隔。
    // 每次执行都显式设置（传入则覆盖、未传则复位到环境变量），避免跨任务污染单例。
    getPolitenessPolicy().setMinGapMs(
      (typeof request.minGapMs === 'number' && request.minGapMs >= 200) ? request.minGapMs : null
    );

    // 品牌名归一化：兼容枚举值(bluetti)与展示名(Bluetti/Anker Solix)。
    // P1：未知品牌不再返回 null（此前会导致 URL 接入的新品牌站点被静默丢弃），
    //     统一返回小写原名作为品牌键（Brand 为 string 枚举，运行时即字符串键）。
    const toBrand = (b: string): string | null =>
      normalizeBrandKey(b);

    // #600：预先判定是否「显式站点模式」。siteIds-only（brands=[]）的语义是"仅爬指定站点、不补主站"，
    // 因此不可回退全品牌，否则会把未勾选的竞品品牌也拉进执行集（历史 bug：只勾 anker 却跑 4 品牌）。
    const explicitSiteIds = Array.isArray(request.siteIds) && request.siteIds.length > 0;

    const targetBrands: string[] = (request.brands && request.brands.length)
      ? request.brands.map(toBrand).filter((b): b is string => b !== null)
      : (explicitSiteIds ? [] : getRuntimeBrandKeys()); // #600：有 siteIds 时 brands=[] 不再复活全品牌

    // F2: 数据类型选项（产品/博客/SEO）；博客随 types 门控
    const types: string[] = (request.types && request.types.length)
      ? request.types
      : ['product'];
    const includeBlogs = types.includes('blog');
    // 博客独立模式：仅勾「博客」、未勾「产品」→ 跳过产品爬取，只抓站点博客文章入库（不建产品关联）。
    const blogOnly = includeBlogs && !types.includes('product');
    this.aborted = false;

    const checkpointKey = request.checkpointKey || 'default';
    this.currentCheckpointKey = checkpointKey;

    // 已完成品牌（断点续跑跳过，兼容旧逻辑）
    const completedBrands: string[] = (request.resumeFrom || [])
      .map(toBrand).filter((b): b is string => b !== null);
    // 已完成「品牌×区域」组（如 'bluetti:CA'）—— 粒度更细，续跑按组跳过
    const completedGroups: string[] = (request.resumeFromGroups || [])
      .filter((g: string) => typeof g === 'string' && g.includes(':'));

    // 写入初始检查点（含原始请求快照，供续跑忠实重建任务）
    this.writeCheckpoint(checkpointKey, {
      taskId: request.crawlTaskId,
      brands: targetBrands,
      completed: completedBrands,
      completedGroups,
      request: {
        brands: (request.brands && request.brands.length) ? request.brands : undefined,
        regions: (request.regions && request.regions.length) ? request.regions : undefined,
        types: (request.types && request.types.length) ? request.types : undefined,
        siteIds: (request.siteIds && request.siteIds.length) ? request.siteIds : undefined,
      },
      status: 'running',
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const results: Record<string, CrawledProduct[]> = {} as any;
    let totalProducts = 0;

    // 获取品牌ID映射（用于数据库存储）
    const brandIdMap: Record<string, number> = {};
    try {
      const brands = getDb().prepare('SELECT id, name FROM brands').all();
      for (const b of brands) {
        brandIdMap[(b as any).name] = (b as any).id;
        // P1：品牌键 → DB 展示名 动态映射（getBrandDisplayName 优先查此表，未知品牌不再丢失）
        const key = normalizeBrandKey((b as any).name);
        if (key) this.dynamicBrandNames.set(key, (b as any).name);
      }
    } catch {
      logger.error('CrawlManager', '获取品牌ID失败');
    }

    // 多区域（P0）：目标区域白名单；缺省仅 US（与历史行为一致）。ALLOWED_REGIONS 现统一于 server/src/regions.ts。
    const regions: string[] = (request.regions && request.regions.length)
      ? request.regions.filter((r: string) => ALLOWED_REGIONS.includes(r))
      : ['US'];

    // 发现校验 / 区域缺失 等告警汇总
    const warnings: string[] = [];

    // 多区域（P0）：构建统一的"爬取任务列表"（crawl jobs）。
    // 每个 job = { brand, brandId, region, siteUrl }。
    // 来源有两种（v5 合并模式，不再互斥）：
    //   (A) 显式 siteIds：直接按 brand_sites.id 取出（站点级精确定制）；
    //   (B) 传统 (brand × region) 解析：对 request.brands 中尚无 job 的品牌补主站。
    //   合并语义：用户勾了品牌 + 勾了部分站点 → 精确站 + 未勾品牌自动补主站，不再丢品牌。
    // B3（R11）：CrawlJob 携带站点树信息 —— siteId + isTreeRoot（parent_site_id IS NULL 即树根/规范站）。
    // 规范站判定由持久化站点树（迁移 012 + SiteDiscoverer.rebuildSiteTree）驱动，
    // 运行时排序仅作树未建时的防御性回退（不再是第三份重复逻辑）。
    interface CrawlJob { brand: string; brandId: number | null; region: string; siteUrl: string; isPrimary: boolean; locale: string; siteId: number | null; isTreeRoot: boolean; }
    const dbSites = getDb();
    const resolveSite = (brandId: number, region: string): { siteUrl: string; isPrimary: boolean; locale: string; siteId: number | null; isTreeRoot: boolean; health?: string } | null => {
      // B3：树优先 —— parent_site_id IS NULL（树根=规范站）优先；
      // 旧排序键（is_primary DESC → en locale → id ASC）保留为树未回填时的回退，语义与迁移 012 一致。
      const row = dbSites.prepare(
        `SELECT id, site_url, is_primary, locale, parent_site_id, health_status FROM brand_sites
         WHERE brand_id = ? AND region = ? AND is_active = 1
         ORDER BY (CASE health_status WHEN 'dead' THEN 1 ELSE 0 END) ASC,
                  (last_crawl_ok_at IS NOT NULL) DESC,
                  (parent_site_id IS NULL) DESC, is_primary DESC,
                  (CASE WHEN locale LIKE 'en%' THEN 1 ELSE 0 END) DESC, id ASC
         LIMIT 1`
      ).get(brandId, region) as { id: number; site_url: string; is_primary: number; locale: string; parent_site_id: number | null; health_status?: string } | undefined;
      if (row) return { siteUrl: row.site_url, isPrimary: !!row.is_primary, locale: row.locale || 'en-US', siteId: row.id, isTreeRoot: row.parent_site_id === null, health: row.health_status || 'unknown' };
      if (region === 'US') {
        const b = dbSites.prepare('SELECT website FROM brands WHERE id = ?').get(brandId) as { website: string } | undefined;
        if (b?.website) return { siteUrl: b.website, isPrimary: true, locale: 'en-US', siteId: null, isTreeRoot: true };
      }
      return null;
    };

    const jobs: CrawlJob[] = [];
    if (explicitSiteIds) {
      // (A) 显式指定站点：按 id 取出已启用站点，并将 brand_id 反查为 Brand 枚举
      const idList = (request.siteIds as number[]).map((x: any) => Number(x)).filter((n: number) => Number.isInteger(n));
      if (idList.length) {
        const placeholders = idList.map(() => '?').join(',');
        const rows = dbSites.prepare(
          `SELECT id, brand_id, region, site_url, is_primary, locale, parent_site_id FROM brand_sites WHERE id IN (${placeholders}) AND is_active = 1`
        ).all(...idList) as Array<{ id: number; brand_id: number; region: string; site_url: string; is_primary: number; locale: string; parent_site_id: number | null }>;
        const idToName: Record<number, string> = {};
        for (const b of (dbSites.prepare('SELECT id, name FROM brands').all() as any[])) idToName[b.id] = b.name;
        // #263: auto-include sibling language sites in the same market.
        // B3（R11）：兄弟站扩展改由站点树的 market_group 驱动（'<brand_id>:<region>'，
        // 迁移 012 回填 + rebuildSiteTree 维护）；COALESCE 兜底树未回填的行（语义等价）。
        // e.g. checking bluettipower.ca (en-CA) also pulls bluettipower.ca/fr (fr-CA).
        const expanded = new Map<number, any>();
        for (const r of rows) expanded.set(r.id, r);
        const marketKeys = Array.from(new Set(rows.map((r: any) => `${r.brand_id}:${r.region}`)));
        if (marketKeys.length) {
          const mkPh = marketKeys.map(() => '?').join(',');
          const siblings = dbSites.prepare(
            `SELECT id, brand_id, region, site_url, is_primary, locale, parent_site_id FROM brand_sites
             WHERE is_active = 1 AND COALESCE(market_group, brand_id || ':' || region) IN (${mkPh})`
          ).all(...marketKeys) as any[];
          for (const s of siblings) if (!expanded.has(s.id)) expanded.set(s.id, s);
        }
        for (const r of expanded.values()) {
          // P1：未知品牌不再静默丢弃 —— normalizeBrandKey 对新品牌返回小写名键；
          // 仅当 brands 表中查无该 brand_id（数据完整性问题）才跳过并告警。
          const brand = normalizeBrandKey(idToName[r.brand_id] || '');
          if (!brand) {
            logger.warn('CrawlManager', `站点 ${r.id} 的 brand_id=${r.brand_id} 在 brands 表中不存在，跳过`);
            warnings.push(`站点 #${r.id}（${r.site_url}）品牌记录缺失，已跳过`);
            continue;
          }
          jobs.push({ brand, brandId: r.brand_id, region: r.region, siteUrl: r.site_url, isPrimary: !!r.is_primary, locale: r.locale || 'en-US', siteId: r.id, isTreeRoot: r.parent_site_id === null });
        }
        if (jobs.length === 0) warnings.push('所选站点均无效或已停用，未生成任何爬取任务');
      }
    }
    // (B) 合并补充：对 request.brands 中尚无显式 job 的品牌，按 (brand × region) 补主站。
    //   v5 前：Path A 与 Path B 互斥（有 siteIds 就跳过 B），导致"勾4品牌+只勾1站→只爬1个品牌"。
    //   v5 后：A 先跑，B 只补缺，两者合并。
    if (!explicitSiteIds || (explicitSiteIds && targetBrands && targetBrands.length)) {
      const existingBrandRegions = new Set(jobs.map(j => `${j.brand}:${j.region}`));
      for (const brand of (targetBrands || [])) {
        const bId = brandIdMap[this.getBrandDisplayName(brand)];
        for (const region of regions) {
          if (existingBrandRegions.has(`${brand}:${region}`)) continue; // 已有显式站点，不重复
          const site = bId ? resolveSite(bId, region) : null;
          if (!site) {
            logger.warn('CrawlManager', `[${brand}] 区域 ${region} 无可用站点，跳过`);
            warnings.push(`品牌 ${this.getBrandDisplayName(brand)} 区域 ${region} 未发现可用站点（请先在「站点发现」扫描）`);
            continue;
          }
          if (site.health === 'dead') {
            // P1（#634）：选中的 is_primary 站点上次探测为死链——显式告警，避免「整品牌 0 产品」却无提示。
            logger.warn('CrawlManager', `[${brand}] 区域 ${region} 选定站点 ${site.siteUrl} 上次探测为死链，本次可能 0 产品；建议停用或修正`);
            warnings.push(`品牌 ${this.getBrandDisplayName(brand)} 区域 ${region} 选定站点 ${site.siteUrl} 疑似死链（建议停用）`);
          }
          jobs.push({ brand, brandId: bId, region, siteUrl: site.siteUrl, isPrimary: site.isPrimary, locale: site.locale, siteId: site.siteId, isTreeRoot: site.isTreeRoot });
          existingBrandRegions.add(`${brand}:${region}`);
        }
      }
    }

    // 目标品牌列表（v5 合并：显式站点品牌 ∪ request 品牌，去重）：
    const jobBrandSet = new Set(jobs.map(j => j.brand));
    const loopBrands: string[] = jobBrandSet.size
      ? Array.from(jobBrandSet)
      : (targetBrands.length ? targetBrands : []);

    // A2（Issue A 根因①兜底）：品牌循环开始前先发一个 system 级 'crawling' 占位事件。
    // A1 已在新任务激活时清空 wsProgress 残留；此处再从源头覆盖 —— 确保清空后即时有
    // 「爬取启动中…」占位，杜绝首屏空白，并彻底压制上一任务可能残留的陈旧终态横幅。
    this.emit('progress', {
      brand: 'system' as Brand,
      stage: 'crawling' as const,
      progress: 0,
      productsCompleted: 0,
      productsTotal: 0,
      message: '爬取启动中…',
    });

    for (const brand of loopBrands) {
      if (this.aborted) break;

      // 断点续跑：跳过已完成品牌
      if (completedBrands.includes(brand)) {
        logger.info('CrawlManager', `跳过已完成品牌 ${brand}（断点续跑）`);
        results[brand] = results[brand] || [];
        continue;
      }

      const brandId = brandIdMap[this.getBrandDisplayName(brand)];
      results[brand] = results[brand] || [];

      // 该品牌下的所有爬取任务（可能含多个站点）
      const brandJobs = jobs.filter(j => j.brand === brand);
      if (brandJobs.length === 0) {
        logger.warn('CrawlManager', `[${brand}] 无可用爬取任务，跳过`);
        if (!this.aborted) completedBrands.push(brand);
        this.updateCheckpointCompleted(checkpointKey, completedBrands);
        continue;
      }

      // 配置驱动工厂：按品牌返回爬虫（自动探测平台/接口能力）
      // B3（R11）：autoProbe 种子站点优先取树根（规范站）—— 探测策略以规范站为准，
      // 避免 brandJobs[0] 恰为语言子站时以子站 URL 定探测策略。
      const seedJob = brandJobs.find(j => j.isTreeRoot) ?? brandJobs[0];
      const crawler = await this.getCrawler(brand, seedJob);
      if (!crawler) {
        logger.warn('CrawlManager', `未找到 ${brand} 的爬虫实现`);
        continue;
      }

      // 按 (brand, region) 分组：同市场多语言（如 ca + ca/fr）仅爬一次商品，
      // 其余 locale 站点只补爬博客并按 locale 合并，避免重复商品行 + 价格错归。
      const groups = new Map<string, CrawlJob[]>();
      for (const j of brandJobs) {
        const key = `${j.brand}:${j.region}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(j);
      }

      // 博客独立模式：进入 group 循环前预热 brand_sites 内存 Map（persistSiteBlogs 解析 site_id 用）
      if (blogOnly) BlogRepository.preloadSiteMap();

      for (const [key, groupJobs] of groups) {
        if (this.aborted) break;
        // 断点续跑（细粒度）：已完成「品牌×区域」组直接跳过，从断点继续
        if (completedGroups.includes(key)) {
          logger.info('CrawlManager', `跳过已完成组 ${key}（断点续跑）`);
          results[brand] = results[brand] || [];
          continue;
        }
        const region = groupJobs[0].region;

        // 博客独立模式：跳过产品爬取，逐站点抓博客文章入库 blogs 表（不建 product_blogs 关联）
        if (blogOnly) {
          let totalBlogs = 0;
          for (const job of groupJobs) {
            if (this.aborted) break;
            try {
              logger.info('CrawlManager', `博客独立模式 ${brand} [${region}] @ ${job.siteUrl} (${job.locale})`);
              const posts = await crawler.fetchBlogPostsOnly({ siteUrl: job.siteUrl, locale: job.locale, region });
              if (posts.length) {
                const n = BlogRepository.persistSiteBlogs(brandId, region, job.locale, posts);
                totalBlogs += n;
                logger.info('CrawlManager', `  入库 ${n} 篇博客（无产品关联）`);
              }
            } catch (e) {
              logger.warn('CrawlManager', `博客独立抓取失败 ${job.siteUrl}: ${(e as Error).message}`);
            }
          }
          if (totalBlogs > 0) {
            this.emit('progress', {
              brand, stage: 'persist' as const, progress: 95,
              productsCompleted: 0, productsTotal: 0,
              message: `[${brand}][${region}] 已入库 ${totalBlogs} 篇博客`,
              region,
            });
          }
          // 回写 last_crawled_at（该组所有站点均标记已爬）
          try {
            const now = new Date().toISOString();
            const upd = getDb().prepare('UPDATE brand_sites SET last_crawled_at = ? WHERE site_url = ?');
            for (const j of groupJobs) upd.run(now, j.siteUrl);
          } catch { /* ignore */ }
          completedGroups.push(key);
          this.updateCheckpointGroups(checkpointKey, completedGroups);
          continue;
        }

        // B3（R11）：规范站点由持久化站点树驱动 —— 树根（parent_site_id IS NULL）即规范站，
        // 与迁移 012 / rebuildSiteTree / 前端 SiteSelectionPanel 同一真相源。
        // 运行时排序（主站优先 → en 语言 → 首个）仅作树未建时的防御性回退。
        // 仅当组内恰好一个树根时采信树（树未建时所有行 parent 均 NULL → 多"根"，不可信）
        const rootsInGroup = groupJobs.filter(j => j.isTreeRoot);
        const treeRoot = rootsInGroup.length === 1 ? rootsInGroup[0] : undefined;
        const canonical = treeRoot ?? groupJobs.slice().sort((a, b) => {
          const pa = a.isPrimary ? 1 : 0, pb = b.isPrimary ? 1 : 0;
          if (pa !== pb) return pb - pa;
          const ea = a.locale.startsWith('en') ? 1 : 0, eb = b.locale.startsWith('en') ? 1 : 0;
          if (ea !== eb) return eb - ea;
          return 0;
        })[0];
        if (!treeRoot && groupJobs.length > 1) {
          logger.warn('CrawlManager', `[${brand}][${region}] 站点树不可信（组内树根数=${rootsInGroup.length}），回退运行时排序选规范站 @ ${canonical.siteUrl}`);
        }

        try {
          logger.info('CrawlManager', `开始爬取 ${brand} [${region}] @ ${canonical.siteUrl}（规范站，商品爬一次）`);
          // B2：逐品牌超时护栏 —— 单品牌 crawlAll 超过 BRAND_TIMEOUT_MS 即 reject，
          // 由下方 catch 统一 emit error + 跳过本组，不阻塞整轮（防单品牌卡死致 0/0）。
          let products = await this.withBrandTimeout(
            `${brand} [${region}] @ ${canonical.siteUrl}`,
            crawler,
            crawler.crawlAll({ includeBlogs, region, siteUrl: canonical.siteUrl, locale: canonical.locale }),
            request.crawlTaskId,
          );
          // 站点级全量博客（未做产品关联过滤）：稍后随商品一起全量入库 blogs 表（站点级实体）
          const allSiteBlogs = includeBlogs ? crawler.allSiteBlogs : [];

          // R13：同区域各语言站点各自爬商品（URL 去重，避免价格错归）
          for (const other of groupJobs) {
            if (other === canonical) continue;
            if (this.aborted) break;
            try {
              logger.info('CrawlManager', `  合并 locale 博客：${brand} [${region}] @ ${other.siteUrl} (${other.locale})`);
              // B2：locale 合并同样加超时护栏
              const merged = await this.withBrandTimeout(
                `locale 合并 ${brand} [${region}] @ ${other.siteUrl}`,
                crawler,
                crawler.crawlAll({
                  blogsOnly: true,
                  products,
                  includeBlogs,
                  region,
                  siteUrl: other.siteUrl,
                  locale: other.locale,
                }),
                request.crawlTaskId,
              );
              // blogsOnly returns the same product batch with this locale's blogs merged in; replace cumulatively.
              products = merged;
            } catch (e) {
              logger.warn('CrawlManager', `locale 博客合并失败 ${other.siteUrl}: ${(e as Error).message}`);
            }
          }

          if (brandId) {
            const productsWithBrandId = products.map(p => ({
              ...p,
              brandId,
              crawlResultId: request.crawlTaskId,
            }));
            if (productsWithBrandId.length) {
              ProductRepository.bulkInsert(productsWithBrandId);
              // 站点级全量博客入库（修复"仅产品关联博客才落库"导致 Bluetti 等
              // 教育类博客被静默丢弃、列表仅剩标签归档垃圾页的问题）：blogs 表为站点级实体，
              // 与产品关联(product_blogs)解耦——此处全量 upsert，product_blogs 仍由 bulkInsert 写匹配子集。
              if (allSiteBlogs && allSiteBlogs.length) {
                try {
                  const n = BlogRepository.persistSiteBlogs(brandId, region, canonical.locale, allSiteBlogs);
                  if (n > 0) logger.info('CrawlManager', `  [${brand}][${region}] 站点级全量入库 ${n} 篇博客（含未关联产品者）`);
                } catch (e) {
                  logger.warn('CrawlManager', `站点级博客入库失败：${(e as Error).message}`);
                }
              }
              // S5：落库阶段显式透出（进度 stepper 的「落库」步）
              const blogCount = includeBlogs
                ? productsWithBrandId.reduce((sum, p) => sum + (Array.isArray(p.blogs) ? p.blogs.length : 0), 0)
                : 0;
              const blogSuffix = includeBlogs && blogCount > 0
                ? `（含 ${blogCount} 条博客）`
                : '';
              this.emit('progress', {
                brand, stage: 'persist' as const, progress: 95,
                productsCompleted: productsWithBrandId.length, productsTotal: productsWithBrandId.length,
                message: `[${brand}][${region}] 已落库 ${productsWithBrandId.length} 个产品${blogSuffix}`,
                region,
              });
              logger.info('CrawlManager',
                `[${brand}][${region}] 爬取完成: ${productsWithBrandId.length} 个产品已入库`
              );
            }
          }
          results[brand] = results[brand].concat(products);
          totalProducts += products.length;
          // 细粒度检查点：该「品牌×区域」组已落库完成 → 写入，供断点续跑按组跳过
          completedGroups.push(key);
          this.updateCheckpointGroups(checkpointKey, completedGroups);

          // R13：回写 last_crawled_at（此前从未更新，致 87 站全 NULL，无法从 DB 判断哪些已爬）
          // 组内所有站点（规范站 + 各语言站点）均标记已爬。
          try {
            const now = new Date().toISOString();
            const upd = getDb().prepare('UPDATE brand_sites SET last_crawled_at = ? WHERE site_url = ?');
            for (const j of groupJobs) upd.run(now, j.siteUrl);
          } catch (e) {
            logger.warn('CrawlManager', `回写 last_crawled_at 失败: ${(e as Error).message}`);
          }
        } catch (error) {
          logger.error('CrawlManager', `[${brand}][${region}] 爬取失败:`, error);
          this.emit('progress', {
            brand,
            stage: 'error' as const,
            progress: 0,
            productsCompleted: 0,
            productsTotal: 0,
            message: `[${brand}][${region}] 错误: ${(error as Error).message}`,
            region,
          });
        }
      }

      // 更新检查点：标记该品牌完成（所有区域已处理；仅未中断时计入品牌级 completed）
      if (!this.aborted) completedBrands.push(brand);
      this.updateCheckpointCompleted(checkpointKey, completedBrands);
    }

    // 收尾：根据是否中断决定检查点状态
    if (!this.aborted) {
      this.markCheckpointCompleted(checkpointKey);
    } else {
      this.markCheckpointCancelled(checkpointKey);
    }

    const byBrand: Record<string, number> = {} as any;
    for (const [brand, prods] of Object.entries(results)) {
      byBrand[brand as string] = (prods as CrawledProduct[]).length;
    }

    // S2：发现校验 —— 记录"发现 0 产品"的品牌（静默假成功的根因）
    for (const [brand, count] of Object.entries(byBrand)) {
      if (count === 0) {
        warnings.push(`品牌 ${this.getBrandDisplayName(brand as Brand)} 发现 0 个产品（可能站点结构变化或网络受限）`);
      }
    }

    // 终态事件：让前端进度条到达 100% 并显示完成状态（修复卡 95% 问题）
    if (!this.aborted) {
      this.emit('progress', {
        brand: 'system' as Brand,
        stage: 'done' as const,
        progress: 100,
        productsCompleted: totalProducts,
        productsTotal: totalProducts,
        message: `爬取全部完成，共 ${totalProducts} 个产品已入库`,
      });
    }

    return { totalProducts, byBrand, warnings };
  }

  /**
   * B2（Issue B 防线）：逐品牌爬取超时护栏 —— **自适应版**。
   * 设计：发现阶段(bootstrap)以 HARD_MAX 天花板兜底（覆盖 sitemap/DOM 发现耗时，
   * 且不因大站点发现前无信号而误杀）；一旦 crawler emit 出 discovered total（产品链接数），
   * 即按数据量重算护栏 = clamp((total/CONCURRENCY)*PER_ITEM*SAFETY, MIN, HARD_MAX) 并重启定时器。
   * 这样护栏随站点规模自动伸缩：既不会因固定 8/30min 把大数据量站点砍成 0，
   * 也不会因兜底过长而弱化单品牌卡死的快速失败信号。
   *
   * 不变式：HARD_MAX 由 env BRAND_TIMEOUT_MS 控制（默认 30min，活库现设 60min），
   * 它是护栏上限而非固定值；自适应预算永远 ≤ HARD_MAX。 */
  /** 护栏上限（天花板）—— 由 env BRAND_TIMEOUT_MS 覆盖；默认 30min。 */
  private static readonly BRAND_TIMEOUT_MS =
    (() => {
      const v = parseInt(process.env.BRAND_TIMEOUT_MS || '', 10);
      return Number.isFinite(v) && v > 0 ? v : 30 * 60 * 1000;
    })();
  /** 护栏下限（地板）—— 任何品牌至少给这么多时间，作为"真卡死"快速失败信号。 */
  private static readonly BRAND_TIMEOUT_MIN_MS = 5 * 60 * 1000;
  /** 单产品等效墙钟估算（含网络+解析+退避重试冗余），用于按量推算预算。 */
  private static readonly BRAND_TIMEOUT_PER_ITEM_MS = 6000;
  /** 安全系数：覆盖 Cloudflare 挑战/重试导致的偶发慢速。 */
  private static readonly BRAND_TIMEOUT_SAFETY = 2.5;
  /** H1：看门狗心跳窗下限（任何任务至少给 15min 心跳窗，避免误杀合法慢抓）。 */
  private static readonly WATCHDOG_TIMEOUT_MIN_MS = 15 * 60 * 1000;
  /** H1：看门狗心跳窗上限（再大就可能是真卡死，须及时 fail 自愈）。 */
  private static readonly WATCHDOG_TIMEOUT_MAX_MS = 30 * 60 * 1000;
  /** 并发度（与 BaseCrawler 一致：CRAWL_CONCURRENCY 优先、CRAWL_MAX_CONCURRENT 兜底，默认 8）。 */
  private static readonly CRAWL_CONCURRENCY =
    (() => {
      const raw = process.env.CRAWL_CONCURRENCY || process.env.CRAWL_MAX_CONCURRENT || '';
      const v = parseInt(raw, 10);
      return Number.isFinite(v) && v > 0 ? v : 8;
    })();

  /** 按发现的产品数推算自适应护栏预算（毫秒）。 */
  private computeAdaptiveTimeoutMs(total: number): number {
    if (!Number.isFinite(total) || total <= 0) return CrawlManager.BRAND_TIMEOUT_MS;
    const conc = CrawlManager.CRAWL_CONCURRENCY;
    const estimatedWallMs = (total / conc) * CrawlManager.BRAND_TIMEOUT_PER_ITEM_MS;
    const adaptive = estimatedWallMs * CrawlManager.BRAND_TIMEOUT_SAFETY;
    return Math.min(
      CrawlManager.BRAND_TIMEOUT_MS,
      Math.max(CrawlManager.BRAND_TIMEOUT_MIN_MS, Math.round(adaptive)),
    );
  }

  /**
   * 逐品牌爬取超时护栏（自适应）。
   * @param crawler 传入 crawler 以订阅其 progress 事件，在发现阶段完成后按数据量重算护栏。
   * @param taskId 关联爬取任务 id（数字，crawl_tasks.id）；传入后自适应触发时同步把
   *               看门狗心跳阈值持久化进任务 config（H1：看门狗阈值随自适应预算缩放）。
   */
  private withBrandTimeout<T>(label: string, crawler: BaseCrawler | null, p: Promise<T>, taskId?: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      let adaptiveArmed = false;
      const arm = (ms: number, reason: string) => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          reject(new Error(`爬取超时（>${Math.round(ms / 60000)}min 无响应）：${label}`));
        }, ms);
        // 不阻止进程退出 / 不影响其他品牌；超时后定时器失效即可
        timer.unref?.();
        logger.info('CrawlManager', `护栏[${label}] 设定 ${Math.round(ms / 60000)}min（${reason}）`);
      };
      // 初始：以 HARD_MAX 兜底（覆盖发现阶段；大站点发现前不误杀）
      arm(CrawlManager.BRAND_TIMEOUT_MS, '初始/天花板');
      // 自适应：发现完成 emit(total>0) 后按数据量重算一次
      const onProgress = (ev: CrawlProgressEvent) => {
        if (adaptiveArmed) return;
        const total = ev && typeof ev.productsTotal === 'number' ? ev.productsTotal : 0;
        if (total > 0) {
          adaptiveArmed = true;
          const ms = this.computeAdaptiveTimeoutMs(total);
          arm(ms, `自适应: 发现 ${total} 个产品`);
          // H1：看门狗心跳阈值随自适应预算同步缩放，避免大站合法慢抓被固定 15min 死线误杀。
          // 夹在 [15min, 30min]：再小会误杀、再大可能掩盖真卡死。
          const wdMs = Math.min(
            CrawlManager.WATCHDOG_TIMEOUT_MAX_MS,
            Math.max(CrawlManager.WATCHDOG_TIMEOUT_MIN_MS, ms),
          );
          if (taskId != null) {
            CrawlTaskRepository.setWatchdogTimeout(taskId, wdMs);
            logger.info('CrawlManager', `看门狗阈值自适应设为 ${Math.round(wdMs / 60000)}min（发现 ${total} 个产品）`);
          }
        }
      };
      crawler?.on('progress', onProgress);
      p.then(
        (v) => { if (timer) clearTimeout(timer); crawler?.off('progress', onProgress); resolve(v); },
        (e) => { if (timer) clearTimeout(timer); crawler?.off('progress', onProgress); reject(e); },
      );
    });
  }

  /** 取消所有爬取任务 */
  abort(): void {
    this.aborted = true;

    // 关闭所有浏览器实例
    for (const [, crawler] of this.crawlerCache) {
      crawler.close().catch(() => {});
    }

    // 标记检查点为已取消（保留以便续跑）
    this.markCheckpointCancelled(this.currentCheckpointKey);

    this.emit('progress', {
      brand: 'system' as Brand,
      stage: 'cancelled' as const,
      progress: 0,
      productsCompleted: 0,
      productsTotal: 0,
      message: '用户取消爬取任务',
    });

    logger.info('CrawlManager', '所有爬取任务已取消');
  }

  /** 清理资源 */
  async dispose(): Promise<void> {
    for (const [, crawler] of this.crawlerCache) {
      await crawler.close();
    }
  }

  // ===================== 检查点机制 =====================

  private getCheckpointPath(key: string): string {
    const safeKey = key.replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(getDataDir(), `_checkpoint_${safeKey}.json`);
  }

  private writeCheckpoint(key: string, data: Checkpoint): void {
    try {
      const file = this.getCheckpointPath(key);
      fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf-8');
    } catch (e) {
      logger.error('CrawlManager', '写入检查点失败:', e);
    }
  }

  private updateCheckpointCompleted(key: string, completed: string[]): void {
    try {
      const file = this.getCheckpointPath(key);
      if (!fs.existsSync(file)) return;
      const data = JSON.parse(fs.readFileSync(file, 'utf-8')) as Checkpoint;
      data.completed = completed;
      data.updatedAt = new Date().toISOString();
      data.status = 'running';
      fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf-8');
    } catch (e) {
      logger.error('CrawlManager', '更新检查点失败:', e);
    }
  }

  /** 细粒度：仅更新「已完成组」列表（每完成一个 (品牌×区域) 组即调用） */
  private updateCheckpointGroups(key: string, completedGroups: string[]): void {
    try {
      const file = this.getCheckpointPath(key);
      if (!fs.existsSync(file)) return;
      const data = JSON.parse(fs.readFileSync(file, 'utf-8')) as Checkpoint;
      data.completedGroups = completedGroups;
      data.updatedAt = new Date().toISOString();
      data.status = 'running';
      fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf-8');
    } catch (e) {
      logger.error('CrawlManager', '更新组检查点失败:', e);
    }
  }

  private markCheckpointCompleted(key: string): void {
    try {
      const file = this.getCheckpointPath(key);
      if (!fs.existsSync(file)) return;
      const data = JSON.parse(fs.readFileSync(file, 'utf-8')) as Checkpoint;
      data.status = 'completed';
      data.updatedAt = new Date().toISOString();
      fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf-8');
      // 全部完成：清除检查点文件
      fs.unlinkSync(file);
      logger.info('CrawlManager', '爬取全部完成，检查点已清除');
    } catch (e) {
      logger.error('CrawlManager', '清除检查点失败:', e);
    }
  }

  private markCheckpointCancelled(key: string): void {
    try {
      const file = this.getCheckpointPath(key);
      if (!fs.existsSync(file)) return;
      const data = JSON.parse(fs.readFileSync(file, 'utf-8')) as Checkpoint;
      data.status = 'cancelled';
      data.updatedAt = new Date().toISOString();
      fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf-8');
      logger.info('CrawlManager', '爬取已取消，检查点保留（可续跑）');
    } catch (e) {
      logger.error('CrawlManager', '更新检查点失败:', e);
    }
  }

  /** 读取检查点（供续跑端点使用） */
  static readCheckpoint(key = 'default'): Checkpoint | null {
    const safeKey = key.replace(/[^a-zA-Z0-9_-]/g, '_');
    const file = path.join(getDataDir(), `_checkpoint_${safeKey}.json`);
    try {
      if (!fs.existsSync(file)) return null;
      return JSON.parse(fs.readFileSync(file, 'utf-8')) as Checkpoint;
    } catch {
      return null;
    }
  }

  /** 展示名解析 —— 优先实例内 DB 映射，再走 brandKeys 单源（brands.brand_key），
   * 最后原样返回。此前内联静态 names 表已删除（改名即漂移，迁移 023 根治）。 */
  private getBrandDisplayName(brand: string): string {
    const dyn = this.dynamicBrandNames.get(brand as string);
    if (dyn) return dyn;
    return dispName(brand);
  }
}
