/**
 * 爬虫基类 (抽象)
 *
 * 基于 Puppeteer 的网页数据抓取基类。
 * A5-a 重构：把「产品解析」与「产品/博客发现」拆到协作类
 * ProductParser / ContentDiscovery / RawDataStore，基类只保留编排 +
 * 抽象钩子 + 进度 + 分类/币种委托 + 浏览器生命周期 + abortCheck。
 *
 * 子类需实现各品牌特定的选择器和解析逻辑（getBaseUrl / getSelectors /
 * getProductListUrl / extractSpecsFromPage）。
 */

import puppeteer, { Browser, Page, Cookie } from 'puppeteer';
import { EventEmitter } from 'events';
import {
  Brand, Category, SubCategory, ProductType,
  CrawledProduct, CrawledVariant, ProductSelectors, CrawlProgressEvent, CrawlOptions, stageToPhase,
} from './types.js';
import type { BlogPost } from '@cia/shared';
import logger from '../utils/logger.js';
import { PolitenessPolicy, getPolitenessPolicy } from './PolitenessPolicy.js';
// S4·#343：分类纯逻辑收敛至 ./classification.ts（保留下方 protected 委托方法作扩展点）
import * as cl from './classification.js';
import { ProductParser } from './productParser.js';
import { ContentDiscovery } from './ContentDiscovery.js';
import { saveRawData } from './rawDataStore.js';
// #592：通用 HTML 抽取回退（框架自动识别 + 按 site 缓存策略）
import { extractHtml, FrameworkType } from './extract/htmlExtract.js';
import {
  HTML_FALLBACK_ENABLED,
  getSiteIdByUrl,
  saveProbeResult,
  markFailed,
} from '../database/repositories/siteStrategy.js';
// 防御纵深 Tier1：无头浏览器指纹中和（零依赖）
import { applyStealth, STEALTH_USER_AGENT, isCfChallengeResponse } from './stealth.js';
import {
  getChallengeRetryConfig,
  challengeBackoffMs,
  waitForChallengeResolution,
  abortableSleep,
} from './challengePolicy.js';
import { getProxyConfig, proxyLaunchArgs, applyProxyAuth, isProxyBypass } from './proxyConfig.js';
import { isStorefrontEnabled, fetchStorefrontProductsRaw } from './storefrontApi.js';

/** 博客按 url 合并（保留多语言 locale 博客，去重） */
function mergeBlogs(
  a: import('@cia/shared').BlogPost[],
  b: import('@cia/shared').BlogPost[]
): import('@cia/shared').BlogPost[] {
  const seen = new Set((a || []).map((x) => x.url).filter(Boolean));
  return [...(a || []), ...(b || []).filter((x) => x.url && !seen.has(x.url))];
}

export abstract class BaseCrawler extends EventEmitter {
  /** 品牌（A5-a：parser/discovery 经 crawler.brand 访问，故 public） */
  public readonly brand: Brand;
  /** 品牌展示名（如 'Anker Solix'）；#592 用于泛化 og:title 站点后缀清洗，替代原 Anker 写死 */
  public brandDisplayName: string = '';
  /** A5-a：parser/discovery 经 crawler.browser 访问，故 public */
  public browser: Browser | null = null;
  protected delayMs: number;
  /** 是否使用 Shopify JSON API 批量抓取产品详情（无需逐页 Puppeteer，速度更快、更稳定） */
  public useShopifyJsonProducts = false;
  /** 是否使用浏览器（Puppeteer）抓取。关闭 JSON API 的 Shopify/Hydrogen 站可设为 false，改用纯 fetch 直爬。 */
  public useBrowser = true;
  /** 多区域：当前爬取覆盖的基准 URL（由 CrawlManager 按 brand_sites 注入；缺省回落 getBaseUrl()） */
  public overrideBase?: string;
  /** 多区域：当前爬取所属区域代码（US/EU/DE...）；缺省回落 'US' */
  public currentRegion?: string;
  /**
   * Tier1b 反爬：跨页面复用的 Cloudflare 清除 cookie（cf_clearance 等）。
   * 首个成功过挑战的页面（如浏览器内 JSON 路径访问 base）写入，后续每个 DOM
   * 产品页注入，避免逐页重复挑战导致 0 产品。
   */
  protected cfCookies: Cookie[] = [];
  /** 最近一次 crawlAll 发现的「站点级全部博客」（未做产品关联过滤），供 CrawlManager 全量入库 blogs 表 */
  public allSiteBlogs: BlogPost[] = [];
  /** #260：取消信号回调（由 CrawlManager 注入 `() => this.aborted`），
   *  透传给 politeness.fetchWithRetry 的可中断退避，使 /api/crawl/cancel 及时生效。 */
  public abortCheck?: () => boolean;

  /** 爬取礼仪策略（robots.txt / 抖动延迟 / 指数退避重试）；A5-a：parser/discovery 经 crawler.politeness 访问，故 public */
  public politeness: PolitenessPolicy;
  /** A5-a：协作类（经 crawler.* 反向访问基类状态/方法） */
  public parser!: ProductParser;
  public discovery!: ContentDiscovery;

  /** #592：HTML 回退策略缓存（仅 HTML_FALLBACK_ENABLED 时启用；默认 off 不触发） */
  private htmlStrategySiteId: number | null = null;
  private htmlStrategyPages = 0;
  private htmlStrategyMisses = 0;
  private htmlStrategyFramework: FrameworkType | null = null;

  constructor(brand: Brand) {
    super();
    this.brand = brand;
    this.delayMs = parseInt(process.env.CRAWL_DELAY_MS || '3000', 10);
    this.politeness = getPolitenessPolicy();
    this.parser = new ProductParser(this);
    this.discovery = new ContentDiscovery(this);
  }

  /**
   * 当前生效的基准 URL：区域覆盖优先，否则品牌默认站点。
   * 多区域爬取时 CrawlManager 通过 crawlAll({ siteUrl }) 注入 overrideBase，
   * 使发现、产品列表、Shopify JSON、博客等所有路径都指向正确的区域站。
   */
  public effectiveBase(): string {
    return this.overrideBase ?? this.getBaseUrl();
  }

  /** 品牌基础URL - 由子类实现 */
  protected abstract getBaseUrl(): string;
  /** 产品列表页选择器配置 */
  public abstract getSelectors(): ProductSelectors;
  /** 品牌首页产品列表URL */
  public abstract getProductListUrl(): string;

  /**
   * 初始化浏览器实例
   */
  async initialize(): Promise<void> {
    if (this.browser) return;

    // Tier2 反爬：出口代理（env 门控；未配置时 proxyLaunchArgs() 返回 []，参数与改造前一致）。
    // Anker 强制直连（绕过被 Cloudflare 质询的代理 IP，#550 后续）。
    const proxy = isProxyBypass(this.brand) ? null : getProxyConfig();

    this.browser = await puppeteer.launch({
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        // Tier1 反爬：关闭 AutomationControlled 标志，避免 navigator.webdriver 暴露
        '--disable-blink-features=AutomationControlled',
        `--user-agent=${process.env.CRAWL_USER_AGENT || STEALTH_USER_AGENT}`,
        ...proxyLaunchArgs(proxy),
      ],
    });

    logger.info('Crawler',
      `[${this.brand}] 浏览器已启动${proxy ? ` (出口代理: ${proxy.safeLabel})` : ''}`);
  }

  /**
   * 关闭浏览器实例
   */
  async close(): Promise<void> {
    if (this.browser) {
      await this.browser.close();
      this.browser = null;
      logger.info('Crawler', `[${this.brand}] 浏览器已关闭`);
    }
  }

  /**
   * Tier1b 反爬：将响应里的 Cloudflare 清除类 cookie 合并进本次爬取会话缓存。
   * 只保留 cf_ 前缀（cf_clearance / __cf_bm 等），按 name+domain 去重，同键取较新。
   * public（ContentDiscovery 经 this.crawler 调用播种，非子类故需公开）。
   */
  public mergeCfCookies(cookies: Cookie[]): void {
    if (!cookies || cookies.length === 0) return;
    const incoming = cookies.filter((c) => c.name === 'cf_clearance' || c.name.startsWith('cf_'));
    if (incoming.length === 0) return;
    const map = new Map<string, Cookie>();
    for (const c of [...this.cfCookies, ...incoming]) {
      map.set(`${c.name}@${c.domain || ''}`, c);
    }
    this.cfCookies = [...map.values()];
  }

  /**
   * 反爬统一建页入口（**唯一 choke point**）：指纹中和(Tier1a) + cf_clearance 注入(Tier1b)
   * + 代理认证(Tier2)。必须在 page.goto 之前调用。
   * public：ContentDiscovery 经 `this.crawler` 调用（非子类），三处发现路径共用同一真相源，
   * 避免「新增一层防护要改 4 个建页点」的漂移。
   */
  public async newCrawlPage(): Promise<Page> {
    const page = await this.browser!.newPage();
    await applyStealth(page);
    await applyProxyAuth(page, isProxyBypass(this.brand) ? null : getProxyConfig()); // Tier2：Anker 直连故传 null
    if (this.cfCookies.length > 0) {
      try { await page.setCookie(...this.cfCookies); } catch { /* 跨域注入可能失败，忽略 */ }
    }
    return page;
  }

  /**
   * 主爬取流程
   * 1. 获取所有产品链接
   * 2. 逐个爬取产品详情
   * 3. 爬取博客文章
   * 4. 返回所有爬取的产品数据
   */
  async crawlAll(options?: CrawlOptions): Promise<CrawledProduct[]> {
    // 多区域：注入本次爬取的基准 URL 与区域代码（缺省回落品牌默认站 / 'US'）
    this.overrideBase = options?.siteUrl;
    this.currentRegion = options?.region;

    // ★ 仅合并 locale 博客（同市场多语言去重爬取）：
    // 复用已有商品，只从 siteUrl 补爬博客并按 locale 合并，不重复爬商品。
    if (options?.blogsOnly && options.products) {
      const blogLocale = options.locale || 'en-US';
      this.allSiteBlogs = this.discovery.allSiteBlogs;
      let merged = options.products;
      // #266: blogsOnly no longer requires a browser. fetchBlogPages (v2.9) is
      // browserless-first (Shopify JSON + server-side HTML), so Anker-class
      // crawlers can merge sibling-locale blogs without a headless browser.
      if (options.includeBlogs !== false) {
        try {
          const blogMap = await this.discovery.fetchBlogPages(merged);
          merged = merged.map((p) => ({
            ...p,
            blogs: mergeBlogs(
              p.blogs || [],
              (blogMap.get(p.url) || []).map((b) => ({ ...b, locale: blogLocale }))
            ),
          }));
        } catch (e) {
          logger.warn('Crawler', `[${this.brand}] locale blogs merge failed: ${(e as Error).message}`);
        }
      }
      this.emit('progress', this.createProgress('parsing', 100, merged.length, merged.length,
        `merged ${merged.length} products' ${blogLocale} blogs`));
      return merged;
    }

    const base = this.effectiveBase();
    let products: CrawledProduct[] = [];
    let usedBulk = false;

    // R1：爬取礼仪 —— 读取 robots.txt 的 Crawl-delay 并动态调整 this.delayMs
    try {
      const siteDelay = await this.politeness.politeDelayMs(base);
      if (siteDelay !== this.delayMs) {
        logger.info('Crawler', `[${this.brand}] 礼貌延迟: ${siteDelay}ms (来源: robots.txt Crawl-delay 或环境变量)`);
        this.delayMs = siteDelay;
      }
    } catch { /* 降级：使用环境变量默认值 */ }

    // 最优先：官方 Storefront API（Tier3，env 门控）。token 未配置时 isStorefrontEnabled=false，
    // 整段跳过 —— 行为与改造前逐字节一致。命中则彻底绕开反爬，也不依赖 /products.json 是否开放。
    if (isStorefrontEnabled(this.brand)) {
      try {
        this.emit('progress', this.createProgress('crawling', 3, 0, 0, '正在通过官方 Storefront API 获取产品...'));
        const raw = await fetchStorefrontProductsRaw({
          base,
          brand: this.brand,
          abortCheck: this.abortCheck,
        });
        if (raw && raw.length > 0) {
          // 复用与 Shopify JSON 路径**同一个**归一化器，保证各通道产物字段一致
          products = raw.map((p) => this.parser.buildProductFromShopifyJson(p, base));
          usedBulk = true;
          this.emit('progress', this.createProgress('parsing', 80, products.length, products.length,
            `Storefront API 获取 ${products.length} 个产品`));
        } else {
          logger.warn('Crawler', `[${this.brand}] Storefront API 无结果，回退既有链路`);
        }
      } catch (e) {
        logger.warn('Crawler', `[${this.brand}] Storefront API 失败，回退既有链路: ${(e as Error).message}`);
      }
    }

    // 优先：Shopify JSON 批量抓取（远快于逐页 Puppeteer，且不受 DOM 选择器漂移影响）
    if (!usedBulk && this.useShopifyJsonProducts) {
      try {
        // S5：发现阶段显式透出（批量路径此前无发现 emit，导致进度 stepper 跳过「发现」）
        this.emit('progress', this.createProgress('crawling', 3, 0, 0, '正在发现产品链接(Shopify 批量)...'));
        const bulk = await this.discovery.fetchProductsViaShopifyJson(base);
        if (bulk && bulk.length > 0) {
          products = bulk;
          usedBulk = true;
          this.emit('progress', this.createProgress('parsing', 80, products.length, products.length,
            `Shopify JSON 批量获取 ${products.length} 个产品`));
        } else {
          logger.warn('Crawler', `[${this.brand}] Shopify JSON 批量无结果，回退 DOM 抓取`);
        }
      } catch (e) {
        logger.warn('Crawler', `[${this.brand}] Shopify JSON 批量失败，回退 DOM 抓取: ${(e as Error).message}`);
      }
    }

    // 回退路径：有浏览器 → Puppeteer DOM；无浏览器 → 纯 fetch 直爬
    if (!usedBulk) {
      if (this.useBrowser) {
        await this.initialize();
        try {
          // A 根治（#351）：autoProbe 因 Cloudflare 反爬误判 productStrategy=DomRender，
          // 导致 useShopifyJsonProducts=false 跳过纯 HTTP JSON 批量路径（被 CF 拦截）。
          // 此时 Puppeteer 真实浏览器已通过 CF 挑战（持有 cf_clearance cookie），
          // 应优先在浏览器上下文内批量请求 Shopify JSON，避免回退到低效且易漏的
          // DOM 抠链接（如 Bluetti US 仅抓到 34/412 条）。
          try {
            const bulk = await this.discovery.fetchProductsViaShopifyJsonInBrowser(base);
            if (bulk && bulk.length > 0) {
              products = bulk;
              usedBulk = true;
              this.emit('progress', this.createProgress('parsing', 80, products.length, products.length,
                `Shopify JSON (浏览器上下文) 批量获取 ${products.length} 个产品`));
            } else {
              logger.warn('Crawler', `[${this.brand}] 浏览器内 JSON 批量无结果，回退 DOM 抓取`);
            }
          } catch (e) {
            logger.warn('Crawler', `[${this.brand}] 浏览器内 JSON 批量失败，回退 DOM 抓取: ${(e as Error).message}`);
          }
          // DOM 回退（仅在浏览器内 JSON 未产出时）
          if (!usedBulk) {
            this.emit('progress', this.createProgress('init', 0, 0, 0, '初始化爬取...'));
            const productUrls = await this.discoverProductUrls();
            this.emit('progress', this.createProgress(
              'crawling', 5, 0, productUrls.length,
                `找到 ${productUrls.length}个产品，开始爬取...`
            ));
            this.emit('progress', this.createProgress('parsing', 50, 0, productUrls.length, '归一化产品详情...')); // S5
            products = await this.crawlProductsByUrl(productUrls);
          }
        } finally {
          await this.close();
        }
      } else {
        // 纯 fetch 路径（关闭了 JSON API 的 Shopify/Hydrogen 站，如 Anker Solix）
        this.emit('progress', this.createProgress('init', 0, 0, 0, '初始化爬取(fetch)...'));
        const productUrls = await this.discoverProductUrls();
        this.emit('progress', this.createProgress(
          'crawling', 5, 0, productUrls.length,
          `找到 ${productUrls.length}个产品，开始爬取...`
        ));
        this.emit('progress', this.createProgress('parsing', 50, 0, productUrls.length, '归一化产品详情...')); // S5
        products = await this.crawlProductsByHtmlFetch(productUrls);
      }
    }

    // Step 3: 抓取博客/SEO内容
    // F7 修复：Shopify JSON 批量路径不启动浏览器（this.browser 为 null），
    // 导致此前博客抓取被静默跳过。现改为：需要博客时临时启动浏览器。
    if (products.length && options?.includeBlogs !== false) {
      const needsTempBrowser = !this.browser;
      if (needsTempBrowser) { try { await this.initialize(); } catch { /* 降级跳过 */ } }
      try {
        if (this.browser) {
          this.emit('progress', this.createProgress('crawling', 90, products.length, products.length, '获取博客和SEO信息...'));
          // H2：博客 fetch 可能长时间挂起（Cloudflare 质询 / 慢加载），期间零进度 emit →
          // 看门狗 15min 无心跳误杀任务，连累内存里已抓的产品随 failed 被丢弃（#45 根因）。
          // 解决：① 保活心跳——每 30s emit 一次 progress 刷新 last_progress_at；
          //       ② 硬超时兜底——20min 仍未完成则放弃博客、继续落产品，绝不 reject 整轮。
          const keepaliveIv = setInterval(() => {
            this.emit('progress', this.createProgress(
              'crawling', 92, products.length, products.length,
              '博客和SEO信息抓取中（保活心跳）...',
            ));
          }, 30 * 1000);
          keepaliveIv.unref?.();
          let blogMap: Map<string, BlogPost[]> = new Map();
          try {
            const fetched = await Promise.race([
              this.discovery.fetchBlogPages(products),
              new Promise<never>((_, reject) =>
                setTimeout(() => reject(new Error('博客抓取超时（>20min），放弃博客继续落产品')), 20 * 60 * 1000)
              ),
            ]);
            blogMap = fetched instanceof Map ? fetched : new Map<string, BlogPost[]>();
          } catch (e) {
            logger.warn(this.brand, `博客抓取异常/超时，放弃博客、继续落产品: ${(e as Error).message}`);
            blogMap = new Map();
          } finally {
            clearInterval(keepaliveIv);
          }
          this.allSiteBlogs = this.discovery.allSiteBlogs;
          const blogLocale = options?.locale || 'en-US';
          products = products.map(p => ({
            ...p,
            blogs: (blogMap.get(p.url) || []).map((b) => ({ ...b, locale: blogLocale })),
          }));
        }
      } finally {
        if (needsTempBrowser) { await this.close().catch(() => {}); }
      }
    }

    // 注意：子步骤完成绝不能用保留的终态阶段名 'done'（那是 CrawlManager 真终态专属），
    // 否则前端会误判「爬取完成」并在后续 persist:95 覆盖后卡死。此处用非终态 'parsing'。
    this.emit('progress', this.createProgress('parsing', 100, products.length, products.length,
      `完成! 共爬取 ${products.length} 个产品`));
    return products;
  }

  /**
   * 产品 URL 发现编排（sitemap 兜底优先 + DOM 回退）。
   * 仅在 JSON 批量未命中（usedBulk=false）时调用：先试公开 sitemap 端点
   * （覆盖 Anker Solix 等禁用 /products.json 又 JS 渲染 + Cloudflare 拦截的站点），
   * 命中即返回；否则回退既有 DOM 抠链接。sitemap 任何失败都被吞掉、不阻断 DOM 回退。
   */
  private async discoverProductUrls(): Promise<string[]> {
    try {
      const sitemapUrls = await this.discovery.fetchProductUrlsViaSitemap(this.effectiveBase());
      if (sitemapUrls.length > 0) {
        logger.info('Crawler', `[${this.brand}] sitemap 兜底发现 ${sitemapUrls.length} 个产品链接`);
        return sitemapUrls;
      }
    } catch (e) {
      logger.warn('Crawler', `[${this.brand}] sitemap 兜底失败，回退 DOM: ${(e as Error).message}`);
    }
    return await this.discovery.fetchProductUrls();
  }

  /** 逐 URL 用 Puppeteer 抓取产品详情（DOM 回退路径） */
  private async crawlProductsByUrl(productUrls: string[]): Promise<CrawledProduct[]> {
    const products: CrawledProduct[] = [];
    for (let i = 0; i < productUrls.length; i++) {
      // #260：取消信号即时中断产品循环（避免 abort 后还逐个空爬剩余 URL）
      if (this.abortCheck?.()) {
        logger.warn('Crawler', `[${this.brand}] 已收到取消信号，停止产品爬取循环`);
        break;
      }
      try {
        const product = await this.crawlProductDetail(productUrls[i]);
        if (product) {
          products.push(product);
        }
      } catch (error) {
        logger.error('Crawler', `[${this.brand}] 产品 #${i + 1} 爬取失败:`, error);
      }
      const progressPct = 5 + Math.round(((i + 1) / productUrls.length) * 80);
      this.emit('progress', this.createProgress(
        'crawling', progressPct, i + 1, productUrls.length,
        `正在爬取: ${productUrls[i]}`
      ));
      // 礼貌节流：抖动延迟，避免固定间隔被识别为爬虫指纹（原 150ms 固定太激进）
      await this.politeness.politeSleep(Math.max(500, Math.floor(this.delayMs / 3)));
    }
    return products;
  }

  /**
   * 从产品 URL 抽取 handle 用于去重（/products/<handle> 取末段；非 Shopify 路径回退整串去重）。
   */
  private productHandleOf(url: string): string {
    try {
      const u = new URL(url);
      const seg = u.pathname.split('/').filter(Boolean);
      if (seg.length >= 2 && seg[seg.length - 2] === 'products') {
        return decodeURIComponent(seg[seg.length - 1]).toLowerCase();
      }
      return u.pathname.toLowerCase();
    } catch {
      return url;
    }
  }

  /**
   * 纯 fetch 直连产品页 HTML → 解析（无浏览器，Tier1 合法路径，并发限流版）。
   *
   * 适用：禁用 /products.json 的 Next.js+Shopify 站（Anker SOLIX 等），
   * 价格/变体藏在 <script id="__NEXT_DATA__">，由 ProductParser.buildProductFromHtml
   * 解析（已支持 __NEXT_DATA__ 变体，单页实测可产出带价产品）。零 token 依赖，
   * 不碰竞品 Storefront token 红线。
   *
   * 根因修复（Anker 全 0 · #617）：旧版**串行** for 循环 × 1351 sitemap URL ×
   * ~1.2s 礼貌节流 ≈ 38min，被 CrawlManager.withBrandTimeout 的 8min 护栏截断
   * → 整轮 0 产品。现改为：
   *   ① 按 handle 去重（sitemap 含重复/多语言同 handle，1351 → ~756 distinct）；
   *   ② 并发限流 Promise 池（默认 CRAWL_CONCURRENCY=8，env 可覆盖），每槽复用
   *      PolitenessPolicy.fetchWithRetry（自动注入 UA + 出口代理 + 指数退避 +
   *      反爬挑战降级 + abortCheck 取消信号）；
   *   ③ 仅在 dispatch 间隙保留极小抖动（delayMs/30，上限 120ms）维持指纹中和，
   *      不再逐产品休眠。吞吐提升至 ~1-2min，显著低于 30min 超时护栏（#619）。
   * 复用：PolitenessPolicy.fetchWithRetry。
   */
  private async crawlProductsByHtmlFetch(productUrls: string[]): Promise<CrawledProduct[]> {
    // #592：准备本站点一次抽取策略缓存（env 门控，默认 off → 全为 null，不触发任何写）
    this.htmlStrategySiteId = HTML_FALLBACK_ENABLED ? getSiteIdByUrl(this.effectiveBase()) : null;
    this.htmlStrategyPages = 0;
    this.htmlStrategyMisses = 0;
    this.htmlStrategyFramework = null;

    // ① handle 去重：sitemap 常含同 handle 多语言/重复条目，先收敛到 distinct
    const seen = new Set<string>();
    const urls: string[] = [];
    let deduped = 0;
    for (const u of productUrls) {
      const key = this.productHandleOf(u);
      if (seen.has(key)) { deduped++; continue; }
      seen.add(key);
      urls.push(u);
    }
    if (deduped > 0) {
      logger.info('Crawler', `[${this.brand}] 产品 URL 去重: ${productUrls.length}→${urls.length} (跳过 ${deduped} 重复 handle)`);
    }

    const concurrency = (() => {
      // ★ 兼容双键名：`.env` 历史写 CRAWL_MAX_CONCURRENT，代码文档写 CRAWL_CONCURRENCY。
      // 两者曾长期不一致导致 .env 配置静默失效（实际按默认 8 并发）。此处以 CRAWL_CONCURRENCY 优先、
      // CRAWL_MAX_CONCURRENT 兜底，确保任一写法都生效。
      const raw = process.env.CRAWL_CONCURRENCY || process.env.CRAWL_MAX_CONCURRENT || '';
      const v = parseInt(raw, 10);
      return Number.isFinite(v) && v > 0 ? v : 8;
    })();
    const timeoutMs = parseInt(process.env.CRAWL_TIMEOUT_MS || '30000', 10);
    const maxRetries = parseInt(process.env.CRAWL_PRODUCT_RETRIES || '3', 10);
    // 每批 dispatch 间隙的最小抖动（毫秒）：维持指纹中和，避免瞬时突发被 CF 判定爬虫
    const dispatchGap = Math.min(Math.max(Math.floor(this.delayMs / 30), 40), 120);

    const products: CrawledProduct[] = [];
    const failed: string[] = [];
    let completed = 0;
    let nextEmit = 0;
    const total = urls.length;

    const processOne = async (url: string): Promise<void> => {
      // #260：取消信号即时中断
      if (this.abortCheck?.()) return;
      try {
        const resp = await this.politeness.fetchWithRetry(
          url,
          { timeoutMs, abortCheck: this.abortCheck },
          maxRetries,
          timeoutMs,
        );
        if (!resp || !resp.ok) {
          logger.warn('Crawler', `[${this.brand}] 产品页 fetch 失败(HTTP ${resp?.status ?? 'null'}): ${url}`);
          failed.push(url);
          return;
        }
        const html = await resp.text();
        if (!html || html.length < 64) {
          logger.warn('Crawler', `[${this.brand}] 产品页 HTML 过短，跳过: ${url}`);
          failed.push(url);
          return;
        }
        // #592：框架自动识别 + 缺失率统计（env 门控，默认 off 不触发；仅观测/缓存，不改写产品）
        if (HTML_FALLBACK_ENABLED && this.htmlStrategySiteId != null) {
          const r = extractHtml(html);
          this.htmlStrategyPages++;
          if (!r.hit) this.htmlStrategyMisses++;
          if (this.htmlStrategyFramework === null && r.framework !== 'unknown') {
            this.htmlStrategyFramework = r.framework;
          }
        }
        const product = this.parser.buildProductFromHtml(html, url);
        // 与 DOM 路径一致：名称与价格皆无则视为空数据跳过
        if (!product.name && !(product.price > 0)) {
          logger.warn('Crawler', `[${this.brand}] 数据为空，跳过: ${url}`);
          return;
        }
        products.push(product);
      } catch (error) {
        logger.error('Crawler', `[${this.brand}] 产品 fetch 解析失败: ${url}`, error);
        failed.push(url);
      }
    };

    // ② 并发限流池：N 个 worker 从游标取任务，天然限流到 concurrency
    let cursor = 0;
    const workerCount = Math.min(concurrency, total);
    const workers: Promise<void>[] = [];
    for (let w = 0; w < workerCount; w++) {
      workers.push((async () => {
        while (cursor < total) {
          const idx = cursor++;
          if (this.abortCheck?.()) break;
          const url = urls[idx];
          await processOne(url);
          completed++;
          // 节流 emit：每 ~5% 或至少每 25 个 emit 一次，避免并发刷屏
          if (completed >= nextEmit) {
            const pct = 5 + Math.round((completed / total) * 80);
            this.emit('progress', this.createProgress(
              'crawling', pct, completed, total,
              `正在 fetch: ${url} (${completed}/${total})`
            ));
            nextEmit = completed + Math.max(25, Math.floor(total / 20));
          }
          // ③ 维持指纹中和的轻量抖动（仅 dispatch 间隙，非逐产品 1.2s）
          if (dispatchGap > 0) await new Promise((r) => setTimeout(r, dispatchGap));
        }
      })());
    }
    await Promise.all(workers);

    this.emit('progress', this.createProgress(
      'crawling', 90, completed, total,
      `fetch 完成: 成功 ${products.length} / 失败 ${failed.length} / 共 ${total}`
    ));

    // #592：回写本站点一次抽取策略（framework + 缺失率），供重探自愈。
    // 仅 env 门控启用时执行；失败静默降级，不阻断主流程。
    if (HTML_FALLBACK_ENABLED && this.htmlStrategySiteId != null && this.htmlStrategyPages > 0) {
      try {
        const missRate = this.htmlStrategyMisses / this.htmlStrategyPages;
        if (this.htmlStrategyFramework) {
          saveProbeResult({
            siteId: this.htmlStrategySiteId,
            framework: this.htmlStrategyFramework,
            strategyJson: null,
            missRate,
            notes: `auto-detected (${this.htmlStrategyPages} pages)`,
          });
        } else {
          markFailed({
            siteId: this.htmlStrategySiteId,
            notes: `no framework detected (${this.htmlStrategyPages} pages)`,
          });
        }
      } catch (e) {
        logger.warn('Crawler', `[${this.brand}] site_extract_strategy 回写失败(忽略): ${(e as Error).message}`);
      }
    }
    return products;
  }

  /**
   * 爬取单个产品详情
   */
  protected async crawlProductDetail(url: string): Promise<CrawledProduct | null> {
    const page = await this.newCrawlPage(); // Tier1a 指纹中和 + Tier1b cf_clearance 注入
    const gotoTimeout = parseInt(process.env.CRAWL_TIMEOUT_MS || '30000', 10);
    try {
      let resp = await page.goto(url, { waitUntil: 'networkidle2', timeout: gotoTimeout });

      // Tier1b：刷新跨页 cookie（cf_clearance 可能被轮换），供后续页面复用
      try { this.mergeCfCookies(await page.cookies()); } catch { /* 忽略 */ }

      // Tier1c（#468）：挑战不再「一次即弃」。真实浏览器会执行 CF 的 JS 并在数秒内自解；
      // 自解失败再做**有界**退避重载。配额来自 challengePolicy（env 可调、有硬上界）。
      if (isCfChallengeResponse(resp)) {
        const cfg = getChallengeRetryConfig();
        let passed = await waitForChallengeResolution(page, cfg.waitMs, this.abortCheck);
        for (let i = 0; !passed && i < cfg.maxRetries; i++) {
          if (this.abortCheck?.()) return null;
          const waitMs = challengeBackoffMs(i, cfg.backoffMs);
          logger.warn('Crawler',
            `[${this.brand}] __[反爬挑战]__ 退避 ${Math.round(waitMs / 1000)}s 后重载 (challenge ${i + 1}/${cfg.maxRetries}): ${url}`);
          await abortableSleep(waitMs, this.abortCheck);
          try {
            resp = await page.goto(url, { waitUntil: 'networkidle2', timeout: gotoTimeout });
          } catch { break; } // 重载失败（超时/导航中断）不再纠缠，走下方跳过分支
          try { this.mergeCfCookies(await page.cookies()); } catch { /* 忽略 */ }
          passed = !isCfChallengeResponse(resp) || await waitForChallengeResolution(page, cfg.waitMs, this.abortCheck);
        }
        if (!passed) {
          logger.warn('Crawler',
            `[${this.brand}] __[反爬挑战]__ 重试 ${cfg.maxRetries} 次仍被 Cloudflare 拦截，跳过: ${url}`);
          return null;
        }
        // 过挑战：cookie 已在上面刷新（含新鲜 cf_clearance），后续页面直接复用
        logger.info('Crawler', `[${this.brand}] 反爬挑战已通过，继续解析: ${url}`);
      }

      await this.wait(page);

      const rawData = await this.parser.extractProductData(page);

      if (!rawData.name && !rawData.price) {
        logger.warn('Crawler', `[${this.brand}] 数据为空，跳过: ${url}`);
        return null;
      }

      const product = this.parser.normalizeProduct(rawData, url);
      // §550：浏览器路径补充 __NEXT_DATA__ 变体（与 HTML 回退路径共用归一化方法）
      if ((rawData as any).variants?.length) {
        const variantList = this.parser.buildVariantsFromNextData((rawData as any).variants, product.sourceProductId);
        if (variantList.length) {
          product.variants = variantList;
          const pRaw = (product as any)._rawSource;
          if (pRaw) pRaw.variants = (rawData as any).variants;
        }
      }
      // DOM 直爬路径：补全 region（Shopify/HTML 构建器已设；此处兜底为当前区域）
      if (!product.region) product.region = this.currentRegion || 'US';
      // §31：DOM 路径 _rawSource（字段有限但保留已有结构化数据）
      (product as any)._rawSource = {
        id: null,
        title: product.name,
        handle: this.parser.extractHandleFromUrl(url),
        product_type: '',
        vendor: '',
        tags: [],
        published_at: null,
        created_at: null,
        updated_at: null,
        variants: [],
        variant_id: null,
        variant_title: '',
        sku: rawData.specs?.sku || product.sourceSku || '',
        price: String(product.price || ''),
        compare_at_price: product.originalPrice ? String(product.originalPrice) : null,
        available: null,
        _sourcePath: 'dom_fallback',
      };
      // 溯源核心：每个被爬取的产品都落地一份原始 JSON，供前端"数据来源查看"跳转复核
      product.sourceDataPath = this.saveRawData(product);
      return product;
    } finally {
      await page.close().catch(() => {});
    }
  }

  /**
   * 从页面提取规格参数
   */
  /** @delegates 纯分类逻辑见 ./classification.ts（S4 抽取，保留 protected 扩展点） */
  public async extractSpecsFromPage(_page: Page, _specSelector: string): Promise<Record<string, string>> {
    // 默认实现：从specSelector区域内的表格或列表中提取键值对
    // 子类可重写以适应不同页面结构
    return {};
  }

  /* ========= 辅助方法 ========= */

  /** 解析价格字符串 */
  /** @delegates 纯分类逻辑见 ./classification.ts（S4 抽取，保留 protected 扩展点） */
  public parsePrice(priceStr?: string): number {
    return cl.parsePrice(priceStr);
  }

  /**
   * 品类分类 - 基于名称、描述、Shopify product_type/tags 的关键词匹配。
   *
   * R4 修正：礼品卡/延保/服务等归入 OTHER；配件范围大幅扩展（包/盖/遥控/替换件/线缆/支架…）；
   * 储能主机（含组合装）在配件检查之前判定，避免"Power Station + Bag"被误判为配件。
   */
  /** @delegates 纯分类逻辑见 ./classification.ts（S4 抽取，保留 protected 扩展点） */
  public classifyCategory(raw: Record<string, any>): Category {
    return cl.classifyCategory(raw);
  }

  /**
   * 子品类分类 —— 根据主品类使用不同维度：
   * - 储能 → 按 kWh 容量段
   * - 太阳能板 → 按 W 功率段
   * - 其他 → UNSPECIFIED（不强行分配）
   */
  /** @delegates 纯分类逻辑见 ./classification.ts（S4 抽取，保留 protected 扩展点） */
  public classifySubCategory(raw: Record<string, any>, mainCategory?: Category): SubCategory {
    return cl.classifySubCategory(raw, mainCategory);
  }

  /** @delegates 纯分类逻辑见 ./classification.ts（S4 抽取，保留 protected 扩展点） */
  public extractCapacityKwh(specs: Record<string, any>, description: string): number {
    return cl.extractCapacityKwh(specs, description);
  }

  /** 检测是否组合品 — 多信号融合，逐层判定 */
  /** @delegates 纯分类逻辑见 ./classification.ts（S4 抽取，保留 protected 扩展点） */
  public detectBundleType(name: string, description: string, specs?: Record<string, any>): ProductType {
    return cl.detectBundleType(name, description, specs);
  }

  /** 保存原始JSON数据到文件（委托 RawDataStore，返回文件路径供溯源） */
  public saveRawData(product: CrawledProduct): string {
    return saveRawData(this.brand, product);
  }

  /** 博客独立模式：跳过产品爬取，直接抓站点博客（门面：单行委托 ContentDiscovery，非重复实现） */
  async fetchBlogPostsOnly(options: { siteUrl: string; locale: string; region?: string }): Promise<BlogPost[]> {
    return this.discovery.fetchBlogPostsOnly(options);
  }

  /** 创建进度事件 */
  public createProgress(
    stage: CrawlProgressEvent['stage'],
    progress: number,
    completed: number,
    total: number,
    message: string,
  ): CrawlProgressEvent {
    return {
      brand: this.brand,
      stage,
      phase: stageToPhase(stage),
      progress: Math.min(100, Math.max(0, progress)),
      productsCompleted: completed,
      productsTotal: total,
      message: `[${this.brand}] ${message}`,
      region: this.currentRegion,
    };
  }

  /** 带延迟等待（R1：抖动延迟，避免固定间隔指纹） */
  public async wait(page: Page): Promise<void> {
    await this.politeness.politeSleep(this.delayMs / 3); // 页面加载后短暂等待（±25% 抖动）
  }
}
