/**
 * 站点自动发现器（多区域 / 全站点支持）v2.3
 *
 * v2.3 变更（R1+R2 诊断后全面修复）：
 *  - [D1] inferRegionFromUrl 路径区域检测优先级提升（修复 .com/fr 被 com→US 短路）
 *  - [D3] en-ca 路径解析支持
 *  - [D5] probeSite 增加软 404 检测（减少假阳性告警）
 *  - [D7] 移除 hasWww 对裸根域的抑制（ccTLD apex 域始终探测）
 *  - [D8] persistAndAlert 前校验 region ∈ ALLOWED_REGIONS
 *  - [D9] BRAND_REGION_CONFIG 基于 Jackery/BLUETTI/EcoFlow/Anker 官方地区选择器真实扩展
 *  - [D10] 默认配置 subs 含 kr/ph/es/it/nl 等
 *  - [D12] 内建 ALLOWED_REGIONS 与 app.ts/CrawlManager 同步
 *  - [D14] 候选生成增加 canonicalize 去重（www/apex 归一，消除重复条目）
 */

import { getDb } from '../database/db.js';
import logger from '../utils/logger.js';
import { getPolitenessPolicy } from './PolitenessPolicy.js';
import { ALLOWED_REGIONS } from '../regions.js';
import { buildInsert } from '../utils/sql.js';
import { probeCapabilities } from './siteProbe.js';
import { safeUrl } from '../utils/url.js';
import { inferLocale } from './locale.js';
import {
  friendlyHostMessage,
  getHostHealth,
  getHostVerification,
  getRequestBudgetSnapshot,
  runWithRequestBudget,
  type HostHealthInfo,
  type HostVerification,
} from './hostHealth.js';
import { runWithDiscoveryCache } from './discoveryFetchCache.js';
import { brandSlug } from '../services/brandKeys.js';
export { inferLocale };

export interface DiscoveredSite {
  brandId: number;
  region: string;
  siteUrl: string;
  locale: string;
  isPrimary: boolean;
  discoverySource: 'auto_scan' | 'manual';
}

export interface NewSiteAlert {
  brandId: number;
  siteUrl: string;
  regionGuess: string;
  wasInactive: boolean;
}

/** P1（ShopifyAtlas）：任意 URL 发现结果（含 Shopify-only 闸门判定） */
export interface UrlDiscoverResult {
  url: string;
  ok: boolean;
  /** 拒绝原因（URL 非法 / 非 Shopify / 探测失败） */
  reason?: string;
  platform?: string;
  productStrategy?: string;
  brandId?: number;
  brandName?: string;
  /** 是否为本次新建的品牌行 */
  brandCreated?: boolean;
  newAlerts?: NewSiteAlert[];
  /** P0：结构化状态——限流/挑战/非 Shopify 不能混为一谈 */
  status?: 'ok' | 'non_shopify' | 'rate_limited' | 'challenged' | 'budget_exceeded';
  retryAfterMs?: number | null;
  cooldownUntil?: string | null;
  /** 请求预算≤10 内完成的接入可能只拿到部分站点 */
  degraded?: boolean;
  budgetUsed?: number;
  budgetMax?: number;
  /** P2：数据验证状态——cooldown / fresh / stale + 实际出口层级 */
  verification?: HostVerification;
}

// 区域白名单 ALLOWED_REGIONS 已统一于 server/src/regions.ts（与 routes/_shared、CrawlManager 同源）。

const policy = getPolitenessPolicy();

/** 各品牌：已知根域 roots + 子域 subs + 路径区域 paths（基于官方地区选择器核实） */
const BRAND_REGION_CONFIG: Record<string, { roots: string[]; subs: string[]; paths: string[] }> = {
  'bluettipower.com': {
    roots: [
      'bluettipower.com',        // US 主站 + /fr /de /es /it /jp /kr /mx 等路径
      'bluettipower.ca',         // Canada EN + /fr 法语
      'bluettipower.co.uk',      // UK
      'bluettipower.eu',         // EU 多语言 (fr/de/es/it)
      'bluettipower.ph',         // Philippines
      'bluettipower.com.au',     // ★ Australia（此前缺失！）
    ],
    subs: ['www', 'us', 'eu', 'uk', 'de', 'fr', 'es', 'it', 'jp', 'au', 'ca', 'kr', 'ph',
           'nl', 'mx', 'nz', 'id', 'my', 'sg', 'hk', 'th', 'tw'],
    paths: ['fr', 'en-ca', 'de', 'es', 'it', 'jp', 'eu', 'uk', 'kr', 'ph',
            'mx', 'au', 'nz', 'id', 'my', 'sg', 'hk', 'th', 'tw', 'vn'],
  },
  'jackery.com': {
    roots: ['jackery.com'],
    subs: ['www', 'us', 'eu', 'uk', 'de', 'fr', 'es', 'it', 'jp', 'au', 'ca',
           'nl', 'nz', 'id', 'my', 'sg', 'hk', 'mo', 'ph', 'mm', 'ar', 'cl'],
    paths: ['fr', 'de', 'es'],
  },
  'ecoflow.com': {
    roots: ['ecoflow.com', 'ecoflow.eu'],
    subs: ['us', 'eu', 'uk', 'de', 'fr', 'es', 'it', 'nl', 'pl', 'se', 'dk',
           'jp', 'au', 'ca', 'kr', 'nz', 'ph', 'my', 'sg', 'hk', 'tw', 'th',
           'vn', 'id', 'in', 'mx', 'ar', 'br', 'cl', 'co', 'pe', 'za'],
    paths: ['fr', 'de', 'es', 'it', 'mx', 'ar', 'br', 'cl'],
  },
  'ankersolix.com': {
    roots: ['ankersolix.com'],
    subs: ['www', 'us', 'eu', 'uk', 'de', 'fr', 'es', 'it', 'jp', 'au', 'ca',
           'nl', 'nz', 'sg', 'hk', 'th', 'tw', 'ph', 'id', 'my', 'in'],
    paths: ['ca', 'au', 'uk', 'de', 'fr', 'es', 'it', 'nl', 'kr',
            'mx', 'ar', 'br', 'cl', 'sg', 'hk', 'th', 'tw', 'ph', 'id', 'my'],
  },
};

// ============================================================
// 区域推断（D1 核心修复：路径优先于 com→US 兜底）
// ============================================================

/** 两段 ccTLD 映射 */
const CC2_MAP: Record<string, string> = {
  'co.uk': 'UK', 'com.au': 'AU', 'co.jp': 'JP', 'co.nz': 'NZ',
  'com.ar': 'AR', 'com.mx': 'MX', 'com.br': 'BR', 'com.sg': 'SG',
};

/** 子域→区域映射（完整覆盖 ALLOWED_REGIONS + 非洲/亚洲国家码） */
const SUB_MAP: Record<string, string> = {
  us: 'US', eu: 'EU', uk: 'UK', gb: 'UK', de: 'DE', fr: 'FR', es: 'ES',
  it: 'IT', jp: 'JP', ja: 'JP', au: 'AU', ca: 'CA', kr: 'KR', ph: 'PH',
  nl: 'NL', mx: 'MX', nz: 'NZ', id: 'ID', my: 'MY', sg: 'SG', hk: 'HK',
  th: 'TH', tw: 'TW', vn: 'VN', ar: 'AR', cl: 'CL', br: 'BR', za: 'ZA',
  pl: 'PL', se: 'SE', no: 'NO', dk: 'DK', ie: 'IE', at: 'AT', ch: 'CH',
  pt: 'PT', gr: 'GR', cz: 'CZ', hu: 'HU', ro: 'RO', fi: 'FI', be: 'BE',
  lu: 'LU', ua: 'UA', tr: 'TR', in: 'IN', mo: 'MO', mm: 'MM',
  // R11 补充：中东 valid 区域子域（此前缺失 → sa./ae. 误落 US 兜底）
  sa: 'SA', ae: 'AE',
  // R10 补充：非洲/亚洲国家码（不在 ALLOWED_REGIONS 中 → 归为 OTHER，但不误标为 US）
  nga: 'OTHER', ke: 'OTHER', tz: 'OTHER', ug: 'OTHER', zw: 'OTHER', zm: 'OTHER',
  gh: 'OTHER', eg: 'OTHER', ma: 'OTHER', ng: 'OTHER', et: 'OTHER', sn: 'OTHER',
  cm: 'OTHER', ci: 'OTHER', bd: 'OTHER', pk: 'OTHER', lk: 'OTHER', np: 'OTHER',
  co: 'OTHER', pe: 'OTHER', ve: 'OTHER', ec: 'OTHER', py: 'OTHER', uy: 'OTHER',
  jo: 'OTHER', qa: 'OTHER', kw: 'OTHER', om: 'OTHER', bh: 'OTHER', il: 'OTHER',
  ir: 'OTHER', tn: 'OTHER', dz: 'OTHER',
};

/** 单段国家码 TLD 映射（仅真正的国家码，不含 com/net/org！） */
const CCTLD_MAP: Record<string, string> = {
  eu: 'EU', de: 'DE', fr: 'FR', es: 'ES', it: 'IT', jp: 'JP', uk: 'UK',
  au: 'AU', ca: 'CA', kr: 'KR', ph: 'PH', nl: 'NL', mx: 'MX', nz: 'NZ',
  id: 'ID', my: 'MY', sg: 'SG', hk: 'HK', th: 'TH', tw: 'TW', vn: 'VN',
  ar: 'AR', cl: 'CL', br: 'BR', za: 'ZA', pl: 'PL', se: 'SE', no: 'NO',
  dk: 'DK', ie: 'IE', at: 'AT', ch: 'CH', pt: 'PT', gr: 'GR', cz: 'CZ',
  hu: 'HU', ro: 'RO', fi: 'FI', be: 'BE', lu: 'LU', ua: 'UA', tr: 'TR',
  in: 'IN',
};

/**
 * 区域推断 — v2.4 细化（双轴：host 定 region，路径定 locale/市场）
 *
 * 核心歧义：路径段可能是「语言」（/fr /de）或「国家市场」（.com/ca、.com/uk）。
 * 正确规则：
 *   - host 已是某国（ccTLD 如 .ca/.fr，或国家子域 us./de.）→ region 由 host 定，
 *     路径语言（/fr）只设 locale，绝不覆盖 region（修复 bluettipower.ca/fr→FR）。
 *   - host 是全球域（.com/.net/.io）→ 无 host 区域，region 由路径的市场码定
 *     （.com/ca→CA、.com/de→DE、.com/fr→FR…）。
 *
 * 例：
 *   bluettipower.ca/fr   → host .ca→CA（/fr 只设 locale=fr-CA）
 *   ankersolix.com/de    → host 全球 → 路径 de→DE（locale=de-DE）
 *   ankersolix.com/ca    → host 全球 → 路径 ca→CA（locale=en-CA）
 *   us.ecoflow.com/es    → 子域 us→US（路径 es 只设 locale=es-US）
 *   bluettipower.fr       → tld fr→FR
 *   bluettipower.com       → 全球域无路径 → US（兜底）
 */

/** host 区域：ccTLD / 国家子域 / 单段国家码 TLD；全球域（.com 等）返回 null */
function hostRegionFromUrl(url: string): string | null {
  const u = safeUrl(url);
  if (!u) return null;
  const host = u.host.toLowerCase();

  // 两段 ccTLD（co.uk→UK, com.au→AU ...）
  const last2 = host.split('.').slice(-2).join('.');
  if (CC2_MAP[last2]) return CC2_MAP[last2];

  // 子域国家码（us.→US, de.→DE, fr.→FR, ca.→CA ...）
  const sub = host.split('.')[0];
  if (SUB_MAP[sub]) {
    const region = SUB_MAP[sub];
    if (region !== 'OTHER') return region;
  }

  // 单段国家码 TLD（.ca→CA, .fr→FR, .de→DE ...）
  const tld = host.split('.').pop()!;
  if (CCTLD_MAP[tld]) return CCTLD_MAP[tld];

  return null; // 全球域
}

/** 全球域下，路径段（国家码 / 市场语言码）映射为区域 */
const PATH_REGION_MAP: Record<string, string> = {
  us: 'US', ca: 'CA', uk: 'UK', au: 'AU', eu: 'EU', de: 'DE', fr: 'FR', es: 'ES',
  it: 'IT', nl: 'NL', pt: 'PT', jp: 'JP', kr: 'KR', mx: 'MX', br: 'BR', ar: 'AR',
  cl: 'CL', nz: 'NZ', sg: 'SG', my: 'MY', ph: 'PH', id: 'ID', th: 'TH', vn: 'VN',
  za: 'ZA', ae: 'AE', sa: 'SA', in: 'IN', pl: 'PL', se: 'SE', no: 'NO', dk: 'DK',
  ie: 'IE', at: 'AT', ch: 'CH', gr: 'GR', cz: 'CZ', hu: 'HU', ro: 'RO', fi: 'FI',
  be: 'BE', lu: 'LU', mo: 'MO', mm: 'MM', hk: 'HK', tw: 'TW',
};
/** 复合市场码（语言-国家 / 国家-语言）→ region（须先于单码判定，否则 ca-fr 会漏判） */
const PATH_COMPOSITE_REGION: Record<string, string> = {
  'ca-fr': 'CA', 'fr-ca': 'CA', 'en-ca': 'CA',
  'en-au': 'AU', 'en-gb': 'UK', 'en-us': 'US',
};
function pathRegionFromUrl(url: string): string | null {
  const u = safeUrl(url);
  if (!u) return null;
  // 1) 复合市场码优先（ankersolix.com/ca-fr → CA，避免被后续 /ca 边界判定漏掉）
  const cm = u.pathname.toLowerCase().match(/(^|\/)(ca-fr|fr-ca|en-ca|en-au|en-gb|en-us)(\/|$)/);
  if (cm && PATH_COMPOSITE_REGION[cm[2]]) return PATH_COMPOSITE_REGION[cm[2]];
  // 2) 单段国家码
  const m = u.pathname.match(
    /(\/)(us|ca|uk|au|eu|de|fr|es|it|nl|pt|jp|kr|mx|br|ar|cl|nz|sg|my|ph|id|th|vn|za|ae|sa|in|pl|se|no|dk|ie|at|ch|gr|cz|hu|ro|fi|be|lu|mo|mm|hk|tw)(\/|$)/i
  );
  if (m) {
    const r = PATH_REGION_MAP[m[2].toLowerCase()];
    if (r) return r;
  }
  return null;
}

/**
 * 严格版：只在 URL 含明确市场信号（国家子域 / ccTLD / 路径市场码 / OTHER 子域）时返回区域；
 * 裸全球域返回 null。供产品落库判定「这条产品是否属于爬取种子站之外的市场」——
 * 不能用宽松版的 'US' 兜底，否则会把 OTHER / 未知市场的产品错误改写为 US。
 */
export function inferRegionFromUrlStrict(url: string): string | null {
  // 1) host 已是某国 → 直接采用（路径语言只作 locale）
  const hostRegion = hostRegionFromUrl(url);
  if (hostRegion) return hostRegion;

  // 2) 全球域 → region 由路径市场码定
  const pathRegion = pathRegionFromUrl(url);
  if (pathRegion) return pathRegion;

  // 3) 显式 OTHER 子域（nga./ke./eg. 等非枚举市场）→ 归 OTHER，不误标为 US
  const u = safeUrl(url);
  if (u) {
    const sub = u.host.toLowerCase().split('.')[0];
    if (SUB_MAP[sub] === 'OTHER') return 'OTHER';
  }

  return null; // 裸全球域：无明确信号，由调用方决定兜底
}

export function inferRegionFromUrl(url: string): string {
  return inferRegionFromUrlStrict(url) || 'US';
}


// ============================================================
// 官方链接提取
// ============================================================

function extractOfficialRegionLinks(html: string, primaryHost: string): string[] {
  const set = new Set<string>();
  const norm = (s: string) => s.split('#')[0].replace(/\/+$/, '');

  // hreflang alternates（两种属性顺序）
  let m: RegExpExecArray | null;
  const linkRe = /<link[^>]*?hreflang\s*=\s*["']([^"']+)["'][^>]*?href\s*=\s*["'](https?:\/\/[^"']+)["'][^>]*?>/gi;
  while ((m = linkRe.exec(html))) set.add(norm(m[2]));
  const linkRe2 = /<link[^>]*?href\s*=\s*["'](https?:\/\/[^"']+)["'][^>]*?hreflang\s*=\s*["']([^"']+)["'][^>]*?>/gi;
  while ((m = linkRe2.exec(html))) set.add(norm(m[1]));

  // footer/切换器链接
  const subKeys = Object.keys(SUB_MAP).join('|');
  const subDomRe = new RegExp(`(^|\\.)(${subKeys})\\.`, 'i');
  const subPathRe = new RegExp(`\\/(${subKeys})(?:\\/|$)`, 'i');
  const hrefRe = /href=["'](https?:\/\/[^"']+)["']/gi;

  while ((m = hrefRe.exec(html))) {
    const url = norm(m[1]);
    const u = safeUrl(url);
    if (!u) continue;
    const h = u.host.toLowerCase();
    if (h === primaryHost || h === `www.${primaryHost}`) continue;
    // 必须有「市场信号」才算区域站：host 的 ccTLD/国家子域，或路径市场码。
    // 仅凭品牌 token 会把 launcher. / affiliate. / help-center. 等服务子域误判为区域站（实测）。
    const hasHostRegion = !!hostRegionFromUrl(url);
    if (hasHostRegion || subDomRe.test(h) || subPathRe.test(u.pathname)) set.add(url);
  }
  return [...set];
}

/**
 * 官方首页取证范围。旧值 200_000 会截掉页脚区域链接：
 * keychron.com 的 .co.jp 在 281KB、.co.nz 在 287KB、sg. 在 2.32MB（实测）。
 * resp.text() 本来就已把全文读进内存，截断并不省网络/内存，只省后续正则扫描，
 * 却直接导致新站漏站。上限放到 5MB 防病态页面，正常 Shopify 首页完整覆盖。
 */
const MAX_HOME_HTML_CHARS = 5_000_000;

async function fetchHomeHtml(url: string): Promise<string | null> {
  if (!(await policy.isAllowed(url))) return null;
  const resp = await policy.fetchWithRetry(url, { method: 'GET', timeoutMs: 15000 }, 1, 15000);
  if (!resp || !resp.ok) return null;
  try { const t = await resp.text(); return t.slice(0, MAX_HOME_HTML_CHARS); } catch { return null; }
}

/**
 * 探测单站点可达性（D5 修复：增加软 404 检测）
 *
 * D5 修复前：HTTP <400 即判可达 → 大量软 404 假阳性。
 * D5 修复后：额外检查 body 是否为品牌 404 页面特征。
 */
async function probeSite(url: string): Promise<boolean> {
  if (!(await policy.isAllowed(url))) return false;
  try {
    const resp = await policy.fetchWithRetry(url, { method: 'GET', timeoutMs: 8000 }, 1, 8000);
    if (!resp || resp.status >= 400 || resp.status < 200) return false;

    // D5: 对 200 响应做轻量软 404 检测
    // 仅读取前 2KB（不读全 body），检查是否含典型 404 特征词
    const ct = resp.headers.get('content-type') || '';
    if (ct.includes('text/html')) {
      try {
        const text = await resp.text();
        const body = text.slice(0, 2048).toLowerCase();
        const soft404Patterns = [
          'page not found', "the page you're looking", '404 error',
          'sorry, the page', 'page could not be found', 'this page isn\'t available',
          'oops!', 'looks like nothing was found here',
        ];
        // 如果 body 极短（<300字节）且命中任一 404 特征词，判定为软 404
        if (text.length < 300 && soft404Patterns.some(p => body.includes(p))) {
          return false;
        }
      } catch {
        // body 读取失败时不影响判定（已确认 HTTP 200）
      }
    }
    return true;
  } catch {
    return false;
  }
}

// ============================================================
// D14：URL 规范化去重 —— apex/www 归一为同一站点
// ============================================================

/**
 * 将 URL 规范化为去重键：
 * - 剥离 www. 前缀（example.com 和 www.example.com → 同一键）
 * - 尾部斜杠统一去掉
 * - 大小写统一为小写
 *
 * 结果用于 candidates Map 的 key，确保同一物理站点只生成一个候选。
 */
function canonicalize(raw: string): string {
  const u = safeUrl(raw);
  if (!u) return raw.replace(/\/+$/, '').toLowerCase();
  const host = u.host.replace(/^www\./, '').toLowerCase();
  const path = u.pathname.replace(/\/+$/, '');
  return `${u.protocol}//${host}${path}`;
}

/**
 * P1：提取可注册根域（registrable domain）。
 * 两段 ccTLD（co.uk / com.au 等，复用 CC2_MAP 键集）取末 3 段，否则取末 2 段。
 * 用于「输入 URL ↔ 既有品牌」归属匹配：us.jackery.com 与 jackery.com 同根域 → 同品牌。
 */
function rootDomainOf(host: string): string {
  const parts = host.toLowerCase().replace(/^www\./, '').split('.');
  if (parts.length <= 2) return parts.join('.');
  const last2 = parts.slice(-2).join('.');
  if (CC2_MAP[last2] !== undefined) return parts.slice(-3).join('.');
  return last2;
}

/**
 * 区域候选生成（纯函数，便于回归测试）。
 *
 * 第一性：只有两类候选有证据——① 用户明确给出的 URL；② 官方页面自声明的区域链接。
 * 硬编码的通用子域/路径清单只对 BRAND_REGION_CONFIG 里的已知品牌成立；
 * 对任意新品牌套用会凭空造出十几个不存在的主机，逐个 DNS 失败 + 退避。
 * keychron 实证：19 个猜测子域耗时 35.6s，而官方首页只声明 4 个区域站。
 */
export interface DiscoveryCandidate {
  url: string;
  region: string;
  isPrimary: boolean;
}

export function buildDiscoveryCandidates(
  primaryUrl: string,
  homeHtml: string | null,
): Map<string, DiscoveryCandidate> {
  const base = safeUrl(primaryUrl);
  if (!base) return new Map();
  const primaryNorm = base.href.split('#')[0].replace(/\/+$/, '');
  const primaryHost = base.host.toLowerCase();
  // 用可注册根域匹配已知品牌：us.jackery.com 也应命中 jackery.com 配置，而非默认猜测清单。
  const rootDomain = rootDomainOf(primaryHost);
  const candidates = new Map<string, DiscoveryCandidate>();

  candidates.set(canonicalize(primaryNorm), {
    url: primaryNorm,
    region: inferRegionFromUrl(primaryNorm),
    isPrimary: true,
  });

  const cfg = BRAND_REGION_CONFIG[rootDomain];
  if (cfg) {
    const norm = (s: string) => s.replace(/\/+$/, '');
    for (const r of cfg.roots) {
      // 裸根域（apex）：www/apex 由 canonicalize 去重
      const bare = norm(`https://${r}`);
      const bareCanon = canonicalize(bare);
      if (!candidates.has(bareCanon)) {
        candidates.set(bareCanon, {
          url: bare, region: inferRegionFromUrl(bare), isPrimary: bare === primaryNorm,
        });
      }
      for (const s of cfg.subs) {
        const u = norm(`https://${s}.${r}`);
        const uCanon = canonicalize(u);
        if (!candidates.has(uCanon)) {
          candidates.set(uCanon, { url: u, region: inferRegionFromUrl(u), isPrimary: false });
        }
      }
      for (const p of cfg.paths) {
        const u = norm(`https://${r}/${p}`);
        const uCanon = canonicalize(u);
        if (!candidates.has(uCanon)) {
          candidates.set(uCanon, { url: u, region: inferRegionFromUrl(u), isPrimary: false });
        }
      }
    }
  }

  // 官方页面自声明的区域链接：已知/未知品牌都算证据，保留。
  if (homeHtml) {
    let links: string[] = [];
    try {
      links = extractOfficialRegionLinks(homeHtml, primaryHost);
    } catch {
      // 解析失败不阻断主站接入
    }
    for (const link of links) {
      const linkCanon = canonicalize(link);
      if (!candidates.has(linkCanon)) {
        candidates.set(linkCanon, { url: link, region: inferRegionFromUrl(link), isPrimary: false });
      }
    }
  }

  return candidates;
}

export class SiteDiscoverer {
  /**
   * 发现单个品牌的所有（官方）区域站点，落库并产出新站预警。
   */
  async discoverForBrand(brandId: number, primaryUrl: string): Promise<NewSiteAlert[]> {
    // P1：整个发现过程落在 discovery cache 作用域内——首页 / sitemap / products.json?limit=1
    // 这类证据可条件缓存；价格爬取主链路不调用本方法，绝不读这里的正文。
    return runWithDiscoveryCache(async () => {
      const base = safeUrl(primaryUrl);
      if (!base) { logger.warn('SiteDiscovery', `品牌 ${brandId} 主站 URL 非法: ${primaryUrl}`); return []; }
      const primaryNorm = base.href.split('#')[0].replace(/\/+$/, '');

      // 先取官方首页：候选生成需要"官方自声明区域"这份证据。
      // 未知品牌不再生成硬编码通用子域/路径（那只是已知品牌的经验，不是新站的事实）。
      let homeHtml: string | null = null;
      try {
        homeHtml = await fetchHomeHtml(primaryNorm);
      } catch (e) {
        logger.warn('SiteDiscovery', `获取官方首页失败 ${primaryNorm}: ${(e as Error).message}`);
      }
      const candidates = buildDiscoveryCandidates(primaryNorm, homeHtml);

      // 探测可达性（已知品牌仍按 BRAND_REGION_CONFIG 全量扫描；未知品牌只探主站 + 官方链接）
      const liveSites: DiscoveredSite[] = [];
      for (const [, meta] of candidates) {
        const ok = await probeSite(meta.url);
        if (ok) {
          liveSites.push({
            brandId,
            region: meta.region,
            siteUrl: meta.url,
            locale: inferLocale(meta.url, meta.region),
            isPrimary: meta.isPrimary,
            discoverySource: 'auto_scan',
          });
        }
      }

      const alerts = this.persistAndAlert(brandId, liveSites);
      logger.info('SiteDiscovery', `[brand ${brandId}] 候选 ${candidates.size} / 可达 ${liveSites.length} / 新告警 ${alerts.length}`);
      return alerts;
    });
  }

  /**
   * 将可达站点写入 brand_sites（UPSERT），并与历史记录比对产生告警。
   * D8 修复：落库前校验 region ∈ ALLOWED_REGIONS；不在白名单的归为 'OTHER'。
   */
  private persistAndAlert(brandId: number, sites: DiscoveredSite[]): NewSiteAlert[] {
    const db = getDb();
    const alerts: NewSiteAlert[] = [];

    for (const s of sites) {
      // D8 修复：region 白名单校验与归一化
      let region = s.region;
      if (!ALLOWED_REGIONS.includes(region)) {
        logger.warn('SiteDiscovery', `region "${region}" 不在白名单中 (${s.siteUrl})，归为 OTHER`);
        region = 'OTHER';
      }

      const existing = db.prepare('SELECT id, is_active FROM brand_sites WHERE site_url = ?').get(s.siteUrl) as
        | { id: number; is_active: number } | undefined;

      if (!existing) {
        const now = new Date().toISOString();
        db.prepare(buildInsert('brand_sites', [
          'brand_id','region','site_url','locale','is_primary','is_active',
          'discovery_source','discovered_at','created_at','updated_at',
        ])).run(s.brandId, region, s.siteUrl, s.locale, s.isPrimary ? 1 : 0, 1,
          'auto_scan', now, now, now);
        this.insertAlert(s.brandId, s.siteUrl, region, false);
        alerts.push({ brandId: s.brandId, siteUrl: s.siteUrl, regionGuess: region, wasInactive: false });
      } else if (existing.is_active === 0) {
        db.prepare("UPDATE brand_sites SET is_active = 1, updated_at = datetime('now') WHERE id = ?").run(existing.id);
        this.insertAlert(s.brandId, s.siteUrl, region, true);
        alerts.push({ brandId: s.brandId, siteUrl: s.siteUrl, regionGuess: region, wasInactive: true });
      } else {
        db.prepare("UPDATE brand_sites SET updated_at = datetime('now'), discovery_source = 'auto_scan' WHERE site_url = ?").run(s.siteUrl);
      }
    }
    // P2: 每次发现落库后重建该品牌的站点树（market_group + parent_site_id），保证树与最新数据一致
    this.rebuildSiteTree(brandId);
    return alerts;
  }

  /**
   * P2: 重建某品牌的持久化站点树。
   * market_group = '<brand_id>:<region>'；同市场内规范站为父（parent 为 NULL），其余子站指向父。
   * 规范站优先级与迁移 012 / 前端 SiteSelectionPanel 一致：is_primary DESC → en locale 优先 → id ASC。
   * 幂等：可重复执行，结果一致。
   */
  /** 公开给路由层：站点 region/locale 变更后重算 market_group + 父子关系 */
  rebuildSiteTree(brandId: number): void {
    const db = getDb();
    db.prepare("UPDATE brand_sites SET market_group = brand_id || ':' || region WHERE brand_id = ?").run(brandId);
    db.prepare(`
      UPDATE brand_sites SET parent_site_id = (
        SELECT p.id FROM brand_sites p
        WHERE p.brand_id = brand_sites.brand_id AND p.region = brand_sites.region
        ORDER BY p.is_primary DESC,
                 (CASE WHEN p.locale LIKE 'en%' THEN 1 ELSE 0 END) DESC,
                 p.id ASC
        LIMIT 1
      ) WHERE brand_id = ?
    `).run(brandId);
    db.prepare('UPDATE brand_sites SET parent_site_id = NULL WHERE brand_id = ? AND parent_site_id = id').run(brandId);
  }

  private insertAlert(brandId: number, siteUrl: string, regionGuess: string, wasInactive: boolean): void {
    const db = getDb();
    const dup = db.prepare("SELECT id FROM site_discovery_alerts WHERE site_url = ? AND status = 'pending'").get(siteUrl);
    if (dup) return;
    db.prepare(buildInsert('site_discovery_alerts', [
      'brand_id','site_url','region_guess','status','notes','created_at',
    ])).run(brandId, siteUrl, regionGuess, 'pending',
      wasInactive ? '曾失活现已复活' : '扫描发现新区域站点', new Date().toISOString());
  }

  /**
   * P1（ShopifyAtlas）：任意 URL 驱动的站点发现入口。
   *  1) Shopify-only 闸门（D4 fail-fast）：probeCapabilities 判平台/接口能力，
   *     仅 platform==='shopify' 或 productStrategy∈{ShopifyJSON,ShopifyJS} 放行；
   *  2) 品牌归属（D1 品牌=DB 行非枚举）：按可注册根域匹配既有 brands.website 与
   *     brand_sites.site_url；无匹配则新建 brands 行（is_competitor=1）；
   *  3) 复用 discoverForBrand 完成主站+分站（Shopify Markets）探测与落库。
   */
  async discoverForUrl(rawUrl: string): Promise<UrlDiscoverResult> {
    const trimmed = (rawUrl || '').trim();
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const base = safeUrl(withProto);
    if (!base) return { url: rawUrl, ok: false, reason: 'URL 非法' };
    const normUrl = base.href.split('#')[0].replace(/\/+$/, '');
    const host = base.host.toLowerCase();

    const cooldownResult = (health: HostHealthInfo): UrlDiscoverResult => ({
      url: normUrl,
      ok: false,
      status: health.reason,
      reason: friendlyHostMessage(host) || `站点 ${host} 暂不可用，请稍后重试`,
      retryAfterMs: health.retryAfterMs,
      cooldownUntil: new Date(health.until).toISOString(),
    });

    // P0：单次接入总请求预算 10 次（含 robots.txt），超预算立即停，不把站点逼进挑战态。
    const run = await runWithRequestBudget(10, () => runWithDiscoveryCache(async (): Promise<UrlDiscoverResult> => {
      const active = getHostHealth(host);
      if (active) return cooldownResult(active);

      // 1) Shopify-only 闸门（fail-fast：非 Shopify 不落任何库表）
      let caps;
      try {
        caps = await probeCapabilities(normUrl, { quick: true });
      } catch (e) {
        return { url: normUrl, ok: false, reason: `站点探测失败：${(e as Error).message}` };
      }

      const afterProbe = getHostHealth(host);
      if (afterProbe) return cooldownResult(afterProbe);
      if (getRequestBudgetSnapshot().exhausted) {
        return {
          url: normUrl, ok: false, status: 'budget_exceeded',
          reason: '本次接入请求预算（10 次）已用尽，已停止继续请求以避免触发站点限流。',
        };
      }

      const isShopify = caps.platform === 'shopify'
        || caps.productStrategy === 'ShopifyJSON'
        || caps.productStrategy === 'ShopifyJS';
      if (!isShopify) {
        logger.info('SiteDiscovery', `拒绝非 Shopify 站点 ${normUrl}（platform=${caps.platform}, product=${caps.productStrategy}）`);
        return {
          url: normUrl, ok: false, status: 'non_shopify',
          reason: `非 Shopify 建站（platform=${caps.platform}），本产品仅支持 Shopify 站点`,
          platform: caps.platform, productStrategy: caps.productStrategy,
        };
      }

      // 2) 品牌 upsert（根域归属）
      const brand = this.upsertBrandForUrl(base);

      // 3) 主站+分站发现；若中途被限流/预算耗尽，保留已落库结果并标记 degraded。
      const alerts = await this.discoverForBrand(brand.id, normUrl);
      const finalHealth = getHostHealth(host);
      const finalBudget = getRequestBudgetSnapshot();
      logger.info('SiteDiscovery', `URL 接入成功 ${normUrl} → 品牌 ${brand.name}(#${brand.id}${brand.created ? ',新建' : ''})，新站点告警 ${alerts.length}`);
      return {
        url: normUrl, ok: true, status: 'ok',
        platform: caps.platform, productStrategy: caps.productStrategy,
        brandId: brand.id, brandName: brand.name, brandCreated: brand.created,
        newAlerts: alerts,
        degraded: finalHealth !== null || finalBudget.exhausted,
        cooldownUntil: finalHealth ? new Date(finalHealth.until).toISOString() : null,
      };
    }));

    const result = run.value;
    result.budgetUsed = run.snapshot.used;
    result.budgetMax = run.snapshot.max;
    result.verification = getHostVerification(host);
    return result;
  }

  /**
   * P1：按可注册根域将 URL 归属到既有品牌，否则新建品牌行。
   * 匹配顺序：brands.website 根域 → brand_sites.site_url 根域 → 新建。
   * 新建品牌名取根域首段（首字母大写）；撞名（UNIQUE）时以根域全名兜底。
   */
  private upsertBrandForUrl(url: URL): { id: number; name: string; created: boolean } {
    const db = getDb();
    const root = rootDomainOf(url.host);

    // (a) 既有品牌主站根域匹配
    const brands = db.prepare('SELECT id, name, website FROM brands').all() as
      Array<{ id: number; name: string; website: string }>;
    for (const b of brands) {
      const bu = safeUrl(b.website);
      if (bu && rootDomainOf(bu.host) === root) return { id: b.id, name: b.name, created: false };
    }
    // (b) 既有已发现站点根域匹配（输入分站 URL 时归属其品牌）
    const sites = db.prepare('SELECT brand_id, site_url FROM brand_sites').all() as
      Array<{ brand_id: number; site_url: string }>;
    for (const s of sites) {
      const su = safeUrl(s.site_url);
      if (su && rootDomainOf(su.host) === root) {
        const b = brands.find(x => x.id === s.brand_id);
        if (b) return { id: b.id, name: b.name, created: false };
      }
    }
    // (c) 新建品牌（is_competitor=1；本品唯一性由 is_competitor=0 语义保证，见 P0）
    const baseName = root.split('.')[0].replace(/^\w/, (c) => c.toUpperCase());
    const name = brands.some(b => b.name.toLowerCase() === baseName.toLowerCase()) ? root : baseName;
    const now = new Date().toISOString();
    // brand_key 必写：迁移 023 后新增品牌若漏写，identity() 过滤掉 → dispName 大小写漂移 → scope mismatch。
    // 曾因此处漏列导致 Keychron brand_key=NULL，实测复现。slug 公式与 brandKeys.brandSlug 单源共用。
    const info = db.prepare(buildInsert('brands', [
      'name', 'brand_key', 'website', 'is_competitor', 'sort_order', 'created_at', 'updated_at',
    ])).run(name, brandSlug(name), `https://${url.host}`, 1,
      (db.prepare('SELECT COALESCE(MAX(sort_order),0)+1 AS n FROM brands').get() as { n: number }).n,
      now, now);
    logger.info('SiteDiscovery', `新建品牌 ${name}(#${info.lastInsertRowid}) ← ${url.host}`);
    return { id: Number(info.lastInsertRowid), name, created: true };
  }

  /** 发现全部品牌区域站点 */
  async discoverAll(): Promise<{ brandId: number; alerts: NewSiteAlert[] }[]> {
    const db = getDb();
    const brands = db.prepare('SELECT id, name, website FROM brands').all() as
      Array<{ id: number; name: string; website: string }>;
    const out: { brandId: number; alerts: NewSiteAlert[] }[] = [];
    for (const b of brands) {
      try {
        const alerts = await this.discoverForBrand(b.id, b.website);
        out.push({ brandId: b.id, alerts });
      } catch (e) {
        logger.error('SiteDiscovery', `[brand ${b.id}] 发现失败:`, e);
      }
    }
    return out;
  }
}

export default SiteDiscoverer;
