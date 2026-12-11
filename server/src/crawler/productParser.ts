/**
 * 产品解析（A5-a 从 BaseCrawler 迁出）。
 * 职责：把 Shopify JSON / 产品页 HTML / DOM 抽取的原始数据，
 * 经 normalizeProduct 统一分类成 CrawledProduct。
 *
 * 协作约定：本类持有 crawler 引用，凡涉及 crawler 状态/方法的
 * （brand / currentRegion / saveRawData / classify* / parsePrice / extractCapacityKwh /
 * 多态 extractSpecsFromPage）一律经 this.crawler.* 访问，保证子类 override 仍能生效。
 */
import { Page } from 'puppeteer';
import {
  Brand, Category, SubCategory, ProductType,
  CrawledProduct, CrawledVariant, ProductSelectors,
} from './types.js';
import { currencyForRegion } from './currency.js';
// 产品 region 以「产品自身 URL」为准，不能继承爬取种子站的 region：
// US 站点的详情页里会链到 /de/ /fr/ 等市场，旧实现把这些产品全标成 US（备份库实测 89 条）。
import { inferRegionFromUrlStrict } from './SiteDiscoverer.js';
import { normalizeMetafields, aggregateVariantOptions, parseSpecTableFromHtml } from './specExtract.js';
import * as cl from './classification.js';
import { saveRawData } from './rawDataStore.js';
import type { BaseCrawler } from './BaseCrawler.js';
// P0（#645）：dedup_key 命名空间不变式的判定源，与 ProductRepository / 迁移 020 同源，禁止本地重写。
import { isShopifyNumericId } from '@cia/shared';

/** 从 <meta> 标签读取 content（顺序无关，property/content 均可前置） */
export function metaContent(html: string, key: string): string {
  let m = html.match(new RegExp(`<meta[^>]*property=["']${key}["'][^>]*content=["']([^"']*)["']`, 'i'));
  if (!m) m = html.match(new RegExp(`<meta[^>]*content=["']([^"']*)["'][^>]*property=["']${key}["']`, 'i'));
  return m ? m[1] : '';
}

/**
 * Next.js 渲染站点的 __NEXT_DATA__ 价格/变体解析结果。
 * 背景（#550）：Anker SOLIX（ankersolix.com）= Next.js + Shopify，禁用 /products.json，
 * 价格由 JS 渲染、挂在 <script id="__NEXT_DATA__">（静态 HTML 无 "amount":）。此前 TS 爬虫
 * 仅读 JSON-LD + DOM，完全没碰 __NEXT_DATA__ → Anker 0 价格。用户的 py 脚本用「直连 +
 * 解析 __NEXT_DATA__」已跑通 1359 产品带价，本模块把同一策略补进 TS 爬虫。
 */
export interface NextDataVariant {
  id?: string | number;
  title?: string;
  sku?: string;
  price?: number | string;
  compare_at_price?: number | string;
  available?: boolean;
}

export interface NextDataPriceResult {
  price?: string;
  compareAtPrice?: string;
  originalPrice?: string;
  currency?: string;
  variants?: NextDataVariant[];
}

/**
 * 从 <script id="__NEXT_DATA__"> 递归抽取价格与变体。
 * 策略：遍历任意深度的 JSON，收集
 *  - 价格线索：price / salePrice / variantPrice / amount，及 Shopify 货币对象 { amount, currencyCode }
 *  - 折扣线索：compareAtPrice / compare_at_price / originalPrice
 *  - 变体候选：带 id（或 sku+title）且带价的对象
 * 返回结构化结果；找不到 __NEXT_DATA__ 或解析失败返回 {}（零副作用）。
 */
export function extractNextDataPrices(html: string): NextDataPriceResult {
  const m = html.match(/<script\s+id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!m) return {};
  let data: any;
  try {
    data = JSON.parse(m[1]);
  } catch {
    return {};
  }
  const result: NextDataPriceResult = {};
  const variants: NextDataVariant[] = [];
  const priceNums: number[] = [];
  const origNums: number[] = [];
  let currency: string | undefined;

  const toNum = (v: any): number | null => {
    if (typeof v === 'number' && isFinite(v)) return v;
    if (typeof v === 'string') {
      const n = parseFloat(v.replace(/[^0-9.\-]/g, ''));
      return isFinite(n) ? n : null;
    }
    return null;
  };

  const visited = new WeakSet<object>();
  const walk = (node: any): void => {
    if (node === null || typeof node !== 'object') return;
    if (visited.has(node)) return;
    visited.add(node);

    // Shopify 货币对象 { amount, currencyCode }（Next.js 站常见）
    if (typeof node.amount !== 'undefined' && typeof node.currencyCode === 'string') {
      const a = toNum(node.amount);
      if (a != null) {
        priceNums.push(a);
        if (!currency) currency = node.currencyCode;
      }
    }

    if (Array.isArray(node)) {
      for (const it of node) walk(it);
      return;
    }

    // 变体候选：带 id（或 sku+title）且带价；金额对象无 id 自然被排除
    const hasPrice = ['price', 'salePrice', 'variantPrice', 'amount'].some(k => typeof node[k] !== 'undefined');
    const hasId = 'id' in node || ('sku' in node && 'title' in node);
    if (hasPrice && hasId) {
      // #567：金额对象 {amount, currencyCode} 兜底（Anker 部分页面变体价藏于此，
      // 否则 toNum 收到对象返回 null → 变体被 dedup 过滤 → nd.variants 空 → 走合成分支）。
      const rawPrice = node.price ?? node.salePrice ?? node.variantPrice ?? node.amount;
      const vp = toNum(typeof rawPrice === 'object' && rawPrice != null && 'amount' in rawPrice ? rawPrice.amount : rawPrice);
      const rawCp = node.compareAtPrice ?? node.compare_at_price;
      const vcp = toNum(typeof rawCp === 'object' && rawCp != null && 'amount' in rawCp ? rawCp.amount : rawCp);
      const title = typeof node.title === 'string' ? node.title
        : (node.title && typeof node.title === 'object' ? JSON.stringify(node.title) : '');
      variants.push({
        id: 'id' in node ? String(node.id) : undefined,
        title: title || '',
        sku: typeof node.sku === 'string' ? node.sku : ('sku' in node && node.sku != null ? String(node.sku) : ''),
        price: vp ?? undefined,
        compare_at_price: vcp ?? undefined,
        available: typeof node.available === 'boolean' ? node.available : undefined,
      });
    }

    for (const key of Object.keys(node)) {
      const lower = key.toLowerCase();
      if (lower === 'currencycode' && typeof node[key] === 'string' && !currency) {
        currency = node[key];
      } else if (lower === 'price' || lower === 'saleprice' || lower === 'variantprice') {
        const n = toNum(node[key]);
        if (n != null) priceNums.push(n);
      } else if (lower === 'compareatprice' || lower === 'compare_at_price' || lower === 'originalprice') {
        const n = toNum(node[key]);
        if (n != null) origNums.push(n);
      }
      walk(node[key]);
    }
  };
  // 仅遍历「产品子树」props.pageProps.product（与 Python 参考实现一致）：
  // 避免递归遍历整棵 __NEXT_DATA__ 把"相关产品/捆绑包/缺价变体"等 0 价节点收成变体，
  // 否则价格被 Math.min 拉到 0、变体数量爆炸（实测单页 363 候选中 362 个 price=0）。
  // 其余 Next.js 站结构不同时回退整棵 payload，保持通用性。
  const root = data?.props?.pageProps?.product ?? data;
  walk(root);

  // 去重（同 id/title/价视为一条），仅保留有正价的真实变体
  const seen = new Set<string>();
  result.variants = variants.filter(v => {
    if (v.price == null || Number(v.price) <= 0) return false;
    const k = `${v.id ?? ''}|${v.title}|${v.price}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  // 起售价 = 正值价格的最小值；排除缺价/0 价节点（Anker 大量变体 price=0 会把 min 拉到 0）
  const posPrices = priceNums.filter((p) => p > 0);
  if (posPrices.length) result.price = String(Math.min(...posPrices));
  if (origNums.length) {
    const maxO = Math.max(...origNums);
    // 仅当存在正折扣价时才回填，避免把 0 当成原价
    if (maxO > 0) {
      result.compareAtPrice = String(maxO);
      result.originalPrice = String(maxO);
    }
  }
  if (currency) result.currency = currency;

  return result;
}

export class ProductParser {
  constructor(private crawler: BaseCrawler) {}

  /**
   * 把 __NEXT_DATA__ 变体归一化为 CrawledVariant[]（仅保留有价变体）。
   * 浏览器路径与 HTML 回退路径共用，保证两种路径的变体形状一致。
   */
  public buildVariantsFromNextData(ndVariants: NextDataVariant[], sourceProductId?: string): CrawledVariant[] {
    const list: CrawledVariant[] = [];
    for (const v of ndVariants) {
      const price = v.price != null ? Number(v.price) : null;
      const cp = v.compare_at_price != null ? Number(v.compare_at_price) : null;
      if (price == null || !isFinite(price) || price <= 0) continue;
      list.push({
        sourceVariantId: v.id != null ? String(v.id) : undefined,
        sourceProductId,
        title: v.title || '',
        sku: v.sku || undefined,
        price,
        compareAtPrice: cp != null && isFinite(cp) ? cp : null,
        available: typeof v.available === 'boolean' ? v.available : null,
        sourceData: v as unknown as Record<string, any>,
      });
    }
    return list;
  }

  /**
   * 由 Shopify product JSON 构造 CrawledProduct（经 normalizeProduct 统一分类）
   *
   *  §31 原始 JSON 字段增强：保存时同时写入 _rawSource 段，
   *  包含 Shopify 官方字段名（product_id / variant_id / handle / sku / vendor /
   *  product_type / tags / published_at / created_at / updated_at / variants[]），
   *  供前端「来源验证」弹窗直接展示，运营可对照源站交叉验证。
   */
  public buildProductFromShopifyJson(p: Record<string, any>, base: string): CrawledProduct {
    const variant = (Array.isArray(p.variants) && p.variants.length) ? p.variants[0] : ({} as any);
    const price = variant.price != null ? String(variant.price) : '';
    const compare = variant.compare_at_price != null ? String(variant.compare_at_price) : '';
    const images: string[] = Array.isArray(p.images)
      ? p.images.map((im: any) => (typeof im === 'string' ? im : im?.src)).filter(Boolean)
      : [];
    const tags: string[] = typeof p.tags === 'string'
      ? p.tags.split(',').map((t: string) => t.trim()).filter(Boolean)
      : (Array.isArray(p.tags) ? p.tags.map(String) : []);
    // §SEO（#259）：Shopify JSON 路径的 seoKeywords 不应只取 tags——
    // 很多品牌（如 Jackery）产品 tags 大量为空，但 title / product_type 富含语义。
    // 兜底并入 title + product_type，与 HTML 路径（meta/title/og）策略一致，提升覆盖率。
    const seoKeywords: string[] = [];
    if (tags.length) seoKeywords.push(...tags);
    if (p.product_type) seoKeywords.push(p.product_type);
    if (p.title) seoKeywords.push(p.title);
    const uniqSeo = [...new Set(seoKeywords.map(s => String(s).trim()).filter(Boolean))].slice(0, 20);
    const description = typeof p.body_html === 'string'
      ? p.body_html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 4000)
      : '';
    const url = `${base}/products/${p.handle}`;
    const raw: Record<string, any> = {
      name: p.title || '',
      price,
      originalPrice: compare || undefined,
      currency: currencyForRegion(this.crawler.currentRegion),
      description,
      images,
      // G1（通用字段自动推断·数据地基）：充盈 specs JSON 为推断引擎语料
      //  - options[]     ：Shopify 选项名声明（"Color"/"Size"），最权威的参数 title 来源
      //  - metafields   ：品牌方手工维护的结构化规格键值对
      //  - spec_table  ：主路径解析 body_html 规格表（此前被剥成纯文本丢弃）
      //  - variant_opts：变体选项值聚合（"Color":["Red","Black"]）
      specs: {
        product_type: p.product_type || '',
        tags: p.tags || '',
        options: Array.isArray(p.options) ? p.options.filter(Boolean).map(String) : [],
        metafields: normalizeMetafields(p.metafields),
        spec_table: parseSpecTableFromHtml(p.body_html),
        variant_opts: aggregateVariantOptions(p.variants, p.options),
      },
      seoKeywords: uniqSeo,
      // 来源平台 ID（供运营在源站定位 SKU 交叉验证）
      sourceProductId: p.id ? String(p.id) : undefined,
      sourceVariantId: variant.id ? String(variant.id) : undefined,
      sourceHandle: p.handle || undefined,
      sourceSku: variant.sku || undefined,
    };
    const product = this.normalizeProduct(raw, url);
    // 回填来源平台 ID
    if (p.id) product.sourceProductId = String(p.id);
    if (variant.id) product.sourceVariantId = String(variant.id);
    if (p.handle) product.sourceHandle = p.handle;
    if (variant.sku) product.sourceSku = variant.sku;
    // Shopify 的 body_html 常为空，容量多写在 title（如 "AC200MAX 2048Wh"）；
    // 故额外用 名称+描述 重新抽取 kWh，使 capacityKwh 与子品类判定保持一致。
    product.capacityKwh = this.crawler.extractCapacityKwh({}, `${p.title || ''} ${description}`);

    // ══════════════════════════════════════════
    // §31 原始数据增强：附加 Shopify 官方字段快照
    // ══════════════════════════════════════════
    const allVariants = (Array.isArray(p.variants) ? p.variants : []).map((v: any) => ({
      id: v.id ?? null,
      title: v.title ?? '',
      sku: v.sku ?? '',
      price: v.price ?? null,
      compare_at_price: v.compare_at_price ?? null,
      // 可售状态是 Shopify 官方事实：官方未声明(undefined/null)就留 null，不臆造。
      // 库存管理开关(inventory_management)≠可售——预售/缺货/占位品的库存信号会误导。
      available: typeof v.available === 'boolean' ? v.available : null,
      position: v.position ?? null,
      weight_grams: v.grams ?? v.weight ?? null,
      vendor: v.vendor ?? p.vendor ?? '',
      created_at: v.created_at ?? null,
      updated_at: v.updated_at ?? null,
    }));
    (product as any)._rawSource = {
      // Shopify 官方字段命名（与源站 /admin/products.json 一致）
      id: p.id ?? null,
      title: p.title ?? '',
      handle: p.handle ?? '',
      product_type: p.product_type ?? '',
      vendor: p.vendor ?? '',
      tags,
      published_at: p.published_at ?? null,
      created_at: p.created_at ?? null,
      updated_at: p.updated_at ?? null,
      variants: allVariants,
      // 首选变体快捷引用
      variant_id: variant.id ?? null,
      variant_title: variant.title ?? '',
      sku: variant.sku ?? '',
      price,
      compare_at_price: compare || null,
      // 同上：官方未声明可售状态时留 null，不用 ?? true 伪装成"可售"
      available: typeof variant.available === 'boolean' ? variant.available : null,
    };

    // 变体成为一等公民：全量变体逐条落库（组合品各 SKU / 单品单变体）
    const variantList: CrawledVariant[] = allVariants.map((v: any) => ({
      sourceVariantId: v.id != null ? String(v.id) : undefined,
      sourceProductId: p.id != null ? String(p.id) : undefined,
      title: v.title || '',
      sku: v.sku || undefined,
      price: v.price != null ? Number(v.price) : null,
      compareAtPrice: v.compare_at_price != null ? Number(v.compare_at_price) : null,
      available: typeof v.available === 'boolean' ? v.available : null,
      option1: v.option1 ?? undefined,
      option2: v.option2 ?? undefined,
      option3: v.option3 ?? undefined,
      position: v.position ?? null,
      sourceData: v,
    }));
    product.variants = variantList;
    // 产品级代表价 = 变体最低价（“起售价”），更稳定且贴合电商展示
    if (variantList.length) {
      const prices = variantList.map(v => v.price).filter((x): x is number => typeof x === 'number' && isFinite(x));
      const compares = variantList.map(v => v.compareAtPrice).filter((x): x is number => typeof x === 'number' && isFinite(x));
      if (prices.length) {
        const minP = Math.min(...prices);
        product.price = minP;
        const minV = variantList.find(v => v.price === minP);
        if (minV && minV.compareAtPrice != null) product.originalPrice = minV.compareAtPrice ?? undefined;
      }
      if (compares.length && !((product.originalPrice ?? 0) > 0)) {
        product.originalPrice = Math.max(...compares);
      }
    }

    product.sourceDataPath = this.crawler.saveRawData(product);
    return product;
  }

  /**
   * 由产品页 HTML 构造 CrawledProduct（经 normalizeProduct 统一分类）。
   * 适用于关闭 JSON API 的 Shopify/Hydrogen 站：解析 JSON-LD + og 标签 + 价格 token。
   *
   * §31 增强：从 JSON-LD 的 Product schema 中抽取 sku / mpn 等标识符，
   *  并写入 _rawSource 段供溯源弹窗展示（字段量少于 Shopify JSON 路径，但尽力而为）。
   */
  public buildProductFromHtml(html: string, url: string): CrawledProduct {
    // 1) JSON-LD
    const ld: any[] = [];
    for (const m of html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
      try {
        const p = JSON.parse(m[1].trim());
        if (Array.isArray(p['@graph'])) p['@graph'].forEach((n: any) => ld.push(n));
        else ld.push(p);
      } catch { /* ignore */ }
    }
    const prod = ld.find(n => n && (n['@type'] === 'Product' || (Array.isArray(n['@type']) && n['@type'].includes('Product'))));
    let name = '';
    let price = '';
    let currency = 'USD';
    let image = '';
    let ldSku = '';
    let ldMpn = '';  // manufacturer part number（常对应 Shopify product_id）
    if (prod) {
      name = typeof prod.name === 'string' ? prod.name : (prod.name?.['@value'] || '');
      const off = prod.offers;
      const o = Array.isArray(off) ? off[0] : off;
      if (o) {
        price = String(o.price ?? o.lowPrice ?? o.highPrice ?? '');
        currency = String(o.priceCurrency || 'USD');
      }
      if (prod.image) image = Array.isArray(prod.image) ? prod.image[0] : prod.image;
      ldSku = prod.sku || '';
      ldMpn = prod.mpn || prod.identifier?.mpn || '';
    }

    // 1.5) Next.js __NEXT_DATA__ 价格兜底（#550：Anker 等 Next.js+Shopify 站价格藏于此）
    const nd = extractNextDataPrices(html);

    // 2) og / title / description 兜底
    const ogTitle = metaContent(html, 'og:title');
    const ogImage = metaContent(html, 'og:image') || image;
    const ogDesc = metaContent(html, 'og:description');
    // 标题兜底：去掉 " - <品牌展示名>" 站点后缀（泛化替代原 Anker 写死正则，#562 后续）。
    // 用爬虫所属品牌展示名动态生成，避免按品牌写死；展示名含正则特殊字符先转义、空白归一为 \s+。
    const brandName = this.crawler.brandDisplayName || this.crawler.brand;
    if (!name) {
      let cleaned = ogTitle;
      if (brandName) {
        const escaped = brandName
          .replace(/\s+/g, '\\s+')
          .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        cleaned = ogTitle.replace(new RegExp(`\\s*-\\s*${escaped}[\\s\\S]*$`, 'i'), '').trim();
      } else {
        cleaned = ogTitle.trim();
      }
      name = cleaned || (html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '');
    }
    // 价格优先级：JSON-LD > __NEXT_DATA__ > 正则 token（#550）
    if (!price) price = nd.price || (html.match(/\$[\d,]+\.?\d*/)?.[0] || '');
    if ((!currency || currency === 'USD') && nd.currency) currency = nd.currency;

    // SEO 关键词：从 HTML 解析 meta keywords / title / og:description（纯 fetch 路径，无浏览器）
    const seoKeywords: string[] = [];
    const kwMatch = html.match(/<meta[^>]*name=["']keywords["'][^>]*content=["']([^"']*)["']/i)
      || html.match(/<meta[^>]*content=["']([^"']*)["'][^>]*name=["']keywords["']/i);
    const kwMeta = kwMatch ? kwMatch[1] : '';
    if (kwMeta) seoKeywords.push(...kwMeta.split(',').map(k => k.trim()).filter(Boolean));
    const titleTag = html.match(/<title>([\s\S]*?)<\/title>/i)?.[1]?.trim();
    if (titleTag) seoKeywords.unshift(titleTag);
    if (ogDesc) seoKeywords.push(ogDesc);
    const uniqSeo = [...new Set(seoKeywords)].slice(0, 20);

    // §31 增强（R13）：HTML 路径也抽出来源标识，使 Anker / DE 回退站点同样可追溯。
    //   - ldMpn（JSON-LD 的 mpn，营销型号如 A24321A1）
    //   - handleFromUrl：从 URL /products/{handle} 取 handle，作为稳定来源标识
    //
    // ⚠️ P0（#645）根因修复：sourceProductId 的语义是 **Shopify 数字产品 ID**，
    //   而 ldMpn 是营销型号、handleFromUrl 是 URL slug，二者都不是产品 ID。
    //   旧代码 `ldMpn || handleFromUrl` 把它们写进 sourceProductId，于是 dedup_key
    //   落成 `P:canvas-bag`，与真 ID 行 `P:9610080911690` 错开命名空间 →
    //   UNIQUE(brand_id, dedup_key) 失效 → Anker 累积 941 条重复副本。
    //   现：仅数字 ID 才可占用 P: 通道；mpn 退居 sourceSku（sku 为空时），handle 归 sourceHandle。
    const handleFromUrl = this.extractHandleFromUrl(url);
    // ⚠️ #645 二轮：第二参数启用「纯数字 SKU 冒充 ID」的反向判据 ——
    //   ldMpn 与 URL handle 同值（如 eufy 赠品 `99024000002`）说明它是商家 SKU
    //   而非 Shopify product_id，必须退居 sourceSku，不得占用 P: 通道。
    const mpnIsId = isShopifyNumericId(ldMpn, handleFromUrl);
    const raw: Record<string, any> = {
      name: name.replace(/\s+/g, ' ').trim(),
      price,
      originalPrice: nd.compareAtPrice || '',
      currency,
      description: ogDesc.replace(/\s+/g, ' ').trim(),
      images: ogImage ? [ogImage] : [],
      specs: {},
      seoKeywords: uniqSeo,
      // HTML 路径：从 JSON-LD 尽力抽取（mpn 仅作 SKU 兜底，不当 ID）
      sourceSku: ldSku || (!mpnIsId && ldMpn ? ldMpn : undefined),
      // R13 + P0：只有数字 ID 才写 sourceProductId
      sourceProductId: mpnIsId ? ldMpn : undefined,
      sourceHandle: handleFromUrl || undefined,
    };
    const product = this.normalizeProduct(raw, url);
    // 回填（与 Shopify JSON 路径一致：normalizeProduct 后显式赋值）
    if (mpnIsId) product.sourceProductId = ldMpn;
    if (handleFromUrl) product.sourceHandle = handleFromUrl;
    if (!mpnIsId && ldMpn && !product.sourceSku) product.sourceSku = ldMpn;
    product.capacityKwh = this.crawler.extractCapacityKwh({}, `${name} ${raw.description}`);

    // §550：HTML 路径补充 __NEXT_DATA__ 变体（此前恒为空，致 Anker 无变体 / 无价格历史）
    if (nd.variants && nd.variants.length) {
      const variantList = this.buildVariantsFromNextData(nd.variants, handleFromUrl || product.sourceProductId);
      if (variantList.length) {
        product.variants = variantList;
        // 产品级代表价 = 变体最低价（起售价），与 Shopify JSON 路径语义一致
        const prices = variantList.map(v => v.price).filter((x): x is number => x != null && isFinite(x) && x > 0);
        if (prices.length) {
          const minP = Math.min(...prices);
          product.price = minP;
          const minV = variantList.find(v => v.price === minP);
          if (minV && minV.compareAtPrice != null) product.originalPrice = minV.compareAtPrice ?? undefined;
        }
      }
    }

    // §31：HTML 路径的 _rawSource（字段有限但保留已有结构化数据）
    (product as any)._rawSource = {
      id: null,
      title: name,
      handle: this.extractHandleFromUrl(url),
      product_type: '',
      vendor: '',
      tags: [],
      published_at: null,
      created_at: null,
      updated_at: null,
      variants: (nd.variants && nd.variants.length ? nd.variants : []),
      variant_id: null,
      variant_title: '',
      sku: ldSku || '',
      price,
      compare_at_price: null,
      available: null,
      // 标记数据来源路径
      _sourcePath: 'html_fallback',
    };

    product.sourceDataPath = this.crawler.saveRawData(product);
    return product;
  }

  /** 从 URL 中推导 handle（/products/{handle}） */
  public extractHandleFromUrl(url: string): string {
    try {
      const m = url.match(/\/products\/([^/?#]+)/i);
      return m ? m[1] : '';
    } catch { return ''; }
  }

  /**
   * 从页面提取原始产品数据 - 核心方法，子类可重写
   */
  public async extractProductData(page: Page): Promise<Record<string, any>> {
    const selectors = this.crawler.getSelectors();

    // 注意：page.evaluate 的回调会被序列化成字符串注入浏览器执行，
    // 若内部有具名函数/箭头（esbuild 会包裹 __name 辅助函数），浏览器
    // 上下文无 __name 定义会抛 "__name is not defined"。故此处全部内联，
    // 不定义任何具名内部函数。
    const data = (await page.evaluate((sel) => {
      // 解析页面内所有 JSON-LD（schema.org）
      const ld: any[] = [];
      document.querySelectorAll('script[type="application/ld+json"]').forEach((sc: any) => {
        try {
          const p = JSON.parse((sc.textContent || '').trim());
          if (Array.isArray(p['@graph'])) p['@graph'].forEach((n: any) => ld.push(n));
          else ld.push(p);
        } catch { /* ignore */ }
      });
      const prod = ld.find((n: any) => n && (n['@type'] === 'Product' || (Array.isArray(n['@type']) && n['@type'].includes('Product'))));
      const webPage = ld.find((n: any) => n && (n['@type'] === 'WebPage' || (Array.isArray(n['@type']) && n['@type'].includes('WebPage'))));

      let ldProductName = '';
      let ldWebPageName = '';
      if (prod && prod.name) ldProductName = typeof prod.name === 'string' ? prod.name : (prod.name['@value'] || '');
      if (webPage && webPage.name) ldWebPageName = webPage.name.replace(/\s*\|\s*BLUETTI.*$/i, '').trim();

      let ldPrice = '';
      let ldCurrency = '';
      let ldImage = '';
      if (prod) {
        const off = prod.offers;
        if (off) {
          const o = Array.isArray(off) ? off[0] : off;
          if (o) {
            // JSON-LD 的 price 常为数值，统一转字符串避免 parsePrice 调 .match 崩溃
            ldPrice = String(o.price ?? o.lowPrice ?? o.highPrice ?? '');
            ldCurrency = String(o.priceCurrency || '');
          }
        }
        if (prod.image) ldImage = Array.isArray(prod.image) ? prod.image[0] : prod.image;
      }

      const ogImage = document.querySelector('meta[property="og:image"]')?.getAttribute('content') || '';

      const domName = sel.name ? (document.querySelector(sel.name)?.textContent?.trim() || '') : '';
      const priceText = sel.price ? (document.querySelector(sel.price)?.textContent?.trim() || '') : '';
      const origText = sel.originalPrice ? (document.querySelector(sel.originalPrice)?.textContent?.trim() || '') : '';
      const descText = sel.description ? (document.querySelector(sel.description)?.textContent?.trim() || '') : '';

      // 兜底价格提取：Shopify 自定义主题常无标准 .price 类，价格在 pm-price-wrapper / price hidden 等自定义类
      // 关键点：取元素内【第一个】价格 token；不按整段文本长度过滤（价格容器常把多价打包在一处）
      const priceSel = '[class*="price"],[class*="Price"],[class*="amount"],[class*="Amount"],[data-price]';
      const priceEls = Array.from(document.querySelectorAll(priceSel))
        .map((el: any) => {
          const cls = (el.getAttribute('class') || '').toLowerCase();
          const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
          const m = txt.match(/\$[\d,]+\.?\d*/);
          return { cls, token: m ? m[0] : '' };
        })
        .filter((o: any) => o.token && !/hidden|save|compare|original|was|strike|old|affirm|ala-price|discount|off\b|saving|financ|install|month|per\s*mo/i.test(o.cls));
      const domPrice = priceEls.length ? priceEls[0].token : '';
      const origEls = Array.from(document.querySelectorAll(priceSel))
        .map((el: any) => {
          const cls = (el.getAttribute('class') || '').toLowerCase();
          const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
          const m = txt.match(/\$[\d,]+\.?\d*/);
          return { cls, token: m ? m[0] : '' };
        })
        .filter((o: any) => o.token && /hidden|compare|original|was|strike|old/i.test(o.cls));
      const domOrig = origEls.length ? origEls[0].token : '';

      // 名称优先级：JSON-LD 产品名 > 干净的 DOM 标题(无换行) > WebPage 名 > DOM(含换行) > 页面 title
      // 说明：BLUETTI 等内容站的 h1 常为带口号的英雄大标题(含换行)，此时改用 JSON-LD 的 WebPage.name
      const finalName = (ldProductName && ldProductName.trim())
        || (domName && !/\n/.test(domName) ? domName : '')
        || ldWebPageName
        || domName
        || (document.title || '');
      const cleanName = finalName.replace(/\s+/g, ' ').replace(/\s*\|\s*BLUETTI.*$/i, '').trim();

      return {
        // 优先级顺序见 finalName（绝不臆造价格/名称）
        name: cleanName,
        // 价格优先级：JSON-LD > 选择器 > DOM 兜底（绝不臆造）
        price: ldPrice || priceText || domPrice,
        originalPrice: origText || domOrig,
        currency: ldCurrency,
        description: descText || (prod && prod.description ? prod.description : '') || (webPage && webPage.description ? webPage.description : ''),
        images: [
          ...(ldImage ? [ldImage] : []),
          ...Array.from(document.querySelectorAll(sel.images)).map((img: any) => img.src || '').filter(Boolean),
          ...(ogImage ? [ogImage] : []),
        ].slice(0, 10),
        // §550：Next.js __NEXT_DATA__ 原始串，Node 侧解析价格/变体
        ndRaw: (document.querySelector('script#__NEXT_DATA__') || document.querySelector("script[id='__NEXT_DATA__']"))?.textContent
          || (document.querySelector('script#__NEXT_DATA__') || document.querySelector("script[id='__NEXT_DATA__']"))?.innerHTML
          || '',
      };
    }, selectors as any)) as Record<string, any>;

    // §550：Next.js __NEXT_DATA__ 价格兜底（Anker 等 Next.js+Shopify 站）
    const nd = extractNextDataPrices((data as any).ndRaw || '');
    if (!data.price && nd.price) data.price = nd.price;
    if (!data.originalPrice && nd.compareAtPrice) data.originalPrice = nd.compareAtPrice;
    if (!data.currency && nd.currency) data.currency = nd.currency;
    if (nd.variants && nd.variants.length) (data as any).variants = nd.variants;

    // 规格 / SEO 在 Node 侧调用（浏览器上下文内不可引用实例方法）
    data.specs = await this.crawler.extractSpecsFromPage(page, selectors.specs);
    data.seoKeywords = await this.extractSeoKeywords(page);

    return data;
  }

  /**
   * 提取SEO关键词（meta标签、title等）
   */
  public async extractSeoKeywords(page: Page): Promise<string[]> {
    return page.evaluate(() => {
      const keywords: string[] = [];

      // 从 meta keywords
      const kwMeta = document.querySelector('meta[name="keywords"]')?.getAttribute('content');
      if (kwMeta) keywords.push(...kwMeta.split(',').map(k => k.trim()).filter(Boolean));

      // 从 title
      const title = document.title?.trim();
      if (title) keywords.unshift(title);

      // 从 og:description
      const desc = document.querySelector('meta[property="og:description"]')?.getAttribute('content');
      if (desc) keywords.push(desc);

      return [...new Set(keywords)].slice(0, 20);  // 去重且最多20个
    });
  }

  /**
   * 数据标准化 - 将原始数据转为统一格式
   *
   * §31 增强：从 raw 输入中提取 sourceProductId / sourceVariantId /
   * sourceHandle / sourceSku，确保无论走 Shopify JSON 还是 HTML 回退路径，
   * 这些关键字段都能透传到 CrawledProduct 并最终落入原始 JSON 文件。
   */
  public normalizeProduct(raw: Record<string, any>, url: string): CrawledProduct {
    const cat = this.crawler.classifyCategory(raw);
    const product: CrawledProduct = {
      brand: this.crawler.brand,
      name: raw.name || 'Unknown',
      url,
      price: this.crawler.parsePrice(raw.price),
      originalPrice: raw.originalPrice ? this.crawler.parsePrice(raw.originalPrice) : undefined,
      currency: (raw.currency as string) || 'USD',
      // 单一落点：URL 有明确市场信号则用它，否则才回退爬取任务区域。
      region: inferRegionFromUrlStrict(url) || this.crawler.currentRegion || 'US',
      category: cat,
      subCategory: this.crawler.classifySubCategory(raw, cat),
      capacityKwh: this.crawler.extractCapacityKwh(raw.specs || {}, raw.description || ''),
      type: this.crawler.detectBundleType(raw.name, raw.description || '', raw.specs),
      specs: raw.specs || {},
      description: raw.description || '',
      images: (raw.images || []).slice(0, 10), // 最多10张图
      seoKeywords: raw.seoKeywords || [],
      blogs: [],
      crawledAt: new Date().toISOString(),
      // §31：透传来源平台 ID（raw 中可能由上游 buildProductFromShopifyJson/Html 填充）
      sourceProductId: raw.sourceProductId as string | undefined,
      sourceVariantId: raw.sourceVariantId as string | undefined,
      sourceHandle: raw.sourceHandle as string | undefined,
      sourceSku: raw.sourceSku as string | undefined,
    };

    // 数据质量标记：在归一化后、落库前计算，供「数据质量」视图与复核渠道使用。
    // 这些标记是"爬取阶段可客观判定"的缺失，不臆造任何数值。
    const flags: string[] = [];
    if (!(product.price > 0)) flags.push('missing_price');
    if (!product.images || product.images.length === 0) flags.push('missing_image');
    if (!(product.capacityKwh > 0) &&
        (cat === Category.ENERGY_STORAGE || cat === Category.SOLAR_PANEL)) {
      flags.push('missing_capacity');
    }
    if (!product.specs || Object.keys(product.specs).length === 0) flags.push('missing_specs');
    product.qualityFlags = flags;

    return product;
  }
}
