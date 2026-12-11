/**
 * 站内内容发现 ContentDiscovery（A5-a 从 BaseCrawler 迁出；原名 SiteDiscovery/siteDiscovery.ts，
 * 2026-07-29 阶段2 更名以与「跨品牌站点树发现器 SiteDiscoverer.ts」区分——两者职责完全不同：
 * 本类=单站点**内容**发现（产品链接 / Shopify JSON 批量 / 博客栏目页与文章抓取关联）；
 * SiteDiscoverer=跨品牌**站点**发现（URL→brand_sites 站点树 + 新站告警）。
 *
 * 协作约定：持有 crawler 引用，凡涉及 crawler 状态/方法
 * （browser / politeness / effectiveBase / getProductListUrl / wait / brand /
 *  abortCheck / buildProductFromShopifyJson）一律经 this.crawler.* 访问。
 */
import { Browser, Page } from 'puppeteer';
import { CrawledProduct } from './types.js';
import type { BlogPost } from '@cia/shared';
import { discoverBlogPaths } from './siteProbe.js';
import { metaContent } from './productParser.js';
import logger from '../utils/logger.js';
import type { BaseCrawler } from './BaseCrawler.js';
// 防御纵深 Tier1：无头浏览器指纹中和（零依赖）；BaseCrawler 同样导入，避免循环依赖故独立成模块

export class ContentDiscovery {
  constructor(private crawler: BaseCrawler) {}
  /** 最近一次 fetchBlogPages 发现的「站点级全部博客」（未做产品关联过滤），供调用方全量入库 blogs 表 */
  allSiteBlogs: BlogPost[] = [];

  /**
   * 各品牌 URL 结构不同，子类通过此方法声明"产品页/分类页"的识别正则。
   * 默认采用 Shopify 风格（Jackery / EcoFlow / Anker Solix）：
   *   - 产品: /products/<handle>
   *   - 分类: /collections/<handle> 或 /collections
   */
  protected getUrlPatterns(): { product: RegExp; category: RegExp } {
    return {
      product: /\/products\/[^/]+\/?$/i,
      category: /\/collections(\/[^/]+)?\/?$/i,
    };
  }

  /**
   * 获取所有产品URL列表
   */
  public async fetchProductUrls(): Promise<string[]> {
    if (!this.crawler.browser) await this.crawler.initialize();
    const base = this.crawler.effectiveBase();
    const baseHost = (() => {
      try { return new URL(base).host.replace(/^www\./, ''); } catch { return ''; }
    })();
    const seen = new Set<string>();
    const products: string[] = [];

    // 从单个页面采集产品/分类链接（兼容 www 与非 www 域名）
    const collectFrom = async (url: string): Promise<{ products: string[]; categories: string[] }> => {
      // 反爬统一建页入口（指纹中和 + cf_clearance 注入 + 代理认证），见 BaseCrawler.newCrawlPage
      const page = await this.crawler.newCrawlPage();
      try {
        await page.goto(url, {
          waitUntil: 'networkidle2',
          timeout: parseInt(process.env.CRAWL_TIMEOUT_MS || '30000', 10),
        });
        await this.crawler.wait(page);
        const raw: string[] = await page.evaluate(() =>
          Array.from(document.querySelectorAll('a[href]'))
            .map((a: any) => a.href)
            .filter((h: string) => typeof h === 'string' && /\/product/i.test(h))
        );
        const patterns = this.getUrlPatterns();
        const out = { products: [] as string[], categories: [] as string[] };
        for (const href of raw) {
          let u: URL;
          try { u = new URL(href); } catch { continue; }
          if (u.host.replace(/^www\./, '') !== baseHost) continue;
          const path = u.pathname.replace(/\/$/, '');
          const segs = path.split('/').filter(Boolean);
          // 过滤垃圾 href（如 .../products/portable-power-station/www.poweroak.net）
          if (segs.some(s => /\.[a-z]{2,}$/i.test(s))) continue;
          const canon = u.href.split('#')[0].split('?')[0];
          if (patterns.product.test(path)) out.products.push(canon);
          else if (patterns.category.test(path)) out.categories.push(canon);
        }
        return out;
      } finally {
        await page.close().catch(() => {});
      }
    };

    // 第一层：列表/落地页
    const root = await collectFrom(this.crawler.getProductListUrl());
    for (const p of root.products) if (!seen.has(p)) { seen.add(p); products.push(p); }

    // 第二层：进入各分类页继续采集产品（限前 12 个分类，避免失控）
    const cats = [...new Set(root.categories)].slice(0, 12);
    for (const c of cats) {
      try {
        const r = await collectFrom(c);
        for (const p of r.products) if (!seen.has(p)) { seen.add(p); products.push(p); }
      } catch (e) {
        logger.warn('Crawler', `[${this.crawler.brand}] 分类页采集失败 ${c}: ${(e as Error).message}`);
      }
    }

    logger.info('Crawler', `[${this.crawler.brand}] 发现 ${products.length} 个产品链接`);
    return products;
  }

  /**
   * sitemap 产品发现兜底（Anker Solix 类 Hydrogen/Next.js + Cloudflare 站点）。
   *
   * 这类站点禁用 /products.json（HTTP 404）且首页/列表页 JS 客户端渲染 +
   * Cloudflare 拦截，无头浏览器在等待窗口内抓不到产品链接 → 0 产品。但它们暴露
   * 公开 sitemap 端点（如 server-sitemap-index-products.xml /
   * sitemap_products_*.xml），列出真实产品 URL，作为零浏览器依赖的兜底发现源。
   *
   * 设计约束（v1 最小改动）：
   *  - 仅抽取 /products/<handle> 形态的绝对 URL、按 host 过滤、去重、绝对化；
   *  - 兼容两种 sitemap 形态：sitemapindex 嵌套子图 / 直接 urlset 含产品；
   *  - 封顶 4 个子图 + 500 条产品 URL，避免请求失控；
   *  - 任何网络/解析失败一律吞掉返回 []，交由调用方回退 DOM 抓取（不抛、不改探针枚举）；
   *  - 纯 HTTP，复用 PolitenessPolicy.fetchWithRetry（自带 429/503 退避 + 反爬挑战降级）。
   */
  public async fetchProductUrlsViaSitemap(base: string): Promise<string[]> {
    const root = base.replace(/\/+$/, '');
    const host = (() => {
      try { return new URL(root).host.replace(/^www\./, ''); } catch { return ''; }
    })();
    const seen = new Set<string>();
    const out: string[] = [];
    const MAX_SUBMAPS = 4;
    const MAX_URLS = 500;
    // 候选 sitemap 入口：优先产品专用端点，最后回退通用 sitemap.xml
    const entryCandidates = [
      `${root}/server-sitemap-index-products.xml`,
      `${root}/sitemap_products_1.xml`,
      `${root}/sitemap.xml`,
    ];

    const pushProduct = (href: string) => {
      let u: URL;
      try { u = new URL(href); } catch { return; }
      if (u.host.replace(/^www\./, '') !== host) return;
      const path = u.pathname.replace(/\/$/, '');
      if (!/\/products\/[^/]+\/?$/i.test(path)) return;
      // 过滤垃圾 href（如 .../products/portable-power-station/www.poweroak.net）
      const segs = path.split('/').filter(Boolean);
      if (segs.some((s) => /\.[a-z]{2,}$/i.test(s))) return;
      const canon = u.href.split('#')[0].split('?')[0];
      if (!seen.has(canon)) { seen.add(canon); out.push(canon); }
    };

    try {
      for (const entry of entryCandidates) {
        if (out.length >= MAX_URLS) break;
        const xml = await this.fetchSitemapXml(entry);
        if (!xml) continue;
        const submaps = this.extractSitemapSubmapLocs(xml);
        if (submaps.length > 0) {
          // sitemapindex：跟随子图（封顶 MAX_SUBMAPS），逐图抽产品 URL
          let n = 0;
          for (const sub of submaps) {
            if (out.length >= MAX_URLS || n >= MAX_SUBMAPS) break;
            n++;
            const subXml = await this.fetchSitemapXml(sub);
            if (!subXml) continue;
            for (const loc of this.extractSitemapLocList(subXml)) pushProduct(loc);
          }
        } else {
          // 直接 urlset：抽取产品 URL
          for (const loc of this.extractSitemapLocList(xml)) pushProduct(loc);
        }
        if (out.length >= MAX_URLS) break;
      }
    } catch (e) {
      logger.warn('Crawler', `[${this.crawler.brand}] sitemap 产品发现异常，回退 DOM: ${(e as Error).message}`);
    }
    logger.info('Crawler', `[${this.crawler.brand}] 通过 sitemap 发现 ${out.length} 个产品链接`);
    return out;
  }

  /** 拉取 sitemap XML（纯 HTTP，复用礼貌策略；失败/非 2xx 返回 ''） */
  private async fetchSitemapXml(url: string): Promise<string> {
    try {
      const resp = await this.crawler.politeness.fetchWithRetry(url, {
        headers: { Accept: 'application/xml, text/xml, */*;q=0.8' },
        timeoutMs: 15000,
        abortCheck: this.crawler.abortCheck,
      });
      if (!resp || !resp.ok) return '';
      return await resp.text();
    } catch {
      return '';
    }
  }

  /** 从 sitemap XML 抽取 <sitemap><loc> 子图地址（sitemapindex 形态） */
  private extractSitemapSubmapLocs(xml: string): string[] {
    const out: string[] = [];
    const re = /<loc>([\s\S]*?)<\/loc>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(xml))) {
      const loc = m[1].trim();
      // 子图地址通常指向 .xml（或以 sitemap 命名）；产品 URL 不在此列
      if (loc && (/\.xml($|\?)/i.test(loc) || /sitemap/i.test(loc))) out.push(loc);
    }
    return out;
  }

  /** 从 sitemap XML 抽取全部 <loc>（交由 pushProduct 按产品形态过滤） */
  private extractSitemapLocList(xml: string): string[] {
    const out: string[] = [];
    const re = /<loc>([\s\S]*?)<\/loc>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(xml))) {
      const loc = m[1].trim();
      if (loc) out.push(loc);
    }
    return out;
  }

  /**
   * Shopify 站点产品发现（JSON API）。
   *
   * 说明：许多 Shopify 主题把 /products 列表页改成了"分类聚合页"，
   * 直接 DOM 抓取拿不到产品链接（如 BLUETTI 的 C 端站
   * www.bluettipower.com，/products/ 只返回 collections，/product 返回 503）。
   * 但 /collections/all/products.json 始终返回全量产品的 handle，最为稳健。
   *
   * 兜底：若站点把 .json 重定向成 HTML（content-type 非 json），立即放弃并回退。
   */
  protected async fetchProductUrlsViaShopifyJson(base: string): Promise<string[]> {
    const baseHost = (() => {
      try { return new URL(base).host.replace(/^www\./, ''); } catch { return ''; }
    })();
    const seen = new Set<string>();
    const out: string[] = [];
    const push = (href: string) => {
      try {
        const u = new URL(href);
        if (u.host.replace(/^www\./, '') !== baseHost) return;
        const path = u.pathname.replace(/\/$/, '');
        if (!/\/products\/[^/]+\/?$/i.test(path)) return;
        // 过滤垃圾 href（如 .../products/portable-power-station/www.poweroak.net）
        const segs = path.split('/').filter(Boolean);
        if (segs.some(s => /\.[a-z]{2,}$/i.test(s))) return;
        const canon = u.href.split('#')[0].split('?')[0];
        if (!seen.has(canon)) { seen.add(canon); out.push(canon); }
      } catch { /* ignore */ }
    };
    try {
      let page = 1;
      let consecutiveEmpty = 0;
      while (page <= 60) {
        const url = `${base}/collections/all/products.json?limit=250&page=${page}`;
        // R1：礼貌抓取 —— fetchWithRetry 自带 429/503 退避 + 指数重试
        const resp = await this.crawler.politeness.fetchWithRetry(url, {
          headers: { Accept: 'application/json' },
          timeoutMs: 15000,
          abortCheck: this.crawler.abortCheck,
        });
        if (!resp) break; // 重试耗尽
        if (!resp.ok) break;
        const ct = resp.headers.get('content-type') || '';
        if (!ct.includes('json')) {
          // 主题把 .json 重定向成 HTML → 放弃 JSON 路径
          logger.warn('Crawler', `[${this.crawler.brand}] /products.json 被重定向为 HTML，放弃 JSON 发现`);
          break;
        }
        const data = await resp.json() as { products?: Array<{ handle?: string }> };
        const prods = data.products || [];
        if (prods.length === 0) {
          if (++consecutiveEmpty >= 2) break;
        } else {
          consecutiveEmpty = 0;
          for (const p of prods) if (p.handle) push(`${base}/products/${p.handle}`);
        }
        if (prods.length < 250) break; // 最后一页
        page++;
        // R1：抖动延迟替代固定 300ms
        await this.crawler.politeness.politeSleep(500);
      }
    } catch (e) {
      logger.warn('Crawler', `[${this.crawler.brand}] Shopify JSON 发现失败，准备回退 DOM: ${(e as Error).message}`);
    }
    logger.info('Crawler', `[${this.crawler.brand}] 通过 Shopify JSON 发现 ${out.length} 个产品链接`);
    return out;
  }

  /**
   * Shopify 批量产品详情抓取（替代逐页 Puppeteer，秒级完成）。
   * 直接翻页 /collections/all/products.json，读取 title / variants.price /
   * body_html / images / tags，交给 normalizeProduct 统一分类落库。
   * 返回 null 表示该端点非 JSON（无法批量），调用方应回退 DOM 抓取。
   */
  public async fetchProductsViaShopifyJson(base: string): Promise<CrawledProduct[] | null> {
    const out: CrawledProduct[] = [];
    try {
      let page = 1;
      let consecutiveEmpty = 0;
      while (page <= 60) {
        const prods = await this.fetchShopifyPage(base, page);
        // 请求耗尽 / 非 JSON（无法批量）→ 放弃批量，回退 DOM 抓取
        if (prods === null) {
          logger.warn('Crawler', `[${this.crawler.brand}] Shopify 批量请求重试耗尽或非 JSON (page ${page})`);
          break;
        }
        logger.info('Crawler', `[${this.crawler.brand}] Shopify 批量第 ${page} 页: ${prods.length} 个`);
        if (prods.length === 0) {
          if (++consecutiveEmpty >= 2) break;
        } else {
          consecutiveEmpty = 0;
          let pageProds = prods;
          // P2（#635）：短页（<250）不一定是集合穷尽——瞬时空页/限流可能返回不足一页。
          // 同页重试一次确认 genuine end：重试拿满 250 视为瞬时抖动（用完整页替换），
          // 否则视当前短页为真实末页，补抓后结束，避免尾部产品漏抓。
          if (prods.length < 250) {
            const retry = await this.fetchShopifyPage(base, page);
            if (retry && retry.length >= 250) {
              pageProds = retry;
            } else {
              for (const p of prods) out.push(this.crawler.parser.buildProductFromShopifyJson(p, base));
              break;
            }
          }
          for (const p of pageProds) out.push(this.crawler.parser.buildProductFromShopifyJson(p, base));
        }
        page++;
        // R1：抖动延迟替代固定 300ms
        await this.crawler.politeness.politeSleep(500);
      }
    } catch (e) {
      logger.warn('Crawler', `[${this.crawler.brand}] Shopify 批量抓取异常: ${(e as Error).message}`);
      return out.length ? out : null;
    }
    logger.info('Crawler', `[${this.crawler.brand}] Shopify JSON 批量获取 ${out.length} 个产品`);
    return out;
  }

  /**
   * P2（#635）：单页 Shopify JSON 抓取。
   * 返回产品数组；请求失败 / 非 200 / 非 JSON 时返回 null（调用方据此放弃批量、回退 DOM）。
   */
  private async fetchShopifyPage(base: string, page: number): Promise<CrawledProduct[] | null> {
    const url = `${base}/collections/all/products.json?limit=250&page=${page}`;
    // R1：fetchWithRetry 自带 429/503 指数退避 + Retry-After 尊重
    const resp = await this.crawler.politeness.fetchWithRetry(url, {
      headers: { Accept: 'application/json' },
      timeoutMs: 30000,
      abortCheck: this.crawler.abortCheck,
    }, 3, 30000);
    if (!resp || !resp.ok) return null;
    const ct = resp.headers.get('content-type') || '';
    if (!ct.includes('json')) {
      logger.warn('Crawler', `[${this.crawler.brand}] /products.json 非 JSON，放弃批量抓取`);
      return null;
    }
    const data = await resp.json() as { products?: Array<Record<string, any>> };
    return (data.products || []) as CrawledProduct[];
  }

  /**
   * A 根治（#351）：浏览器上下文内 Shopify JSON 批量抓取。
   *
   * 场景：autoProbe 因 Cloudflare 反爬挑战误判 productStrategy=DomRender，
   * 导致 useShopifyJsonProducts=false 而跳过纯 HTTP JSON 批量路径
   * （fetchProductsViaShopifyJson 被 CF 的 isBotChallenge 拦截返回 null）。
   * 此时 Puppeteer 真实浏览器已通过 CF 挑战（持有 cf_clearance cookie），
   * 可直接在页面上下文内 fetch /collections/all/products.json 走批量路径，
   * 避免回退到低效且易漏的 DOM 抠链接（如 Bluetti US 仅抓到 34/412 条）。
   *
   * 复用 buildProductFromShopifyJson 统一归一化，与纯 HTTP 批量路径产物一致。
   * 返回 null 表示浏览器内批量也未产出，调用方应回退 DOM 抓取。
   */
  public async fetchProductsViaShopifyJsonInBrowser(base: string): Promise<CrawledProduct[] | null> {
    if (!this.crawler.browser) return null;
    const out: CrawledProduct[] = [];
    let page: Page | null = null;
    try {
      page = await this.crawler.newCrawlPage(); // 统一建页入口（指纹+cookie+代理）
      // 先访问基准页，确保浏览器通过 CF 挑战并写入 cf_clearance cookie
      await page.goto(base, {
        waitUntil: 'networkidle2',
        timeout: parseInt(process.env.CRAWL_TIMEOUT_MS || '30000', 10),
      });
      await this.crawler.wait(page);
      // Tier1b：抓取过挑战后写入的 cf_clearance，供后续 DOM 产品页复用（避免逐页重挑战）
      try { this.crawler.mergeCfCookies(await page.cookies()); } catch { /* 忽略 */ }
      let pageNo = 1;
      let consecutiveEmpty = 0;
      while (pageNo <= 60) {
        const url = `${base}/collections/all/products.json?limit=250&page=${pageNo}`;
        // 在浏览器上下文内请求：自动携带 cf_clearance 等同源 cookie
        const res: any = await page.evaluate(async (u: string) => {
          try {
            const resp = await fetch(u, {
              headers: { Accept: 'application/json' },
              credentials: 'same-origin',
            });
            const ct = resp.headers.get('content-type') || '';
            if (!resp.ok) return { ok: false, status: resp.status };
            if (!ct.includes('json')) return { ok: false, status: 0, html: true };
            const json = await resp.json();
            return { ok: true, products: json.products || [] };
          } catch (e: any) {
            return { ok: false, error: String(e?.message || e) };
          }
        }, url);
        if (!res.ok) {
          logger.warn('Crawler', `[${this.crawler.brand}] 浏览器内 JSON 第 ${pageNo} 页失败: ${JSON.stringify(res)}`);
          break;
        }
        const prods = res.products || [];
        logger.info('Crawler', `[${this.crawler.brand}] 浏览器内 Shopify 批量第 ${pageNo} 页: ${prods.length} 个`);
        if (prods.length === 0) {
          if (++consecutiveEmpty >= 2) break;
        } else {
          consecutiveEmpty = 0;
          for (const p of prods) out.push(this.crawler.parser.buildProductFromShopifyJson(p, base));
        }
        if (prods.length < 250) break;
        pageNo++;
        // R1：抖动延迟替代固定 500ms
        await this.crawler.politeness.politeSleep(500);
      }
    } catch (e) {
      logger.warn('Crawler', `[${this.crawler.brand}] 浏览器内 JSON 批量异常: ${(e as Error).message}`);
      return out.length ? out : null;
    } finally {
      if (page) await page.close().catch(() => {});
    }
    logger.info('Crawler', `[${this.crawler.brand}] 浏览器内 Shopify JSON 批量获取 ${out.length} 个产品`);
    return out.length ? out : null;
  }

  /**
   * 纯 fetch 抓取页面 HTML（带超时），用于关闭 JSON API 的 Shopify/Hydrogen 站。
   * 返回 HTML 文本；网络错误/超时时返回 ''（交由调用方决定回退）。
   */
  protected async fetchText(url: string, ms = 20000): Promise<string> {
    // R1：礼貌抓取 —— fetchWithRetry 自带退避重试
    const resp = await this.crawler.politeness.fetchWithRetry(url, { timeoutMs: ms, abortCheck: this.crawler.abortCheck });
    if (!resp || !resp.ok) return '';
    return await resp.text();
  }

  /** 从 <meta> 标签读取 content（顺序无关，property/content 均可前置） */
  private static metaContentHtml(html: string, key: string): string {
    return metaContent(html, key);
  }

  /**
   * 通用博客抓取（取代原先"仅 Bluetti 写死"的空实现）。
   *
   * 博客抓取主入口（服务端优先，无需浏览器）：
   *  1) Shopify /blogs.json（其他主题仍可用时，best-effort）；
   *  2) 服务端解析「自动发现的博客栏目页」HTML（discoverBlogPaths + 常见路径），
   *     容忍 404 正文（部分品牌以 404 状态码返回博客列表），无需浏览器 →
   *     Anker 等纯 fetch 爬虫也能稳定抓到博客；
   *  3) 最后回退浏览器 HTML（仅当实例持有浏览器）。
   *
   * 根治"JSON 端点全 404 + 仅 Bluetti 浏览器能抓"导致各品牌博客≈0 的问题。
   */
  public async fetchBlogPages(products: CrawledProduct[]): Promise<Map<string, BlogPost[]>> {
    const blogMap = new Map<string, BlogPost[]>();
    this.allSiteBlogs = [];
    const base = this.crawler.effectiveBase();
    if (products.length === 0) return blogMap;

    // 1) Shopify 官方博客 JSON（best-effort，多数主题已禁）
    try {
      const jsonPosts = await this.fetchBlogsViaShopifyJson(base);
      if (jsonPosts.length > 0) {
        this.associateBlogs(blogMap, products, jsonPosts);
        this.allSiteBlogs = jsonPosts;
        logger.info('Crawler', `[${this.crawler.brand}] 通过 /blogs.json 获取 ${jsonPosts.length} 篇博客`);
        return blogMap;
      }
    } catch (e) {
      logger.warn('Crawler', `[${this.crawler.brand}] /blogs.json 不可用，转服务端 HTML: ${(e as Error).message}`);
    }

    // 2) 服务端 HTML 解析（核心修复：无需浏览器，容忍 404 正文）
    try {
      const htmlPosts = await this.fetchBlogsViaServerHtml(base);
      // 全量站点博客（未做产品关联过滤）供调用方全量入库 blogs 表（站点级实体）
      this.allSiteBlogs = htmlPosts;
      if (htmlPosts.length > 0) {
        this.associateBlogs(blogMap, products, htmlPosts);
        logger.info('Crawler', `[${this.crawler.brand}] 通过服务端 HTML 获取 ${htmlPosts.length} 篇博客`);
        return blogMap;
      }
    } catch (e) {
      logger.warn('Crawler', `[${this.crawler.brand}] 服务端 HTML 博客解析失败: ${(e as Error).message}`);
    }

    // 3) 最后回退：浏览器 HTML（仅当实例持有浏览器）
    if (this.crawler.browser) {
      try {
        const htmlPosts = await this.fetchBlogsViaHtml(base);
        if (htmlPosts.length > 0) {
          this.associateBlogs(blogMap, products, htmlPosts);
          this.allSiteBlogs = htmlPosts;
          logger.info('Crawler', `[${this.crawler.brand}] 通过浏览器 HTML 获取 ${htmlPosts.length} 篇博客`);
          return blogMap;
        }
      } catch (e) {
        logger.warn('Crawler', `[${this.crawler.brand}] 浏览器 HTML 博客解析失败: ${(e as Error).message}`);
      }
    }

    return blogMap;
  }

  /**
   * 博客独立模式：跳过产品爬取，直接从站点抓取博客文章（站点级实体，不依赖 products、不建产品关联）。
   * 仅复刻 fetchBlogPages 的「抓取三段」（Shopify JSON → 服务端 HTML → 浏览器 HTML），
   * 但去掉 associateBlogs（那需要 products 才能做关键词匹配）。
   * 返回原始 BlogPost[]，由调用方（CrawlManager）直接入库 blogs 表。
   */
  async fetchBlogPostsOnly(options: { siteUrl: string; locale: string; region?: string }): Promise<BlogPost[]> {
    this.crawler.overrideBase = options.siteUrl;
    this.crawler.currentRegion = options.region;
    const base = this.crawler.effectiveBase();
    // 1) Shopify 官方博客 JSON
    try {
      const jsonPosts = await this.fetchBlogsViaShopifyJson(base);
      if (jsonPosts.length > 0) {
        logger.info('Crawler', `[${this.crawler.brand}] 博客独立模式：通过 /blogs.json 获取 ${jsonPosts.length} 篇`);
        return jsonPosts;
      }
    } catch (e) {
      logger.warn('Crawler', `[${this.crawler.brand}] /blogs.json 不可用，转服务端 HTML: ${(e as Error).message}`);
    }
    // 2) 服务端 HTML 解析（无需浏览器）
    try {
      const htmlPosts = await this.fetchBlogsViaServerHtml(base);
      if (htmlPosts.length > 0) {
        logger.info('Crawler', `[${this.crawler.brand}] 博客独立模式：通过服务端 HTML 获取 ${htmlPosts.length} 篇`);
        return htmlPosts;
      }
    } catch (e) {
      logger.warn('Crawler', `[${this.crawler.brand}] 服务端 HTML 博客解析失败: ${(e as Error).message}`);
    }
    // 3) 浏览器 HTML 回退
    if (this.crawler.browser) {
      try {
        const htmlPosts = await this.fetchBlogsViaHtml(base);
        if (htmlPosts.length > 0) {
          logger.info('Crawler', `[${this.crawler.brand}] 博客独立模式：通过浏览器 HTML 获取 ${htmlPosts.length} 篇`);
          return htmlPosts;
        }
      } catch (e) {
        logger.warn('Crawler', `[${this.crawler.brand}] 浏览器 HTML 博客解析失败: ${(e as Error).message}`);
      }
    }
    return [];
  }

  /** 容忍非 2xx 的服务端 HTML 抓取（博客栏目页可能以 404 返回正文）；复用礼貌策略与 abortCheck */
  private async fetchHtmlTolerant(url: string, ms = 20000): Promise<string> {
    try {
      const resp = await this.crawler.politeness.fetchWithRetry(url, { timeoutMs: ms, abortCheck: this.crawler.abortCheck });
      if (!resp) return '';
      return await resp.text();
    } catch {
      return '';
    }
  }

  /** 从博客栏目页 HTML 正则抽取文章链接（<a href>标题</a>），无需浏览器 */
  private parseBlogLinksFromHtml(html: string, root: string): BlogPost[] {
    if (!html) return [];
    let host = '';
    try { host = new URL(root).host.replace(/^www\./, ''); } catch { /* ignore */ }
    const out: BlogPost[] = [];
    const seen = new Set<string>();
    const re = /<a\s+[^>]*?href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(html))) {
      const href = m[1].trim();
      const inner = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      if (!href || !inner) continue;
      let abs: string;
      try {
        abs = href.startsWith('http') ? new URL(href).toString() : new URL(href, root).toString();
      } catch { continue; }
      if (new URL(abs).host.replace(/^www\./, '') !== host) continue;
      const path = new URL(abs).pathname;
      if (/\.(css|js|png|jpg|jpeg|gif|svg|pdf|xml|ico)(\?|$)/i.test(path)) continue;
      if (!/(^|\/)(blog|blogs|news|articles?|press|journal|posts?)(\/|$)/i.test(path)) continue;
      // 拒绝 Shopify「标签/分类/作者/归档」页（非真实文章，会污染博客列表并无限下钻）
      if (/\/(tagged|tags?|categories?|authors?|archive|archives)(\/|$)/i.test(path)) continue;
      if (inner.length < 5 || inner.length > 120) continue;
      const lower = inner.toLowerCase();
      if (/(read\s*more|next|previous|prev|older|newer|archives?|category|tag)/i.test(lower)) continue;
      if (seen.has(abs)) continue;
      seen.add(abs);
      out.push({ title: inner.slice(0, 200), url: abs, publishDate: '', summary: '', keywords: [] });
    }
    return out;
  }

  /** 从列表页 HTML 抽取分页链接（?page=N 或 /page/N），用于翻页抓取全部文章 */
  private extractPaginationLinks(html: string, root: string): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    const re = /<a\s+[^>]*?href=["']([^"']*?[?&/]page\/\d+[^"']*|[^"']*?[?&]page=\d+[^"']*)["']/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(html))) {
      let abs: string;
      try {
        abs = m[1].startsWith('http') ? new URL(m[1]).toString() : new URL(m[1], root).toString();
      } catch { continue; }
      const u = new URL(abs);
      if (!/[?&]page=\d+/.test(u.search) && !/\/page\/\d+/.test(u.pathname)) continue;
      const key = u.origin + u.pathname + u.search;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(key);
    }
    return out;
  }

  /** 从文章页抽取更丰富的元信息（标题/摘要/发布时间），服务端、容忍 404 */
  private extractBlogMeta(html: string): { title: string; summary: string; publishDate: string } {
    if (!html) return { title: '', summary: '', publishDate: '' };
    const ogTitle = metaContent(html, 'og:title');
    const titleMatch = html.match(/<title>([^<]*)<\/title>/i);
    const title = (ogTitle || (titleMatch ? titleMatch[1] : '')).replace(/\s+/g, ' ').trim();
    const ogDesc = metaContent(html, 'og:description');
    const descMatch = html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']*)["']/i)
      || html.match(/<meta[^>]*content=["']([^"']*)["'][^>]*name=["']description["']/i);
    const summary = (ogDesc || (descMatch ? descMatch[1] : '')).replace(/\s+/g, ' ').trim().slice(0, 200);
    const pt = html.match(/<meta[^>]*property=["']article:published_time["'][^>]*content=["']([^"']*)["']/i)
      || html.match(/<meta[^>]*content=["']([^"']*)["'][^>]*property=["']article:published_time["']/i)
      || html.match(/<time[^>]*datetime=["']([^"']+)["']/i);
    const publishDate = pt ? pt[1] : '';
    return { title, summary, publishDate };
  }

  /** 服务端博客抓取：自动发现栏目页 + 解析链接 + 轻量文章元信息富集（无需浏览器） */
  private async fetchBlogsViaServerHtml(base: string): Promise<BlogPost[]> {
    const root = base.replace(/\/+$/, '');
    const candidates: string[] = [];
    try { candidates.push(...(await this.discoverBlogPaths(root))); } catch { /* ignore */ }
    for (const p of ['/blogs', '/blog', '/news', '/articles', '/journal', '/press', '/posts']) {
      if (!candidates.includes(p)) candidates.push(p);
    }
    // 跟随「分类枢纽页」（/blogs、/blogs/home）再下钻一层挖真实文章，
    // 同时以 MAX_PAGES 限流、seen/hub 去重，避免环与请求爆炸。
    const articles: BlogPost[] = [];
    const seenUrl = new Set<string>();
    const hubs = new Set<string>();
    const queue = [...candidates];
    let pagesFetched = 0;
    const MAX_PAGES = 80;
    while (queue.length && pagesFetched < MAX_PAGES) {
      const url = queue.shift()!;
      if (seenUrl.has(url) || hubs.has(url)) continue;
      seenUrl.add(url);
      pagesFetched++;
      const html = await this.fetchHtmlTolerant(url);
      if (!html) continue;
      const links = this.parseBlogLinksFromHtml(html, root);
      // 跟随分页（?page=N / /page/N）以抓取全部文章，而非仅第一页
      for (const pu of this.extractPaginationLinks(html, root)) {
        if (!seenUrl.has(pu) && !hubs.has(pu)) queue.push(pu);
      }
      for (const b of links) {
        if (seenUrl.has(b.url)) continue;
        // 区分「单篇文章」与「栏目枢纽页」：枢纽页路径浅（/blogs、/blogs/home），
        // 文章路径更深（/blogs/home/{slug}）。
        const segs = new URL(b.url).pathname.replace(/^\/|\/$/g, '').split('/');
        const blogIdx = segs.findIndex((s) => /^(blog|blogs|news|articles?|press|journal|posts?)$/i.test(s));
        const depthAfter = blogIdx >= 0 ? segs.length - blogIdx - 1 : 0;
        if (depthAfter <= 1) {
          // 枢纽页：加入队列下钻一层
          if (!hubs.has(b.url)) { hubs.add(b.url); queue.push(b.url); }
        } else {
          seenUrl.add(b.url);
          articles.push(b);
        }
      }
    }
    if (articles.length === 0) return [];
    // 轻量富集：最多前 12 篇抓文章页元信息（标题/摘要/时间）
    const enriched = await Promise.all(
      articles.slice(0, 12).map(async (b) => {
        const html = await this.fetchHtmlTolerant(b.url);
        if (!html) return b;
        const meta = this.extractBlogMeta(html);
        return {
          ...b,
          title: meta.title || b.title,
          summary: meta.summary || b.summary,
          publishDate: meta.publishDate || b.publishDate,
        };
      }),
    );
    const rest = articles.slice(12);
    return [...enriched, ...rest].filter((b) => b.title && b.url);
  }

  /** 从 Shopify /blogs.json（含 articles[]）解析博客列表 */
  private async fetchBlogsViaShopifyJson(base: string): Promise<BlogPost[]> {
    const url = `${base.replace(/\/+$/, '')}/blogs.json?limit=50`;
    const text = await this.fetchText(url);
    if (!text || !(text.startsWith('{') || text.startsWith('['))) return [];
    let data: any;
    try {
      data = JSON.parse(text);
    } catch {
      return [];
    }
    const articles: any[] = Array.isArray(data?.articles) ? data.articles : [];
    if (articles.length === 0) return [];
    return articles
      .slice(0, 50)
      .map((a: any) => ({
        title: a.title || '',
        url: a.url || a.blog_url || '',
        publishDate: a.published_at || a.created_at || '',
        summary: (a.summary || a.excerpt || a.content || '')
          .toString()
          .replace(/<[^>]+>/g, '')
          .slice(0, 200),
        keywords: Array.isArray(a.tags)
          ? a.tags
          : typeof a.tags === 'string'
            ? a.tags.split(',').map((t: string) => t.trim())
            : [],
      }))
      .filter((b: BlogPost) => b.title && b.url);
  }

  /**
   * 从首页导航 / sitemap 自动发现博客落地页 URL（不写死路径）。
   * 复用 siteProbe.discoverBlogPaths（含 sitemap 扫描），保持单一实现。
   */
  private async discoverBlogPaths(base: string): Promise<string[]> {
    return discoverBlogPaths(base);
  }

  /** 从 /blogs/ 落地页 HTML 解析博客卡片（需浏览器） */
  private async fetchBlogsViaHtml(base: string): Promise<BlogPost[]> {
    if (!this.crawler.browser) return [];
    const root = base.replace(/\/+$/, '');
    const page = await this.crawler.newCrawlPage(); // 统一建页入口（指纹+cookie+代理）
    // 单路径尝试：goto + 解析卡片，返回非空则命中
    const tryPath = async (url: string): Promise<BlogPost[]> => {
      try {
        await page.goto(url, { waitUntil: 'networkidle2', timeout: 30000 });
        await this.crawler.wait(page);
        const posts = await page.evaluate(() => {
          const articles = Array.from(
            document.querySelectorAll('article, .blog-card, .blog-post, [class*="blog"]'),
          );
          return articles
            .map((article) => ({
              title:
                article.querySelector('h2, h3, .title')?.textContent?.trim() || '',
              url:
                article.querySelector('a')?.getAttribute('href') ||
                article.querySelector('a')?.getAttribute('href') ||
                '',
              publishDate:
                article.querySelector('time, .date')?.getAttribute('content') ||
                article.querySelector('.date')?.textContent?.trim() ||
                '',
              summary:
                article.querySelector('.excerpt, p')?.textContent?.trim()?.substring(0, 200) ||
                '',
              keywords: [] as string[],
            }))
            .filter((b: any) => b.title && b.url);
        });
        return posts as BlogPost[];
      } catch {
        return [];
      }
    };
    try {
      // 1) 先试常见固定路径（多数站点命中，免去额外首页请求）
      // R13：扩展多路径写法（/blog, /blogs, /news, /articles, /journal, /press）
      for (const p of ['/blogs/', '/blog/', '/blog', '/news', '/articles', '/journal', '/press']) {
        const posts = await tryPath(`${root}${p}`);
        if (posts.length > 0) return posts;
      }
      // 2) 固定路径均未命中 → 从首页自动发现博客链接再试
      const discovered = await this.discoverBlogPaths(root);
      for (const u of discovered) {
        const posts = await tryPath(u);
        if (posts.length > 0) return posts;
      }
      return [];
    } finally {
      await page.close().catch(() => {});
    }
  }

  /**
   * 将博客关联到产品：以产品 seoKeywords（Shopify tags）+ 名称词 + handle 作为匹配词，
   * 命中博客标题/摘要/标签即关联（每产品最多 5 篇）。
   */
  private associateBlogs(
    blogMap: Map<string, BlogPost[]>,
    products: CrawledProduct[],
    posts: BlogPost[],
  ): void {
    if (posts.length === 0) return;
    for (const product of products) {
      const handle =
        product.url.replace(/\/$/, '').split('/').pop()?.toLowerCase() || '';
      const nameWords = (product.name || '')
        .toLowerCase()
        .split(/[\s\-_/]+/)
        .filter((w) => w.length >= 3);
      const tokens = new Set<string>([
        ...(product.seoKeywords || []).map((k) => k.toLowerCase()),
        ...nameWords,
        handle,
      ].filter(Boolean));

      const related = posts
        .filter((post) => {
          const hay = `${post.title} ${post.summary} ${(post.keywords || []).join(' ')}`.toLowerCase();
          return [...tokens].some((t) => t && hay.includes(t));
        })
        .slice(0, 5);

      if (related.length > 0) {
        blogMap.set(
          product.url,
          related.map((b) => ({ ...b, keywords: b.keywords || [] })),
        );
      }
    }
  }
}
