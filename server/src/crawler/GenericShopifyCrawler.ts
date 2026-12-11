/**
 * 通用 Shopify 爬虫（配置驱动，零品牌写死）
 * ============================================================================
 * 取代原先的 BluettiCrawler / JackeryCrawler / EcoFlowCrawler 三个几乎相同的
 * 子类。所有 Shopify 建站站点共享同一套 JSON 批量接口契约，无需按品牌写死
 * 选择器；仅在 DOM 回退时才用到一套通用选择器。站点 URL 来自 brand_sites
 * （由 SiteDiscoverer 自动发现），而非硬编码。
 *
 * 行为：
 *  - 默认优先 Shopify JSON 批量抓取（最快、最稳定、不受 DOM 选择器漂移影响）；
 *  - 爬取前自动探测平台与接口能力（autoProbe），按结果微调策略；
 *  - 博客抓取继承 BaseCrawler 的通用 fetchBlogPages（根治"博客=0"）。
 */

import { BaseCrawler } from './BaseCrawler.js';
import { Brand, ProductSelectors } from './types.js';
import logger from '../utils/logger.js';
import { probeCapabilities, SiteCapabilities } from './siteProbe.js';
// #592：HTML 回退总开关（env 门控，默认 off）
import { HTML_FALLBACK_ENABLED } from '../database/repositories/siteStrategy.js';

/** 通用爬虫构造选项（全部来自运行时配置，无品牌硬编码） */
export interface GenericCrawlerOptions {
  /** 品牌枚举（仅用于数据归属，不影响抓取逻辑） */
  brand: Brand;
  /** 品牌展示名（如 'Anker Solix'）；#592 泛化 og:title 后缀清洗用，缺省回落 brand 键 */
  brandDisplayName?: string;
  /** 当前区域站点的基准 URL（来自 brand_sites.site_url） */
  baseUrl: string;
  region?: string;
  locale?: string;
  /** 是否优先 Shopify JSON 批量抓取（默认 true） */
  useShopifyJsonProducts?: boolean;
  /** 是否启用浏览器（DOM 回退 / 博客 HTML 抓取用；默认 true） */
  useBrowser?: boolean;
  delayMs?: number;
}

/** 一套覆盖主流 Shopify 主题结构的通用选择器（仅 DOM 回退时使用） */
const UNIVERSAL_SELECTORS: ProductSelectors = {
  productList:
    '.collection-grid, .products-grid, .product-list, [data-products]',
  productLink:
    '.grid__item a, .product-card a, .product-item a, a[href*="/products/"]',
  name: 'h1.product-title, .product-name, h1, [data-product-title]',
  price:
    '.price__regular, .money, .product-price, [data-product-price], [itemprop="price"]',
  originalPrice: '.price__sale, .compare-at-price, s.price-item, del',
  description:
    '.product-description, .rte, #ProductDescription, [itemprop="description"]',
  specs:
    '.product-specs, .specs-section, .specifications, #specs, .product-features, .tech-specs',
  images: '.product-media img, .product-image img, img[src*="cdn.shopify"]',
};

export class GenericShopifyCrawler extends BaseCrawler {
  private cfg: GenericCrawlerOptions;
  private caps?: SiteCapabilities;

  constructor(opts: GenericCrawlerOptions) {
    super(opts.brand);
    this.cfg = opts;
    this.brandDisplayName = opts.brandDisplayName ?? String(opts.brand);
    this.useShopifyJsonProducts = opts.useShopifyJsonProducts ?? true;
    this.useBrowser = opts.useBrowser ?? true;
    this.delayMs = opts.delayMs ?? parseInt(process.env.CRAWL_DELAY_MS || '3500', 10);
    // 区域覆盖：使发现/列表/JSON/博客等路径都指向正确的区域站
    this.overrideBase = opts.baseUrl;
    this.currentRegion = opts.region;
  }

  /**
   * 自动探测平台与接口能力（best-effort；失败不阻断主流程）。
   * 依据探测结果微调抓取策略，让"任何 Shopify 建站站点"都能被正确处理，
   * 而不依赖写死的品牌子类。
   */
  async autoProbe(): Promise<void> {
    try {
      const caps = await probeCapabilities(this.cfg.baseUrl);
      this.caps = caps;
      // P1（D3）修正：以 productStrategy 为准，而非 platform。
      // 此前 platform==='shopify' 即启用 JSON 批量 —— 对「Shopify 建站但禁用
      // /products.json」的站点（如 Anker）会先撞死接口再回退，白费请求且易误判。
      if (caps.productStrategy === 'ShopifyJSON') {
        this.useShopifyJsonProducts = true;
        this.useBrowser = true; // 博客/规格回退仍需浏览器
      } else {
        // ShopifyJS（.js 单品接口可用）或 DomRender（接口全禁）：禁用 JSON 批量，
        // 改用纯 fetch 直连 HTML + 解析 __NEXT_DATA__（Anker 等 Next.js+Shopify 站）。
        // 博客/SEO 由 crawlAll 的 needsTempBrowser 临时浏览器兜底，无头浏览器恒定=false。
        this.useShopifyJsonProducts = false;
        this.useBrowser = false;
        // #592：禁用 JSON 批量的站点走纯 fetch 直爬；框架识别 + 策略缓存由抓取阶段写入
        // site_extract_strategy（HTML_FALLBACK_ENABLED 门控，默认 off 不触发）。
        if (HTML_FALLBACK_ENABLED) {
          logger.info('Crawler', `[${this.brand}] HTML 回退已启用：抓取阶段将自动识别框架并写入 site_extract_strategy 缓存`);
        }
      }
      logger.info(
        'Crawler',
        `[${this.brand}] 平台探测 → ${caps.platform} | product=${caps.productStrategy} | blog=${caps.blogStrategy} | cart=${caps.cartAvailable}`,
      );
    } catch (e) {
      logger.warn(
        'Crawler',
        `[${this.brand}] 平台探测失败，沿用默认 Shopify 策略: ${(e as Error).message}`,
      );
    }
  }

  /** 最近一次探测到的站点能力（供 UI / 日志展示） */
  get capabilities(): SiteCapabilities | undefined {
    return this.caps;
  }

  protected getBaseUrl(): string {
    return this.cfg.baseUrl;
  }

  public getProductListUrl(): string {
    return `${this.effectiveBase()}/collections/all`;
  }

  public getSelectors(): ProductSelectors {
    return UNIVERSAL_SELECTORS;
  }

  /**
   * 通用规格提取：覆盖 Shopify 常见结构
   * （表格 / dl-dt-dd / li 冒号 / 自定义 spec-item）。
   */
  public async extractSpecsFromPage(
    page: import('puppeteer').Page,
    specSelector: string,
  ): Promise<Record<string, string>> {
    // 注意：page.evaluate 的回调会被序列化成字符串注入浏览器执行，
    // 若内部有「具名绑定」的函数/箭头（const fn = () => {} / function fn(){}），
    // esbuild（tsx dev 模式默认 keepNames）会包裹成 __name(fn, "fn")，而浏览器
    // 上下文没有 __name 定义 → 抛 "__name is not defined"。
    // 故此处不定义任何具名内部函数：分级选择器改为数据驱动循环，
    // 归一化逻辑只写一处，回退语义与原实现严格等价（按 specs 是否为空回退）。
    return page.evaluate((sel: string) => {
      const specs: Record<string, string> = {};
      const container = document.querySelector(sel) || document.body;
      if (!container) return specs;

      for (const level of ['table', 'dl', 'li']) {
        const pairs: string[][] = [];

        if (level === 'table') {
          // 1) 表格行
          container.querySelectorAll('table tr, tr').forEach((row) => {
            const cells = row.querySelectorAll('td, th');
            if (cells.length >= 2) {
              pairs.push([cells[0].textContent || '', cells[1].textContent || '']);
            }
          });
        } else if (level === 'dl') {
          // 2) dl / dt-dd
          container.querySelectorAll('dl div, dl').forEach((dl) => {
            dl.querySelectorAll('dt').forEach((dt) => {
              pairs.push([dt.textContent || '', dt.nextElementSibling?.textContent || '']);
            });
          });
        } else {
          // 3) li / 自定义 spec-item（"Key: Value" 或 "Key  Value"）
          container.querySelectorAll('li, .spec-item, [data-spec]').forEach((item) => {
            const text = (item.textContent || '').trim();
            const m = text.match(/^(.+?)[:：\s]{1,3}(.+)$/);
            if (m) pairs.push([m[1], m[2]]);
          });
        }

        // 归一化：去尾部冒号 / trim / 首次出现优先（等价于原 push()）
        for (const pair of pairs) {
          const key = (pair[0] || '').trim().replace(/[:：]+$/, '').trim();
          const val = (pair[1] || '').trim();
          if (key && val && !specs[key]) specs[key] = val;
        }

        // 本级已抓到有效规格则不再回退到下一级（与原 Object.keys 判空等价）
        if (Object.keys(specs).length > 0) break;
      }

      return specs;
    }, specSelector);
  }
}
