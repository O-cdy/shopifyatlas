/**
 * 跨栈领域常量 —— 单一真相源（single source of truth）
 * ============================================================================
 * 【项目宪法·单源维护】以下数据表此前在前后端各存一份手写副本，需人工同步 →
 * 长期漂移风险（同一项目两套说辞）。现统一到本模块，两侧均从此消费：
 *   - server（NodeNext / 运行编译产物）：作为 workspace 依赖 `@cia/shared` 引入
 *     其编译产物（dist）。
 *   - client（Vite / bundler）：经 vite alias + tsconfig paths 直接读取本源码文件，
 *     不依赖 shared 的构建产物（前端与 shared 构建零耦合）。
 *
 * 【边界】本模块只放「presentation-neutral 的领域数据」（区域集合、区域→规格、
 * 型号→功率/容量）。展示格式（如 `美国 (US)` vs `US 美国`）合法地因端而异，
 * 故仅在此提供中立数据 REGION_META，由各端各自拼装标签，避免把表现层耦合进来。
 * ============================================================================
 */

/** 单个区域的中立元数据：code = 区域码，zh = 中文名（不含格式修饰）。 */
export interface RegionMeta {
  code: string;
  zh: string;
}

/**
 * 区域白名单的唯一真相源（含顺序）。
 * 基于 Jackery/BLUETTI/EcoFlow/Anker 官方地区选择器真实运营站点整理。
 * 港澳台按中国官方口径命名（中国香港 / 中国台湾 / 中国澳门）。
 */
export const REGION_META: readonly RegionMeta[] = [
  { code: 'US', zh: '美国' },   { code: 'EU', zh: '欧洲' },   { code: 'DE', zh: '德国' },
  { code: 'JP', zh: '日本' },   { code: 'UK', zh: '英国' },   { code: 'AU', zh: '澳洲' },
  { code: 'CA', zh: '加拿大' }, { code: 'FR', zh: '法国' },   { code: 'KR', zh: '韩国' },
  { code: 'PH', zh: '菲律宾' }, { code: 'ES', zh: '西班牙' }, { code: 'IT', zh: '意大利' },
  { code: 'NL', zh: '荷兰' },   { code: 'MX', zh: '墨西哥' }, { code: 'NZ', zh: '新西兰' },
  { code: 'ID', zh: '印尼' },   { code: 'MY', zh: '马来西亚' }, { code: 'SG', zh: '新加坡' },
  { code: 'HK', zh: '中国香港' }, { code: 'TH', zh: '泰国' },  { code: 'TW', zh: '中国台湾' },
  { code: 'VN', zh: '越南' },   { code: 'AR', zh: '阿根廷' }, { code: 'CL', zh: '智利' },
  { code: 'BR', zh: '巴西' },   { code: 'ZA', zh: '南非' },   { code: 'AE', zh: '阿联酋' },
  { code: 'SA', zh: '沙特' },   { code: 'IN', zh: '印度' },   { code: 'PL', zh: '波兰' },
  { code: 'SE', zh: '瑞典' },   { code: 'NO', zh: '挪威' },   { code: 'DK', zh: '丹麦' },
  { code: 'IE', zh: '爱尔兰' }, { code: 'AT', zh: '奥地利' }, { code: 'CH', zh: '瑞士' },
  { code: 'PT', zh: '葡萄牙' }, { code: 'GR', zh: '希腊' },   { code: 'CZ', zh: '捷克' },
  { code: 'HU', zh: '匈牙利' }, { code: 'RO', zh: '罗马尼亚' }, { code: 'FI', zh: '芬兰' },
  { code: 'BE', zh: '比利时' }, { code: 'LU', zh: '卢森堡' }, { code: 'UA', zh: '乌克兰' },
  { code: 'TR', zh: '土耳其' }, { code: 'RU', zh: '俄罗斯' }, { code: 'OTHER', zh: '其他' },
];

/** 区域码白名单（= REGION_META 的 code 列表，保持顺序）。唯一派生入口，杜绝副本漂移。 */
export const REGION_CODES: readonly string[] = REGION_META.map((r) => r.code);

/**
 * 真实售价上限（独占）。
 * 品牌运营会把不展示的产品标价设为 999999 / 9999999.99 等占位值；这类价格不是真实售价，
 * 必须在均价、价差、价格矩阵中统一排除。前后端共用同一阈值，避免口径漂移。
 */
export const MAX_REAL_PRODUCT_PRICE = 999999;

/**
 * 跨品牌价格对标的基准币种。
 * 本品（is_competitor=0）全部以 USD 标价，而竞品站点同时存在 EUR/GBP/CAD/AUD 标价。
 * 直接 AVG(price) 会把不同币种的数值混算（实测竞品均价 $1628.71 vs 同币种 $1832.45，低估 11.1%），
 * 因此所有「本品 vs 竞品」对比统一只取 USD 样本；不引入汇率换算、不造衍生字段。
 * 本品主市场变更时只改这一处。
 */
export const COMPARABLE_CURRENCY = 'USD';

/** 便捷查表：code → zh（用于各端自行拼装标签）。 */
export const REGION_ZH: Readonly<Record<string, string>> = Object.fromEntries(
  REGION_META.map((r) => [r.code, r.zh])
);

/**
 * 区域 → 规格类型（美规/欧规/…）。
 * 前端旧名 SPEC_TYPE_MAP、后端旧名 SPEC_TYPE_BY_REGION 内容完全一致，此处统一。
 */
export const SPEC_TYPE_BY_REGION: Readonly<Record<string, string>> = {
  US: '美规', EU: '欧规', DE: '德规/欧规', FR: '法规/欧规', ES: '西规/欧规',
  IT: '意规/欧规', UK: '英规', AU: '澳规', JP: '日规', KR: '韩规',
  CA: '美规/加规', PH: '美规/菲规',
};

// ── 行业专属数据已按行业分桶 ─────────────────────────────────────────────
// 便携储能型号表（KNOWN_MODEL_SPECS / KNOWN_MODEL_WATT / ModelSpec）属行业特有知识，
// 已物理移入 `industries/portable-power/model-specs.ts`（见 P-ARCH-4 / 阶段6·T4）。
// 此处保留 re-export 以维持 `@cia/shared` 单一入口与既有 import 路径透明，零破坏。
// isolatedModules：类型与值须分两条语句导出（ModelSpec 为 interface）。
export type { ModelSpec } from './industries/portable-power/model-specs.js';
export { KNOWN_MODEL_SPECS, KNOWN_MODEL_WATT } from './industries/portable-power/model-specs.js';

// ── 傻瓜式出口代理：服务商注册表（Tier2 抽象层） ──────────────────────────
// 【背景】现有 proxyConfig.ts 只认 raw URL（CRAWL_PROXY_URL）。对普通用户而言，
// 「找代理服务商的 endpoint、拼协议、塞凭据」是极不友好的操作。本注册表在其之上提供
// 「选服务商 + 粘贴密钥」的傻瓜式抽象：把服务商预设编译成 proxyConfig 能直接消费的
// raw URL，用户无需理解 endpoint / 协议 / 凭据拼接。
//
// 【设计约束】
//   - 纯函数、无副作用、不读 env、不打印日志（密钥永不外泄）。
//   - 不引入任何运行时依赖；不改 proxyConfig.ts 的既有 raw URL 行为。
//   - build() 产出的 URL 100% 兼容 proxyConfig.getProxyConfig() 的解析。
//   - 单一真相源放 shared（server 经 @cia/shared 消费 dist，client 经 vite alias 消费源码），
//     避免前后端两份服务商列表漂移。
//
// 【边界】仅覆盖「有预设编译规则」的托管服务商（如 ScraperAPI）。「自定义代理」模式
// 用户直接粘贴 raw URL，不经过本注册表，由设置 API（S2）直接写入 CRAWL_PROXY_URL。

/** proxyConfig.ts 读取的 env 键。单一真相，供 S2 设置 API 复用，杜绝字符串漂移。 */
export const PROXY_ENV_KEY = 'CRAWL_PROXY_URL';

/** 单个代理服务商的预设（含编译规则）。 */
export interface ProxyProvider {
  /** 稳定 id（存库 / 前端下拉 / 设置 API 共用） */
  id: string;
  /** 展示名 */
  label: string;
  /** 一句话说明（用户友好，解释适用场景） */
  description: string;
  /** 注册 / 免费额度申请页（用户点去开通） */
  signupUrl: string;
  /** 免费层说明；null 表示无免费层（纯付费） */
  freeTier: string | null;
  /**
   * 由用户密钥编译出完整的 CRAWL_PROXY_URL。
   * 约定：调用方保证 key 非空（空 key 由 buildProxyUrl 统一校验）。
   */
  build: (key: string) => string;
}

/**
 * 已知代理服务商注册表。
 * 当前落地 ScraperAPI（反向代理模式：username 固定 scraperapi，密钥置 password 位）。
 * 后续新增服务商只需在此追加一项，前端下拉与后端编译自动生效。
 */
export const PROXY_PROVIDERS: readonly ProxyProvider[] = [
  {
    id: 'scraperapi',
    label: 'ScraperAPI',
    description:
      '托管住宅代理 + 反爬绕过，反向代理模式一行接入；适合被 Cloudflare 质询拦截的站点（如 Anker 产品页）。',
    signupUrl: 'https://www.scraperapi.com/',
    freeTier: '免费层 1000 次/月（免信用卡）',
    build: (key: string) => `http://scraperapi:${key}@proxy-server.scraperapi.com:8001`,
  },
];

/** 前端下拉用的脱敏元数据（不含 build 函数，避免泄露编译细节）。 */
export interface ProxyProviderMeta {
  id: string;
  label: string;
  description: string;
  signupUrl: string;
  freeTier: string | null;
}

const PROXY_PROVIDER_MAP: Readonly<Record<string, ProxyProvider>> = Object.fromEntries(
  PROXY_PROVIDERS.map((p) => [p.id, p]),
);

/** 供前端下拉使用的服务商列表（脱敏元数据，无 build 函数）。 */
export function listProxyProviders(): ProxyProviderMeta[] {
  return PROXY_PROVIDERS.map(({ id, label, description, signupUrl, freeTier }) => ({
    id,
    label,
    description,
    signupUrl,
    freeTier,
  }));
}

/** 按 id 取服务商预设（含 build）；未知返回 undefined。 */
export function getProxyProvider(id: string): ProxyProvider | undefined {
  return PROXY_PROVIDER_MAP[id];
}

/**
 * 由服务商 id + 用户密钥编译出可直喂 proxyConfig 的代理 URL。
 * @throws Error 当 provider 未知或 key 为空/纯空白
 */
export function buildProxyUrl(providerId: string, key: string): string {
  const provider = PROXY_PROVIDER_MAP[providerId];
  if (!provider) {
    throw new Error(`未知的代理服务商: ${providerId}`);
  }
  const trimmed = (key ?? '').trim();
  if (!trimmed) {
    throw new Error('代理密钥不能为空');
  }
  return provider.build(trimmed);
}

// ── 代理 URL 解析（A 类单源：去重 proxyConfig / proxyProfiles 的 URL 解析逻辑） ──
// 纯函数（解析 / 校验 / 剥离凭据 / 用户名打码）收敛至此，server 与 client 共用。
export * from './proxy-url.js';

// ── 跨栈 DTO（D 类单源：BlogPost / ProductSpecs / ProxyProfileMode / ProxyProfileView） ──
// 此前前后端各写一份（ProductSpecs 已漂移），统一收敛，杜绝类型漂移。
export * from './types/proxy.js';
export * from './types/crawler.js';
// 项目作用域契约（Scope-First Adaptive Workspace）：ProjectScope / IndustryAdapter 单一真相源
export * from './types/scope.js';

// ── 产品身份判定（P0：dedup_key 命名空间不变式的唯一真相源）──
// isShopifyNumericId / computeDedupKey 供 server 的 ProductRepository 与 productParser 共用，
// 禁止任一侧重写正则，否则 P: / H: 通道会再次错开导致唯一索引失效。
export * from './identity.js';
