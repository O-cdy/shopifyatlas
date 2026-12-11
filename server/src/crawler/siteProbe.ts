/**
 * 站点平台自动识别 + 接口能力探测
 * ============================================================================
 * 目标（用户产品愿景）：爬虫应能「自动识别网站平台」（Shopify / WordPress /
 * WooCommerce / 其他），并「自动探测可用接口」（products.json / blogs.json /
 * cart.js / 产品 .js 渲染），而非把品牌/平台写死在子类里。
 *
 * 本模块为纯逻辑 + 轻量网络探测，可被：
 *   - GenericShopifyCrawler.autoProbe() 在爬取前调用，自动选定抓取策略；
 *   - SiteDiscoverer 在站点发现时调用，记录平台信号。
 */

import { getPolitenessPolicy } from './PolitenessPolicy.js';
import logger from '../utils/logger.js';

/** 站点平台类型 */
export type Platform = 'shopify' | 'wordpress' | 'woocommerce' | 'unknown';

/** 产品抓取策略 */
export type ProductStrategy = 'ShopifyJSON' | 'ShopifyJS' | 'DomRender' | 'FetchHtml';

/** 博客抓取策略 */
export type BlogStrategy = 'BlogJson' | 'BlogDom' | 'none';

/** 站点接口能力探测结果 */
export interface SiteCapabilities {
  platform: Platform;
  productStrategy: ProductStrategy;
  blogStrategy: BlogStrategy;
  /** /cart.js 是否可达（购物车接口可用） */
  cartAvailable: boolean;
  /** 置信度 0..1（命中信号越多越高） */
  confidence: number;
  /** 命中的信号标签，便于排查 */
  signals: string[];
  /** 探测耗时（毫秒） */
  elapsedMs: number;
  probedAt: string;
}

const policy = getPolitenessPolicy();
const UA =
  process.env.CRAWL_USER_AGENT ||
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

/**
 * 从首页/任意 HTML 纯函数判定平台（无网络，便于单测与发现期复用）。
 */
export function classifyPlatformFromHtml(html: string): Platform {
  if (!html) return 'unknown';
  const h = html.toLowerCase();

  // ---- Shopify 强信号 ----
  if (h.includes('cdn.shopify.com')) return 'shopify';
  if (h.includes('myshopify.com')) return 'shopify';
  if (
    h.includes('shopify.theme') ||
    h.includes('window.shopify') ||
    h.includes('shopify.locale')
  )
    return 'shopify';
  if (
    h.includes('shopify-features') ||
    h.includes('shopify_pay') ||
    h.includes('/products.json')
  )
    return 'shopify';
  if (/\/products\/[a-z0-9-_]+\.js/i.test(h)) return 'shopify';

  // ---- WooCommerce ----
  if (h.includes('woocommerce') || h.includes('/wc-api') || /\bwc-/.test(h))
    return 'woocommerce';

  // ---- WordPress ----
  if (
    h.includes('wp-content') ||
    h.includes('wp-includes') ||
    h.includes('wordpress')
  )
    return 'wordpress';

  return 'unknown';
}

/**
 * robots 合规的纯文本抓取（带超时与重试，由 PolitenessPolicy 注入 UA）。
 * 注意：此处不调用 policy.isAllowed() 拦截 —— 与 BaseCrawler 的 Shopify
 * JSON 抓取行为保持一致（后者直接 fetchWithRetry，未做 Disallow 拦截）。
 * 探测的目的是反映「爬虫实际能用哪些接口」，若在此处按 robots 拦截，
 * 会低估 products.json / cart.js 等的可用性，导致 autoProbe 误关 JSON 批量
 * 路径（回归）。礼貌延迟仍由 crawler 在爬取时按 Crawl-delay 落实。
 */
async function fetchText(url: string): Promise<string | null> {
  const resp = await policy.fetchWithRetry(
    url,
    { method: 'GET', headers: { 'User-Agent': UA }, timeoutMs: 12000 },
    1,
    12000,
  );
  if (!resp || !resp.ok) return null;
  try {
    const ct = resp.headers.get('content-type') || '';
    const text = await resp.text();
    // Shopify 的 .js 接口（cart.js / products/{handle}.js）常以 text/javascript 返回 JSON，
    // 故"类 JSON"判定需同时接受 json 与 javascript 两种 content-type。
    const isJsonish = /json|javascript/i.test(ct);
    // JSON 端点原样返回；HTML 端点仅取前 500KB 用于平台识别/抽取 handle
    return isJsonish ? text : text.slice(0, 500_000);
  } catch {
    return null;
  }
}

/**
 * 自动发现博客落地页 URL（不写死路径）。
 * 优先级：
 *  1) sitemap.xml → 找 blog 子地图 → 收集其 <loc>（多为博客栏目落地页，如 /blogs/news）；
 *  2) 回退：首页导航链接扫描。
 * 仅保留「栏目级」浅路径（最多一个子段），避免把单篇文章 URL 误当作落地页。
 */
export async function discoverBlogPaths(base: string): Promise<string[]> {
  const root = base.replace(/\/+$/, '');
  let host = '';
  try { host = new URL(root).host.replace(/^www\./, ''); } catch { /* ignore */ }
  const sameHost = (u: URL) => !host || u.host.replace(/^www\./, '') === host;
  // 栏目级浅路径：/blog 或 /blog/{section}
  // R13：允许可选语言前缀（/fr/blogs、/de/news 等多语言栏目标），避免同国家多语言博客被漏抓
  const SHALLOW = /(?:\/[a-z]{2}(?:\b|_|-))?(blog|blogs|news|articles|press|journal)(\/[a-z0-9_-]+)?\/?$/i;
  const out = new Set<string>();
  const push = (url: string) => {
    try {
      const u = url.startsWith('http') ? new URL(url) : new URL(url, root);
      if (sameHost(u) && SHALLOW.test(u.pathname)) out.add(u.toString().replace(/\/+$/, ''));
    } catch { /* ignore */ }
  };

  // 1) sitemap：blog 子地图
  try {
    const sm = await fetchText(`${root}/sitemap.xml`);
    if (sm) {
      const subs = [...sm.matchAll(/<loc>([^<]*)<\/loc>/g)]
        .map((m) => m[1])
        .filter((u) => /blog/i.test(u));
      for (const sub of subs.slice(0, 4)) {
        const subXml = await fetchText(sub);
        if (!subXml) continue;
        for (const loc of [...subXml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1])) {
          push(loc);
        }
      }
    }
  } catch { /* ignore */ }

  // 2) 回退：首页导航链接扫描
  if (out.size === 0) {
    const html = await fetchText(`${root}/`);
    if (html) {
      const re = /href="([^"]+)"/gi;
      let m: RegExpExecArray | null;
      while ((m = re.exec(html))) {
        const u = m[1].trim();
        if (!u || /^#|mailto:|tel:/i.test(u)) continue;
        push(u);
      }
    }
  }

  return [...out].slice(0, 10);
}

/** JSON 抓取：非 JSON（被重定向为 HTML）或失败均返回 null */
async function fetchJson(url: string): Promise<unknown | null> {
  const resp = await policy.fetchWithRetry(
    url,
    { method: 'GET', headers: { 'User-Agent': UA }, timeoutMs: 12000 },
    1,
    12000,
  );
  if (!resp || !resp.ok) return null;
  const ct = resp.headers.get('content-type') || '';
  // 接受 application/json 与 text/javascript（Shopify .js 接口）
  if (!/json|javascript/i.test(ct)) return null; // 被重定向为 HTML → 非 JSON 接口
  try {
    return await resp.json();
  } catch {
    return null;
  }
}

/**
 * 获取首页 HTML（用于平台识别 + 抽取产品/博客 handle）。
 */
export async function fetchHomeHtml(url: string): Promise<string | null> {
  const base = url.replace(/\/+$/, '');
  return fetchText(`${base}/`);
}

/** 探测选项：quick 只做 Shopify 闸门所需的最小探测，跳过博客/购物车（站点接入延迟敏感路径）。 */
export interface ProbeCapabilitiesOptions {
  quick?: boolean;
}

/**
 * 探测站点接口能力（best-effort，单项失败不影响整体）。
 *
 * 依次验证：
 *  1) /products.json?limit=1            → ShopifyJSON（首选，批量稳定）
 *  2) /products/{handle}.js（含数字 variant）→ ShopifyJS（JSON 被禁时回退）
 *  3) /blogs.json 或 /blogs/{handle}.json → BlogJson
 *  4) /blogs/ 落地页 HTML            → BlogDom（最终回退）
 *  5) /cart.js                          → cartAvailable
 *
 * quick=true 时只执行 1/2：站点接入只需判定「是不是 Shopify + 走哪条产品接口」，
 * 博客/购物车与闸门无关，却会串行触发 sitemap + 多个 blog 落地页探测（keychron 实测 14.7s）。
 */
export async function probeCapabilities(
  baseUrl: string,
  opts: ProbeCapabilitiesOptions = {},
): Promise<SiteCapabilities> {
  const start = Date.now();
  const base = baseUrl.replace(/\/+$/, '');
  const signals: string[] = [];
  let platform: Platform = 'unknown';

  // quick 模式：/products.json 是 Shopify 的充分证据，先走它。
  // 首页在反爬下可能 429 + cf-mitigated（keychron 2026-12-11 实测），
  // 先取首页会把明明可接入的站误判成「非 Shopify」，还白耗两轮挑战退避（3s+6s）。
  if (opts.quick) {
    const quickProdJson = (await fetchJson(`${base}/products.json?limit=1`)) as
      | { products?: unknown[] }
      | null;
    if (quickProdJson && Array.isArray(quickProdJson.products)) {
      const quickSignals = ['platform:shopify(from-json)', 'products.json', 'quick-probe'];
      return {
        platform: 'shopify',
        productStrategy: 'ShopifyJSON',
        blogStrategy: 'none',
        cartAvailable: false,
        confidence: Math.min(1, quickSignals.length * 0.2 + 0.2),
        signals: quickSignals,
        elapsedMs: Date.now() - start,
        probedAt: new Date().toISOString(),
      };
    }
  }

  // 1) 平台识别（首页）
  const home = await fetchHomeHtml(base);
  if (home) {
    platform = classifyPlatformFromHtml(home);
    if (platform !== 'unknown') signals.push(`platform:${platform}`);
  }

  // 2) 产品接口：优先 /products.json
  let productStrategy: ProductStrategy = 'DomRender';
  const prodJson = (await fetchJson(`${base}/products.json?limit=1`)) as
    | { products?: unknown[] }
    | null;
  if (prodJson && Array.isArray(prodJson.products)) {
    productStrategy = 'ShopifyJSON';
    signals.push('products.json');
    if (platform === 'unknown') {
      platform = 'shopify';
      signals.push('platform:shopify(from-json)');
    }
  } else if (home) {
    // 回退：从首页抽取一个产品 handle，验证 /products/{handle}.js
    const m = home.match(/\/products\/([a-z0-9-_]+)(?:\.js)?/i);
    const handle = m?.[1];
    if (handle) {
      const js = await fetchText(`${base}/products/${handle}.js`);
      if (js && /"variants"\s*:\s*\[/.test(js) && /"id"\s*:\s*\d+/.test(js)) {
        productStrategy = 'ShopifyJS';
        signals.push(`products.js:${handle}`);
        if (platform === 'unknown') {
          platform = 'shopify';
          signals.push('platform:shopify(from-js)');
        }
      }
    }
  }
  if (productStrategy === 'DomRender') signals.push('product:dom-fallback');

  // 3) 博客接口（quick 模式跳过：与 Shopify 闸门无关，sitemap + blog 落地页是主要耗时源）
  let blogStrategy: BlogStrategy = 'none';
  let cartAvailable = false;
  if (!opts.quick) {
    const blogJson = (await fetchJson(`${base}/blogs.json?limit=1`)) as
      | { articles?: unknown[]; blog?: unknown }
      | null;
    if (blogJson && (Array.isArray(blogJson.articles) || blogJson.blog)) {
      blogStrategy = 'BlogJson';
      signals.push('blogs.json');
    } else {
      // 回退：抽取博客 handle 验证 /blogs/{handle}.json
      if (home) {
        const bm = home.match(/\/blogs\/([a-z0-9-_]+)(?:\.js)?/i);
        const bHandle = bm?.[1];
        if (bHandle) {
          const bj = (await fetchJson(`${base}/blogs/${bHandle}.json?limit=1`)) as
            | { articles?: unknown[]; article?: unknown; blog?: unknown }
            | null;
          if (bj && (Array.isArray(bj.articles) || bj.article || bj.blog)) {
            blogStrategy = 'BlogJson';
            signals.push(`blogs.${bHandle}.json`);
          }
        }
      }
      if (blogStrategy === 'none') {
        // 最终回退：/blogs/ 落地页存在即视为可 HTML 抓取
        const blogHtml = await fetchText(`${base}/blogs/`);
        if (blogHtml && /<article|blog-card|blog-post|class="[^"]*blog/i.test(blogHtml)) {
          blogStrategy = 'BlogDom';
          signals.push('blogs/(html)');
        }
      }

      // 固定路径均未命中 → 从首页自动发现博客链接再验证（不写死路径）
      if (blogStrategy === 'none') {
        const discovered = await discoverBlogPaths(base);
        for (const u of discovered) {
          const html = await fetchText(u);
          if (html && /<article|blog-card|blog-post|class="[^"]*blog/i.test(html)) {
            blogStrategy = 'BlogDom';
            signals.push(`blog:${u.replace(base, '')}`);
            break;
          }
        }
      }
    }

    // 4) 购物车接口（quick 模式跳过）
    const cart = await fetchJson(`${base}/cart.js`);
    if (cart) {
      cartAvailable = true;
      signals.push('cart.js');
    }
  }

  const confidence = Math.min(
    1,
    signals.length * 0.2 + (platform !== 'unknown' ? 0.2 : 0),
  );

  logger.info(
    'SiteProbe',
    `[${base}] ${platform} | product=${productStrategy} | blog=${blogStrategy} | cart=${cartAvailable} | signals=${signals.join(',')}`,
  );

  return {
    platform,
    productStrategy,
    blogStrategy,
    cartAvailable,
    confidence,
    signals,
    elapsedMs: Date.now() - start,
    probedAt: new Date().toISOString(),
  };
}
