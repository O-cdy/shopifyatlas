/**
 * 防御纵深 Tier3：Shopify 官方 Storefront API 连接器（GraphQL，env 门控，零新依赖）。
 * ============================================================================
 * Tier1/Tier2 都是在「爬」——无论指纹多干净、IP 多干净，本质上仍在和反爬对抗。
 * Tier3 换赛道：**走官方授权通道**，反爬对其不适用（token 即身份），也不受
 * `/products.json` 是否被禁用、前端是否改 JS 渲染的影响。代价是需要品牌方或
 * 自有店铺提供 Storefront Access Token，因此同样**无 token 即 no-op**。
 *
 * 配置（品牌级优先于全局）：
 *   SHOPIFY_STOREFRONT_TOKEN_<BRAND>=xxxx   例：SHOPIFY_STOREFRONT_TOKEN_ANKER
 *   SHOPIFY_STOREFRONT_TOKEN=xxxx           全局回退
 *   SHOPIFY_STOREFRONT_API_VERSION=2024-07  可选，缺省 2024-07
 *
 * 设计要点：
 *   - **不重复归一化逻辑**：GraphQL 节点先适配成 Shopify REST 形状，再交给既有的
 *     `productParser.buildProductFromShopifyJson` 分类落库，产物与其它路径逐字段一致；
 *   - 适配函数是**纯函数**，可被 gate 确定性断言（无需真实 token / 网络）。
 */
import logger from '../utils/logger.js';
import { getRuntimeBrandPairs, toExecBrandKey } from '../services/brandKeys.js';

/**
 * 品牌准入：Storefront API 属官方授权通道（需 token），按项目宪法 §6.8
 * 「Tier3 仅限自家 Bluetti / 绝不索要竞品 token」，竞品站即使误配 token
 * 也必须 no-op。此处用 brands 表 is_competitor 单源判定，不硬编码品牌名。
 */
function isOwnBrand(brand: string): boolean {
  const key = toExecBrandKey(brand);
  const pair = getRuntimeBrandPairs().find((p) => p.key === key);
  return pair ? !pair.isCompetitor : false;
}

/** Storefront API 版本（可 env 覆盖；Shopify 版本按季度滚动） */
export function storefrontApiVersion(): string {
  const v = (process.env.SHOPIFY_STOREFRONT_API_VERSION || '').trim();
  return /^\d{4}-\d{2}$/.test(v) ? v : '2024-07';
}

/** 品牌名 → env 后缀（大写、非字母数字转下划线）。'Anker Solix' → 'ANKER_SOLIX' */
export function brandEnvKey(brand: string): string {
  return (brand || '').trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

/** 取 token：品牌级优先，其次全局；均未配置返回 null（no-op）。 */
export function getStorefrontToken(brand: string): string | null {
  const key = brandEnvKey(brand);
  const scoped = key ? process.env[`SHOPIFY_STOREFRONT_TOKEN_${key}`] : undefined;
  const global = process.env.SHOPIFY_STOREFRONT_TOKEN;
  const tok = (scoped ?? global ?? '').trim();
  return tok === '' ? null : tok;
}

/** 是否启用官方通道 */
export function isStorefrontEnabled(brand: string): boolean {
  if (!isOwnBrand(brand)) return false; // 竞品硬闸门：即使配了 token 也不启用
  return getStorefrontToken(brand) !== null;
}

/** `gid://shopify/Product/12345` → `12345`；非 gid 原样返回 */
export function gidToId(gid: string | null | undefined): string {
  if (!gid) return '';
  const m = /\/([^/]+)$/.exec(String(gid));
  return m ? m[1] : String(gid);
}

/**
 * GraphQL 产品节点 → Shopify REST 形状（供 `buildProductFromShopifyJson` 复用）。
 * **纯函数**：不触网、不读 env，便于确定性验证。
 */
export function storefrontNodeToShopifyJson(node: Record<string, any>): Record<string, any> {
  const optionNames: string[] = Array.isArray(node?.options)
    ? node.options.map((o: any) => String(o?.name || '')).filter(Boolean)
    : [];
  const variantNodes: any[] = Array.isArray(node?.variants?.nodes) ? node.variants.nodes : [];
  const variants = variantNodes.map((v: any) => {
    const sel: any[] = Array.isArray(v?.selectedOptions) ? v.selectedOptions : [];
    return {
      id: gidToId(v?.id),
      title: v?.title ?? '',
      // REST 用字符串价格；GraphQL 为 MoneyV2 { amount, currencyCode }
      price: v?.price?.amount != null ? String(v.price.amount) : '',
      compare_at_price: v?.compareAtPrice?.amount != null ? String(v.compareAtPrice.amount) : null,
      sku: v?.sku ?? '',
      available: v?.availableForSale ?? null,
      option1: sel[0]?.value ?? null,
      option2: sel[1]?.value ?? null,
      option3: sel[2]?.value ?? null,
    };
  });
  const images: Array<{ src: string }> = Array.isArray(node?.images?.nodes)
    ? node.images.nodes.map((im: any) => ({ src: im?.url })).filter((im: any) => !!im.src)
    : [];
  return {
    id: gidToId(node?.id),
    title: node?.title ?? '',
    handle: node?.handle ?? '',
    body_html: node?.descriptionHtml ?? '',
    vendor: node?.vendor ?? '',
    product_type: node?.productType ?? '',
    tags: Array.isArray(node?.tags) ? node.tags.map(String) : [],
    published_at: node?.publishedAt ?? null,
    created_at: node?.createdAt ?? null,
    updated_at: node?.updatedAt ?? null,
    options: optionNames,
    images,
    variants,
  };
}

const PRODUCTS_QUERY = `
query CrawlProducts($cursor: String) {
  products(first: 250, after: $cursor) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id title handle descriptionHtml vendor productType tags
      publishedAt createdAt updatedAt
      options { name }
      images(first: 20) { nodes { url } }
      variants(first: 100) {
        nodes {
          id title sku availableForSale
          price { amount currencyCode }
          compareAtPrice { amount }
          selectedOptions { name value }
        }
      }
    }
  }
}`.trim();

/** 单次 GraphQL 请求（带超时；429/5xx 由调用方按有界策略重试） */
async function postGraphql(
  endpoint: string,
  token: string,
  cursor: string | null,
  timeoutMs: number,
): Promise<{ ok: boolean; status: number; json?: any }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Storefront-Access-Token': token,
        Accept: 'application/json',
      },
      body: JSON.stringify({ query: PRODUCTS_QUERY, variables: { cursor } }),
      signal: ctrl.signal,
    });
    if (!resp.ok) return { ok: false, status: resp.status };
    return { ok: true, status: resp.status, json: await resp.json() };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 经官方 Storefront API 拉取全量产品（REST 形状数组，交给 parser 归一化）。
 * @returns null = 未配置 token / 通道不可用（调用方应回退既有爬取链路）；数组 = 命中
 */
export async function fetchStorefrontProductsRaw(opts: {
  base: string;
  brand: string;
  abortCheck?: () => boolean;
  /** 页间礼貌间隔，缺省 300ms（官方 API 有独立配额，无需 robots 级退避） */
  gapMs?: number;
  maxPages?: number;
}): Promise<Record<string, any>[] | null> {
  if (!isOwnBrand(opts.brand)) {
    logger.warn('Crawler', `[${opts.brand}] Storefront API 对竞品站禁用（宪法 §6.8 红线），保持公开端点通道`);
    return null;
  }
  const token = getStorefrontToken(opts.brand);
  if (!token) return null; // no-op：未配置官方通道

  const root = opts.base.replace(/\/+$/, '');
  const endpoint = `${root}/api/${storefrontApiVersion()}/graphql.json`;
  const out: Record<string, any>[] = [];
  const maxPages = opts.maxPages ?? 40; // 250/页 × 40 = 上限 1 万，防失控翻页
  let cursor: string | null = null;

  for (let page = 0; page < maxPages; page++) {
    if (opts.abortCheck?.()) {
      logger.warn('Crawler', `[${opts.brand}] Storefront API 收到取消信号，停止翻页`);
      break;
    }
    let res: { ok: boolean; status: number; json?: any };
    try {
      res = await postGraphql(endpoint, token, cursor, 30000);
    } catch (e) {
      logger.warn('Crawler', `[${opts.brand}] Storefront API 请求异常: ${(e as Error).message}`);
      return out.length ? out : null;
    }
    if (!res.ok) {
      // 401/403 = token 无效；404 = 该站未开放 Storefront API。统一降级回退，不中断爬取。
      logger.warn('Crawler', `[${opts.brand}] Storefront API HTTP ${res.status}，回退既有爬取链路`);
      return out.length ? out : null;
    }
    const errs = res.json?.errors;
    if (Array.isArray(errs) && errs.length) {
      logger.warn('Crawler', `[${opts.brand}] Storefront API GraphQL 错误: ${errs[0]?.message || 'unknown'}`);
      return out.length ? out : null;
    }
    const conn = res.json?.data?.products;
    const nodes: any[] = Array.isArray(conn?.nodes) ? conn.nodes : [];
    for (const n of nodes) out.push(storefrontNodeToShopifyJson(n));
    logger.info('Crawler', `[${opts.brand}] Storefront API 第 ${page + 1} 页: ${nodes.length} 个`);
    if (!conn?.pageInfo?.hasNextPage) break;
    cursor = conn.pageInfo.endCursor || null;
    if (!cursor) break;
    await new Promise((r) => setTimeout(r, opts.gapMs ?? 300));
  }

  logger.info('Crawler', `[${opts.brand}] Storefront API 共获取 ${out.length} 个产品`);
  return out;
}
