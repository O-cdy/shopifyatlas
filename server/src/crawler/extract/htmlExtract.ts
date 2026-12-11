/**
 * 通用 HTML 抽取回退（框架自动识别）
 * ------------------------------------------------
 * 纯 fetch 拿到的商品页 HTML，按渲染框架自动识别并归一化抽取价格/变体：
 *   next   → <script id="__NEXT_DATA__">
 *   nuxt   → __NUXT__ / window.__NUXT__
 *   jsonld → <script type="application/ld+json">（Product/Offer）
 *   html   → og:meta + 通用选择器 + 价格正则
 *
 * 四个 matcher 归一化到 ExtractedProduct；extractHtml 编排「依次 detect → 命中即 extract」。
 * 全不中 → framework='unknown'（调用方据此回退 Puppeteer 或标记重探）。
 *
 * 零 token：本模块只解析 HTML 字符串，不做任何网络请求、不出现 Authorization/storefront 调用。
 * 复用：NextMatcher 复用 productParser.extractNextDataPrices；HtmlMatcher 复用 productParser.metaContent。
 */
import { extractNextDataPrices, metaContent } from '../productParser.js';

export type FrameworkType = 'next' | 'nuxt' | 'jsonld' | 'html' | 'unknown';

export interface ExtractedProduct {
  price: number | null;
  currency: string | null;
  available: boolean | null;
  variants: { title: string; price: number | null; available: boolean | null }[];
}

export interface Matcher {
  framework: FrameworkType;
  detect(doc: string): boolean;
  extract(doc: string, strategy?: Record<string, any> | null): ExtractedProduct;
}

/** 把 "$1,299.00" / "1299.00" / "1.299,00" 等清洗为 number（失败/null 返回 null） */
export function parseMoney(s: string | number | null | undefined): number | null {
  if (s == null) return null;
  if (typeof s === 'number') return isFinite(s) && s > 0 ? s : null;
  const cleaned = String(s).replace(/[^0-9.,]/g, '');
  if (!cleaned) return null;
  const numStr = cleaned.replace(/,/g, '');
  const n = parseFloat(numStr);
  return isFinite(n) && n > 0 ? n : null;
}

const EMPTY: ExtractedProduct = { price: null, currency: null, available: null, variants: [] };

/**
 * 把 Schema.org / og:availability 的官方值严格判定为可售状态。
 * 官方枚举：InStock / OutOfStock / SoldOut / Discontinued / PreOrder / BackOrder...
 * 只有官方明确声明才返回布尔值；无法识别/缺失一律 null（不臆造、不默认可售）。
 */
export function parseAvailability(raw: string | null | undefined): boolean | null {
  if (raw == null) return null;
  const v = String(raw).trim();
  if (!v) return null;
  if (/(OutOfStock|SoldOut|Discontinued|out\s*of\s*stock|sold\s*out)/i.test(v)) return false;
  if (/(InStock|PreOrder|BackOrder|in\s*stock|available)/i.test(v)) return true;
  return null;
}

// ---------------------------------------------------------------
// NextMatcher：复用既有 extractNextDataPrices（#550 已验证 Anker 跑通）
// ---------------------------------------------------------------
export const NextMatcher: Matcher = {
  framework: 'next',
  detect(doc: string): boolean {
    return /<script\s+id=["']__NEXT_DATA__["']/i.test(doc);
  },
  extract(doc: string): ExtractedProduct {
    const nd = extractNextDataPrices(doc);
    if (!nd || (!nd.price && (!nd.variants || nd.variants.length === 0))) return EMPTY;
    const variants = (nd.variants || [])
      .filter((v) => v && (v.price != null || v.title != null || v.sku != null))
      .map((v) => ({
        title: String(v.title || v.sku || ''),
        price: parseMoney(v.price ?? v.compare_at_price ?? null),
        available: v.available ?? null,
      }));
    return {
      price: parseMoney(nd.price ?? nd.originalPrice ?? null),
      currency: nd.currency || null,
      available: variants.some((v) => v.available === true) ? true : null,
      variants,
    };
  },
};

// ---------------------------------------------------------------
// NuxtMatcher：__NUXT__ 内联 JSON 中递归扫描价格（best-effort 占位，先通框架识别）
// ---------------------------------------------------------------
export const NuxtMatcher: Matcher = {
  framework: 'nuxt',
  detect(doc: string): boolean {
    return /(?:window\.)?__NUXT__\s*=/i.test(doc);
  },
  extract(doc: string): ExtractedProduct {
    const m = doc.match(/(?:window\.)?__NUXT__\s*=\s*([\s\S]*?);?\s*(?:<\/script>|$)/i);
    if (!m) return EMPTY;
    let data: any;
    try {
      data = JSON.parse(m[1]);
    } catch {
      return EMPTY;
    }
    const prices: number[] = [];
    const variants: ExtractedProduct['variants'] = [];
    const walk = (node: any): void => {
      if (node == null || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        node.forEach(walk);
        return;
      }
      const p = node.price ?? node.priceRange?.minVariantPrice?.amount ?? node.amount;
      const cur = node.currencyCode ?? node.currency;
      if (p != null) {
        const n = parseMoney(p);
        if (n != null) prices.push(n);
        if (node.title || node.variantTitle) {
          variants.push({ title: String(node.title || node.variantTitle || ''), price: n, available: node.available ?? null });
        }
      }
      for (const k of Object.keys(node)) {
        if (k === 'price' || k === 'amount') continue;
        walk(node[k]);
      }
    };
    walk(data);
    if (!prices.length && !variants.length) return EMPTY;
    return {
      price: prices.length ? Math.min(...prices) : null,
      currency: null,
      available: variants.some((v) => v.available === true) ? true : null,
      variants,
    };
  },
};

// ---------------------------------------------------------------
// JsonLdMatcher：application/ld+json 的 Product/Offer schema（复用 buildProductFromHtml 既有解析逻辑）
// ---------------------------------------------------------------
export const JsonLdMatcher: Matcher = {
  framework: 'jsonld',
  detect(doc: string): boolean {
    return /<script[^>]*type=["']application\/ld\+json["']/i.test(doc) &&
      /"@type"\s*:\s*(?:"Product"|\[[^\]]*"Product")/i.test(doc);
  },
  extract(doc: string): ExtractedProduct {
    const items: any[] = [];
    for (const m of doc.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/g)) {
      try {
        const p = JSON.parse(m[1].trim());
        if (Array.isArray(p['@graph'])) p['@graph'].forEach((n: any) => items.push(n));
        else items.push(p);
      } catch {
        /* ignore */
      }
    }
    const prod = items.find(
      (n) => n && (n['@type'] === 'Product' || (Array.isArray(n['@type']) && n['@type'].includes('Product'))),
    );
    if (!prod) return EMPTY;
    const off = prod.offers;
    const o = Array.isArray(off) ? off[0] : off;
    if (!o) return EMPTY;
    const price = parseMoney(o.price ?? o.lowPrice ?? o.highPrice ?? null);
    if (price == null) return EMPTY;
    return {
      price,
      currency: String(o.priceCurrency || 'USD'),
      available: parseAvailability(o.availability),
      variants: [],
    };
  },
};

// ---------------------------------------------------------------
// HtmlMatcher：og:meta + 通用选择器 + 价格正则（无内联 JSON 时的最后兜底）
// ---------------------------------------------------------------
export const HtmlMatcher: Matcher = {
  framework: 'html',
  detect(doc: string): boolean {
    const hasOgPrice = !!metaContent(doc, 'og:price:amount');
    const hasPriceToken = /\$[\d,]+\.?\d*/.test(doc) || /£[\d,]+\.?\d*/.test(doc) || /€[\d,]+\.?\d*/.test(doc) || /¥[\d,]+\.?\d*/.test(doc);
    return hasOgPrice || hasPriceToken;
  },
  extract(doc: string): ExtractedProduct {
    const ogAmount = metaContent(doc, 'og:price:amount');
    const ogCurrency = metaContent(doc, 'og:price:currency');
    const ogAvail = metaContent(doc, 'og:availability');
    let price = parseMoney(ogAmount);
    if (price == null) {
      const tok = doc.match(/[\$£€¥]\s*[\d,]+\.?\d*/)?.[0];
      price = parseMoney(tok);
    }
    if (price == null) return EMPTY;
    return {
      price,
      currency: ogCurrency || (ogAmount.startsWith('£') ? 'GBP' : ogAmount.startsWith('€') ? 'EUR' : ogAmount.startsWith('¥') ? 'CNY' : 'USD'),
      available: parseAvailability(ogAvail),
      variants: [],
    };
  },
};

const MATCHERS: Matcher[] = [NextMatcher, NuxtMatcher, JsonLdMatcher, HtmlMatcher];

export interface ExtractHtmlResult {
  framework: FrameworkType;
  product: ExtractedProduct;
  /** 是否抽到任意价格（供 miss_rate 计算） */
  hit: boolean;
}

/**
 * 编排：依次 detect → 命中即 extract（首个命中优先）。
 * 全不中 → framework='unknown'，product 为空（调用方据此回退 Puppeteer / 标记重探）。
 */
export function extractHtml(doc: string): ExtractHtmlResult {
  for (const m of MATCHERS) {
    if (m.detect(doc)) {
      const product = m.extract(doc);
      return { framework: m.framework, product, hit: product.price != null || product.variants.length > 0 };
    }
  }
  return { framework: 'unknown', product: { ...EMPTY }, hit: false };
}
