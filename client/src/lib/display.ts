/* ==================== 跨组件展示层单源（S3·#340 归并双 helpers.ts） ==================== */
/*
 * 单一真相源：此前 `CATEGORY_MAP` 在 3 处手抄、`QUALITY_LABELS` 在 2 处手抄，且
 * `inferSiteDisplayName` / 容量段推断 / 型号规格解析等纯函数分散在
 * `components/crawl/helpers.ts` 与 `components/products/helpers.ts` 两处 —— 属跨组件重复，
 * 长期漂移难维护（违背本项目「单源维护」宪法）。
 *
 * S3 将跨组件共享的纯函数 / 常量收敛于此：
 *   - `components/crawl/helpers.ts` 与 `components/products/helpers.ts` 改为薄 re-export 垫片
 *     （保留既有 import 路径，零行为变化）；
 *   - `SourceReviewModal.tsx` / `PriceAnalysis.tsx` 改为直接从此处 import（消除手抄副本）。
 *
 * 边界（遵循 S1 宪法）：仅放 presentation-neutral 的纯函数 / 常量。区域码 / 规格 / 型号
 * 一律来自 `@cia/shared`，与后端同源，不在此手抄。
 */

import type { Product } from '../services/types';
// S1·跨栈单源：区域码 / 规格 / 型号均来自 @cia/shared，与后端同源。
import {
  REGION_META,
  SPEC_TYPE_BY_REGION as SPEC_TYPE_MAP,
  KNOWN_MODEL_SPECS,
} from '@cia/shared';
// P3-3 / R-总-5：品牌配置（含品牌色）单源收敛自 utils/brandColors，杜绝手抄漂移。
import { BRAND_CONFIG, BRAND_PRIMARY_ID } from '../utils/brandColors';

/* ==================== 品类 / 质量 / 区域 / 品牌 常量 ==================== */

export const CATEGORY_MAP: Record<string, string> = {
  energy_storage: '储能', solar_panel: '太阳能板', battery_pack: '电池包',
  accessory: '配件', other: '其他生态产品',
};

export const QUALITY_LABELS: Record<string, { label: string; color: string; bg: string }> = {
  missing_price: { label: '缺价', color: '#b45309', bg: '#fef3c7' },
  missing_image: { label: '缺图', color: '#9d174d', bg: '#fce7f3' },
  missing_capacity: { label: '缺容量', color: '#6d28d9', bg: '#f3e8ff' },
  missing_specs: { label: '缺规格', color: '#075985', bg: '#e0f2fe' },
};

/** 前端区域展示格式：`码 中文`，如 `US 美国`。由共享 REGION_META 单源派生。 */
export const REGION_LABELS: Record<string, string> = Object.fromEntries(
  REGION_META.map((r) => [r.code, `${r.code} ${r.zh}`])
);

// 由单源 BRAND_CONFIG 派生，保持既有 { value, label, color, brandId } 形态
// （本品 label 加「(本品)」后缀，与原手写一致）。杜绝品牌色手抄漂移。
export const BRAND_OPTIONS = Object.entries(BRAND_CONFIG).map(([key, m]) => ({
  value: key,
  label: m.brandId === BRAND_PRIMARY_ID ? `${m.name} (本品)` : m.name,
  color: m.color,
  brandId: m.brandId,
}));

/* ==================== 语言环境显示名 ==================== */

export const LOCALE_LABELS: Record<string, string> = {
  // 英语系
  'en-US': 'EN', en: 'EN',
  'en-GB': 'EN-GB', 'en-CA': 'EN-CA', 'en-PH': 'EN-PH',
  'en-AU': 'EN', 'en-IE': 'EN', 'en-MY': 'EN', 'en-NZ': 'EN',
  'en-SG': 'EN', 'en-ZA': 'EN', 'en-MM': 'EN', 'en-MO': 'EN', 'en-SA': 'EN',
  // 德语
  'de-DE': 'DE', de: 'DE',
  // 法语
  'fr-FR': 'FR', fr: 'FR', 'fr-CA': 'FR-CA',
  // 西/葡/意
  'es-ES': 'ES', es: 'ES', 'es-CL': 'ES', 'es-MX': 'ES', 'es-US': 'ES',
  'pt-BR': 'PT', pt: 'PT',
  'it-IT': 'IT', it: 'IT',
  // 荷/波/罗/塞/瑞/丹/芬/乌/印尼/中/日/韩
  'nl-NL': 'NL', nl: 'NL', 'nl-EU': 'NL',
  'pl-PL': 'PL', pl: 'PL', 'pl-EU': 'PL',
  'ro-RO': 'RO', ro: 'RO', 'ro-EU': 'RO',
  'sr-RS': 'SR', sr: 'SR', 'sr-EU': 'SR',
  'sv-SE': 'SV', sv: 'SV', 'sv-EU': 'SV',
  'da-DK': 'DA', da: 'DA', 'da-EU': 'DA',
  'fi-FI': 'FI', fi: 'FI', 'fi-EU': 'FI',
  'uk-UA': 'UA', uk: 'UA',
  'id-ID': 'ID', id: 'ID',
  'zh-HK': 'ZH', zh: 'ZH',
  'ko-KR': 'KO', ko: 'KO',
  'ja-JP': 'JP', ja: 'JP',
};

/* ==================== 产品规格解析纯函数 ==================== */

/** 从 capacity_kwh 自动推断容量段 */
export function inferCapacityTier(kwh: number | null): string {
  if (kwh == null || kwh <= 0) return '未细分';
  if (kwh <= 1) return '1度电(≤1kWh)';
  if (kwh <= 2) return '1-2度电(1-2kWh)';
  return '3度电+(≥3kWh)';
}

/** 从名称中提取已知型号的规格 */
export function extractSpecsFromName(name: string): { watt: number | null; wh: number | null } {
  // 精确匹配已知型号
  for (const [model, spec] of Object.entries(KNOWN_MODEL_SPECS)) {
    const pattern = new RegExp(`\\b${model.replace(/\+/g, '\\+')}\\b`, 'i');
    if (pattern.test(name)) return { watt: spec.watt, wh: spec.wh };
  }
  // 模糊匹配 "XXXW XXXWh" 模式
  const pwMatch = name.match(/(\d+)\s*[wW][a-zA-Z]*(?:[hH]?)\b/);
  const whMatch = name.match(/(\d+(?:\.\d+)?)\s*(?:Wh|WH|kWh|KWH)\b/i);
  let watt = null;
  let wh = null;
  if (pwMatch) watt = parseInt(pwMatch[1], 10);
  if (whMatch) {
    const v = parseFloat(whMatch[1]);
    wh = whMatch[1].match(/kWh|KWH/i) ? v * 1000 : v;
  }
  if (watt || wh) return { watt, wh };
  return { watt: null, wh: null };
}

/** 解析组合品名称为组件列表 */
export interface BundleComponent {
  name: string;
  qty: number;
  watt: number | null;
  wh: number | null;
}
export function parseBundleComponents(name: string): BundleComponent[] {
  // 匹配 "N × Model" 或 "N*Model" 或 "Model + Model"
  const parts = name.split(/[+]/).map(s => s.trim()).filter(Boolean);
  if (parts.length <= 1) return [];

  return parts.map(part => {
    const qtyMatch = part.match(/^(\d+)\s*[×xX*]\s*/);
    const qty = qtyMatch ? parseInt(qtyMatch[1], 10) : 1;
    const modelName = part.replace(/^\d+\s*[×xX*]\s*/, '').trim();
    const specs = extractSpecsFromName(modelName);
    return { name: modelName, qty, watt: specs.watt, wh: specs.wh };
  });
}

/** 格式化容量值（含浮点精度保护） */
export function formatCapacity(wh: number | null): string {
  if (wh == null || wh <= 0) return '—';
  // 防御浮点精度异常：round 到 3 位有效精度
  const safe = Math.round(wh * 1000) / 1000;
  if (safe >= 1000) {
    const kWh = safe / 1000;
    // kWh 显示最多 2 位小数，去掉末尾无意义的零
    return `${parseFloat(kWh.toFixed(2))}kWh`;
  }
  // Wh 显示整数或合理小数
  return `${Number.isInteger(safe) ? safe : parseFloat(safe.toFixed(1))}Wh`;
}

/** 获取产品的展示用规格（优先 DB 字段，回退从名称提取） */
export function getDisplaySpecs(p: Product) {
  const dbWatt = p.power_watt;
  const dbWh = p.capacity_kwh;
  const extracted = (dbWatt == null || dbWh == null) ? extractSpecsFromName(p.name) : { watt: dbWatt, wh: dbWh };
  return {
    watt: dbWatt ?? extracted.watt,
    wh: dbWh ?? extracted.wh,
    tier: inferCapacityTier(dbWh ?? extracted.wh),
    specType: p.spec_type || SPEC_TYPE_MAP[p.region || 'US'] || '未识别',
    // 类型严格以 DB 的 p.type 为准，不再用名字启发式覆盖（避免筛选/展示不一致）
    isBundle: p.type === '组合品',
    components: p.type === '组合品' ? parseBundleComponents(p.name) : [],
  };
}

/* ==================== 站点显示名（R11：host 优先 + 语言/市场路径区分） ==================== */
/*
 * 从 site_url 提取友好的站点显示名称，根治语言码误标为国家（R11）。
 * 该函数为纯函数，原位于 components/crawl/helpers.ts；S3 收敛至单源。
 */
export function inferSiteDisplayName(url: string, brandLabel: string, _region: string): string {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    const p = u.pathname;
    const parts = host.split('.');
    const tld = parts[parts.length - 1];

    const TWO_PART_TLD: Record<string, string> = {
      'com.au':'澳洲','co.uk':'英国','com.hk':'中国香港','co.jp':'日本',
      'co.nz':'新西兰','co.kr':'韩国','or.jp':'日本','ne.jp':'日本',
      'com.ar':'阿根廷','com.mx':'墨西哥','com.br':'巴西','com.sg':'新加坡',
      'co.th':'泰国','co.id':'印尼','co.in':'印度','co.za':'南非',
    };
    const SUB_DISP: Record<string, string> = {
      us:'美国', ca:'加拿大', mx:'墨西哥', ar:'阿根廷', br:'巴西', cl:'智利',
      co:'哥伦比亚', pe:'秘鲁', ec:'厄瓜多尔', py:'巴拉圭', uy:'乌拉圭',
      bo:'玻利维亚', pr:'波多黎各', jm:'牙买加', pa:'巴拿马', cr:'哥斯达黎加',
      eu:'欧洲', uk:'英国', gb:'英国', de:'德国', fr:'法国', es:'西班牙', it:'意大利',
      nl:'荷兰', pl:'波兰', se:'瑞典', no:'挪威', dk:'丹麦', fi:'芬兰', ie:'爱尔兰',
      at:'奥地利', ch:'瑞士', pt:'葡萄牙', gr:'希腊', cz:'捷克', hu:'匈牙利', ro:'罗马尼亚',
      be:'比利时', lu:'卢森堡', sk:'斯洛伐克', sl:'斯洛文尼亚', bg:'保加利亚', hr:'克罗地亚',
      cy:'塞浦路斯', mt:'马耳他', is:'冰岛', al:'阿尔巴尼亚', mk:'北马其顿',
      lv:'拉脱维亚', et:'爱沙尼亚', lt:'立陶宛', el:'希腊', ru:'俄罗斯', ua:'乌克兰', tr:'土耳其',
      jp:'日本', ja:'日本', au:'澳洲', nz:'新西兰', kr:'韩国', ko:'韩国',
      ph:'菲律宾', id:'印尼', my:'马来西亚', sg:'新加坡', hk:'中国香港', tw:'中国台湾',
      th:'泰国', vn:'越南', in:'印度', bd:'孟加拉', pk:'巴基斯坦', lk:'斯里兰卡',
      mm:'缅甸', mo:'中国澳门', kh:'柬埔寨', la:'老挝', bn:'文莱', np:'尼泊尔',
      ae:'阿联酋', sa:'沙特', qa:'卡塔尔', kw:'科威特', om:'阿曼', bh:'巴林', jo:'约旦',
      il:'以色列', ir:'伊朗',
      za:'南非', eg:'埃及', ma:'摩洛哥', ng:'尼日利亚', ke:'肯尼亚', gh:'加纳',
      nga:'尼日利亚', tz:'坦桑尼亚', ug:'乌干达', zw:'津巴布韦', zm:'赞比亚',
      eth:'埃塞俄比亚', sn:'塞内加尔', cm:'喀麦隆', ci:'科特迪瓦', tn:'突尼斯', dz:'阿尔及利亚',
    };
    const APEX_CC: Record<string, string> = {
      ca:'加拿大', eu:'欧洲', ph:'菲律宾', kr:'韩国', jp:'日本',
      au:'澳洲', nz:'新西兰', mx:'墨西哥', ar:'阿根廷', cl:'智利',
      br:'巴西', za:'南非', ae:'阿联酋', sa:'沙特', in:'印度',
      ch:'瑞士', de:'德国', fr:'法国', es:'西班牙', it:'意大利',
      nl:'荷兰', pl:'波兰', se:'瑞典', no:'挪威', dk:'丹麦',
      ie:'爱尔兰', at:'奥地利', pt:'葡萄牙', gr:'希腊', cz:'捷克',
      hu:'匈牙利', ro:'罗马尼亚', fi:'芬兰', be:'比利时', lu:'卢森堡',
      ua:'乌克兰', tr:'土耳其', ru:'俄罗斯', th:'泰国', tw:'中国台湾',
      hk:'中国香港', vn:'越南', id:'印尼', my:'马来西亚', sg:'新加坡',
      lv:'拉脱维亚', et:'爱沙尼亚', lt:'立陶宛', eg:'埃及', ma:'摩洛哥',
      ke:'肯尼亚', ng:'尼日利亚', gh:'加纳', tz:'坦桑尼亚', ug:'乌干达',
    };
    const LANG_SUFFIX: Record<string, string> = {
      en:'英语', fr:'法语', de:'德语', es:'西语', it:'意大利语', nl:'荷兰语',
      da:'丹麦语', dk:'丹麦语', sv:'瑞典语', se:'瑞典语', fi:'芬兰语', no:'挪威语',
      pl:'波兰语', ro:'罗马尼亚语', sr:'塞尔维亚语', pt:'葡萄牙语', cs:'捷克语', cz:'捷克语',
      hu:'匈牙利语', el:'希腊语', gr:'希腊语', tr:'土耳其语', ru:'俄语', uk:'乌克兰语',
      ja:'日语', ko:'韩语', vi:'越南语', th:'泰语', id:'印尼语', ms:'马来语',
      sk:'斯洛伐克语', sl:'斯洛文尼亚语', bg:'保加利亚语', hr:'克罗地亚语',
      et:'爱沙尼亚语', lv:'拉脱维亚语', lt:'立陶宛语', he:'希伯来语', ar:'阿拉伯语',
    };

    const suffix2 = host.match(/\.([a-z]+\.[a-z]{2,3})$/i)?.[1]?.toLowerCase() || '';
    const sub = parts[0];
    const isApexDomain = parts.length <= 2;
    const isWwwVariant = sub === 'www' && parts.length === 3;
    const isGenericTLD = /^(com|net|org|co|io|dev|app|info|biz)$/i.test(tld);
    const seg = p.replace(/^\//, '').split('/')[0].toLowerCase();
    let hostCountry: string | null = null;
    if (TWO_PART_TLD[suffix2]) hostCountry = TWO_PART_TLD[suffix2];
    else if (!isApexDomain && sub !== 'www' && SUB_DISP[sub]) hostCountry = SUB_DISP[sub];
    else if ((isApexDomain || isWwwVariant) && !isGenericTLD && APEX_CC[tld]) hostCountry = APEX_CC[tld];

    // 2) host 是区域/国家专属域 → 路径按【语言】解释（根治 .ca/fr、.eu/da、us./es 一类误标）
    if (hostCountry) {
      if (LANG_SUFFIX[seg]) return `${brandLabel} ${hostCountry}(${LANG_SUFFIX[seg]})站`;
      return `${brandLabel} ${hostCountry}站`;
    }

    // 3) host 是全球通用域（裸 .com/.net）→ 路径按【市场码】解释
    const PATH_LOCALE: Record<string, string> = {
      'ca-fr':'加拿大(法语)', 'en-ca':'加拿大(英语)', 'en-au':'澳洲(英语)', 'en-gb':'英国(英语)',
      eu:'欧洲', us:'美国', fr:'法国', de:'德国', es:'西班牙', it:'意大利',
      jp:'日本', ja:'日本', kr:'韩国', ko:'韩国', vi:'越南', th:'泰国', id:'印尼', ms:'马来', tl:'菲律宾',
      pt:'葡萄牙', pl:'波兰', nl:'荷兰', sv:'瑞典', se:'瑞典', da:'丹麦', dk:'丹麦', fi:'芬兰', no:'挪威',
      hu:'匈牙利', ro:'罗马尼亚', at:'奥地利', ch:'瑞士', be:'比利时', lu:'卢森堡', ie:'爱尔兰', gr:'希腊',
      cz:'捷克', tr:'土耳其', sk:'斯洛伐克', sl:'斯洛文尼亚', bg:'保加利亚', hr:'克罗地亚', et:'爱沙尼亚',
      lv:'拉脱维亚', lt:'立陶宛', el:'希腊', ru:'俄罗斯', ua:'乌克兰',
      au:'澳洲', ca:'加拿大', my:'马来西亚', uk:'英国', nz:'新西兰', sg:'新加坡', hk:'中国香港', tw:'中国台湾',
      ph:'菲律宾', in:'印度', ae:'阿联酋', mx:'墨西哥', cl:'智利', br:'巴西', za:'南非', vn:'越南',
      nga:'尼日利亚', ke:'肯尼亚', tz:'坦桑尼亚', ug:'乌干达', zw:'津巴布韦', zm:'赞比亚', gh:'加纳', eg:'埃及', ma:'摩洛哥',
    };
    if (seg && PATH_LOCALE[seg]) return `${brandLabel} ${PATH_LOCALE[seg]}站`;

    // 4) 裸全球主站 → 若区域为 US，显示「美国站」（消除裸 .com 与 us. 子域的不一致）；
    //    非 US 区域裸 .com 仍保留「全球站」语义。
    if ((isApexDomain || isWwwVariant) && /^(com|net|org)$/i.test(tld)) {
      if (_region === 'US') return `${brandLabel} 美国站`;
      return `${brandLabel} 全球站`;
    }

    return `${brandLabel} 站`;
  } catch {
    return `${brandLabel} 站点`;
  }
}

/* 保留旧名向下 re-export，避免改动既有 import（SPEC_TYPE_MAP / KNOWN_MODEL_SPECS / REGION_META） */
export { SPEC_TYPE_MAP, KNOWN_MODEL_SPECS, REGION_META };

/* ==================== 爬取失败归因提示（S4 傻瓜式代理引导） ==================== */

/**
 * 判断爬取失败 / 异常消息是否由「反爬质询（Cloudflare 等）拦截 / 0 产品」导致。
 * 命中时若出口代理未启用，前端引导用户去「系统设置」页开启 ScraperAPI 等代理绕过。
 * 不区分大小写，兼容「Cloudflare / 质询 / challenge / 0 产品 / 0 products / 被拦截」。
 */
export function isCloudflareBlockedMessage(msg?: string | null): boolean {
  if (!msg) return false;
  return /cloudflare|质询|challenge|0\s*产品|0\s*products|被拦截|bot\s*challenge/i.test(msg);
}

/* ==================== 金额 / 日期 格式化（C 类单源收口） ==================== */
/*
 * 全站金额一律 `$ + Math.round + toLocaleString('en-US')`，日期一律 zh-CN。
 * 此前这些写法散落在 Dashboard / PriceCharts / ProductCards / Reports 等多处
 * （且 ProductCards 曾用默认 locale 导致非美区浏览器数字分组不一致——隐性 bug）。
 * 收敛至此单源，消除漂移并统一 locale 语义。
 */

/**
 * 金额格式化。
 * - 默认非正（≤0 / null / undefined）→ `empty`（默认 `'--'`），与 Dashboard.fmtMoney 契约一致；
 * - `sign:true` 时正数加 `+` 前缀（价差场景），负数/零保持 `$x`（与 Dashboard.fmtGap 一致）；
 * - PriceCharts 需保留 `0`/`null` → `'$0'` 语义时传 `{ empty: '$0' }`。
 */
export function formatMoney(
  n: number | null | undefined,
  opts?: { sign?: boolean; empty?: string },
): string {
  const empty = opts?.empty ?? '--';
  if (n == null || (!opts?.sign && n <= 0)) return empty;
  const v = `$${Math.round(n).toLocaleString('en-US')}`;
  return opts?.sign && n > 0 ? `+${v}` : v;
}

/**
 * 日期格式化（zh-CN）。
 * - 空值（'' / null / undefined）→ `'—'`；
 * - 默认按日期（`toLocaleDateString`）；
 * - `withTime` → 日期+时间（`toLocaleString`）；
 * - `timeOnly` → 仅时间（`toLocaleTimeString`，统一显式 zh-CN，消除 useCrawlController 默认 locale 不一致）。
 */
export function formatDate(
  d: string | Date | null | undefined,
  opts?: { withTime?: boolean; timeOnly?: boolean },
): string {
  if (!d) return '—';
  const dt = typeof d === 'string' ? new Date(d) : d;
  if (opts?.timeOnly) return dt.toLocaleTimeString('zh-CN');
  return opts?.withTime ? dt.toLocaleString('zh-CN') : dt.toLocaleDateString('zh-CN');
}
