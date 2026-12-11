/**
 * 防御纵深 Tier2：可插拔出口代理（住宅/机房代理，env 门控，零新依赖）。
 * ============================================================================
 * Tier1（指纹 / cf_clearance / 有界重试）解决的是「同一 IP 上尽量表现得像真人」；
 * 但当目标站按 **IP 信誉**（数据中心 IP 段）直接质询时，Tier1 无论如何都过不去。
 * 此时唯一有效手段是换出口 IP —— 这需要外部付费资源，因此本模块：
 *   - **无 `CRAWL_PROXY_URL` 即完全 no-op**（不改变任何现有行为、不产生任何日志噪声）；
 *   - 有配置时才注入 `--proxy-server` 与 `page.authenticate`。
 * 「代码常驻、密钥门控」而非「分支/插件化」，避免为解耦而解耦。
 *
 * 配置：
 *   CRAWL_PROXY_URL=http://user:pass@gate.provider.com:7000
 *                   （亦支持 https:// / socks5://；凭据可省略）
 *
 * 安全：凭据**绝不进日志**——对外只暴露 `safeLabel`（用户名截断打码、密码不出现）。
 */
import { Page } from 'puppeteer';
import { ProxyAgent, type Dispatcher } from 'undici';
import logger from '../utils/logger.js';
import { parseProxyUrl, stripCredentials, maskProxyUser } from '@cia/shared';

export interface ProxyConfig {
  /** 传给 `--proxy-server` 的值，**不含**凭据（Chrome 不接受 URL 内联凭据） */
  server: string;
  username?: string;
  password?: string;
  /** 可安全打印的标签（已脱敏） */
  safeLabel: string;
}

/** 解析缓存：按原始 env 值缓存，避免每页重复解析与重复告警 */
let memoKey: string | undefined;
let memoVal: ProxyConfig | null = null;

/**
 * 读取并解析代理配置。未配置 → null（no-op）；配置非法 → 告警一次后 null（**不中断爬取**）。
 */
export function getProxyConfig(): ProxyConfig | null {
  const raw = process.env.CRAWL_PROXY_URL;
  const key = raw ?? '';
  if (memoKey === key) return memoVal;
  memoKey = key;

  if (!raw || raw.trim() === '') {
    memoVal = null;
    return null;
  }
  try {
    const parsed = parseProxyUrl(raw);
    const server = stripCredentials(raw); // host 含端口；剥离凭据
    const username = parsed.username;
    const password = parsed.password;
    memoVal = {
      server,
      username,
      password,
      safeLabel: username ? `${server} (auth: ${maskProxyUser(username)})` : server,
    };
    return memoVal;
  } catch (err) {
    logger.warn('Crawler', `CRAWL_PROXY_URL 解析失败，已忽略代理: ${(err as Error).message}`);
    memoVal = null;
    return null;
  }
}

/** 浏览器启动参数（未配置代理时返回空数组 → 启动参数与改造前逐字节一致）。 */
export function proxyLaunchArgs(cfg: ProxyConfig | null = getProxyConfig()): string[] {
  if (!cfg || isProxyUnreachable()) return [];
  return [`--proxy-server=${cfg.server}`];
}

/** 为单页注入代理认证（无凭据 / 无代理 / 代理已降级直连时 no-op）。须在 goto 之前调用。 */
export async function applyProxyAuth(
  page: Page,
  cfg: ProxyConfig | null = getProxyConfig(),
): Promise<void> {
  if (!cfg || !cfg.username || isProxyUnreachable()) return;
  try {
    await page.authenticate({ username: cfg.username, password: cfg.password || '' });
  } catch (err) {
    logger.warn('Crawler', `代理认证注入失败（继续无认证尝试）: ${(err as Error).message}`);
  }
}

/* ============================================================================
 * 代理不可达自动降级（Tier2 → Tier1）
 * ----------------------------------------------------------------------------
 * 2026-10-20 实证：`CRAWL_PROXY_URL` 指向的 ScraperAPI 出口在本环境**完全不可达**
 * （curl 经代理 status=000、1.7s 即断；同一时刻直连 bluettipower.com/products.json=200）。
 * 而 `PROXY_BYPASS_BRANDS` 只豁免了 Anker —— Bluetti / Jackery / EcoFlow 被**强制**走死代理：
 *   - fetch 侧：robots.txt / sitemap.xml / products.json / cart.js 全 `fetch failed`
 *   - 浏览器侧：`--proxy-server` 让 Chromium 走代理 MITM → `ERR_CERT_AUTHORITY_INVALID`
 *   → 站点探测判 unknown、sitemap 发现 0 产品 → 整站 0 产品、任务失败（用户 10-20 实跑复现）。
 *
 * 修法：探测到代理**连接级**不可达时，在 TTL 内一律直连；TTL 到期自动复探，代理恢复即切回。
 * 只在实际用过代理并失败后才降级（有实证依据，不猜）；env `CRAWL_PROXY_AUTO_DIRECT=0`
 * 可完全关闭该行为、回到改造前的硬失败。
 * ==========================================================================*/
const PROXY_DEAD_TTL_MS = 5 * 60 * 1000;
let proxyDeadUntil = 0;
let proxyDeadWarned = false;

/** 是否启用「代理不可达 → 自动直连」（默认启用；`CRAWL_PROXY_AUTO_DIRECT=0` 关闭）。 */
export function isProxyAutoDirectEnabled(): boolean {
  return (process.env.CRAWL_PROXY_AUTO_DIRECT ?? '1') !== '0';
}

/** 标记代理出口不可达，进入 TTL 降级期。同一降级周期只告警一次（不刷日志）。 */
export function markProxyUnreachable(reason: string): void {
  if (!isProxyAutoDirectEnabled()) return;
  const wasDead = Date.now() < proxyDeadUntil;
  proxyDeadUntil = Date.now() + PROXY_DEAD_TTL_MS;
  if (!wasDead) proxyDeadWarned = false;
  if (!proxyDeadWarned) {
    proxyDeadWarned = true;
    logger.warn('Crawler',
      `出口代理不可达（${reason}）→ 接下来 ${PROXY_DEAD_TTL_MS / 60000}min 自动降级直连（Tier2→Tier1），到期自动复探`);
  }
}

/** 当前是否处于「代理不可达、应走直连」状态。 */
export function isProxyUnreachable(): boolean {
  if (!isProxyAutoDirectEnabled()) return false;
  if (Date.now() < proxyDeadUntil) return true;
  if (proxyDeadWarned) proxyDeadWarned = false; // TTL 已过 → 复探窗口，复位告警锁
  return false;
}

/**
 * 判断错误是否为「代理出口连接级失败」而非目标站点问题。
 * 只认连接建立失败的信号（fetch failed / ECONNREFUSED / ENOTFOUND / EAI_AGAIN / socket hang up）；
 * **不含** AbortError（那是我们自己的超时，目标站可能只是慢，不能据此判代理死）。
 */
export function isProxyConnectionError(err: unknown): boolean {
  const msg = (err as Error)?.message || '';
  if (!msg) return false;
  if (err instanceof Error && err.name === 'AbortError') return false;
  return /fetch failed|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|socket hang up|ERR_PROXY/i.test(msg);
}

/**
 * fetch 出口代理 dispatcher（undici ProxyAgent）。
 * ----------------------------------------------------------------------------
 * 与浏览器侧 `proxyLaunchArgs` / `applyProxyAuth` 同源：复用同一个 `CRAWL_PROXY_URL`，
 * 使 fetch 直连路径（siteProbe 能力探测、站点/sitemap 发现、博客抓取、Storefront/
 * products.json 直连、robots.txt）也走出口代理，而不只限于 Puppeteer 浏览器流量。
 * 无代理 → null（fetch 直连，行为改造前一致）；解析失败 → 告警一次后 null（不阻断）。
 */
let dispatcherMemoKey: string | undefined;
let dispatcherMemoVal: Dispatcher | null = null;

/** 不走出口代理、直接连接的品牌（归一化品牌键小写）。
 * 背景（#550 后续）：Anker SOLIX 的 Cloudflare 会质询 ScraperAPI 等**数据中心**代理 IP
 * （status 000 / fetch failed）；但其源站**直连可达**（用户 py「直连 + 解析 __NEXT_DATA__」
 * 跑通 1359 产品已证）。故 Anker 强制直连、绕过代理，其余品牌继续走 CRAWL_PROXY_URL。 */
export const PROXY_BYPASS_BRANDS = new Set(['anker']);

/** 不走出口代理的主机正则（覆盖 Anker 跨国子域：ankersolix.com/.de/.co.uk/.jp/.com.au...）。 */
const PROXY_BYPASS_HOST_RE = /ankersolix\./i;

/** 是否对该品牌/主机直连（绕过出口代理）。 */
export function isProxyBypass(brand?: string, host?: string): boolean {
  if (brand && PROXY_BYPASS_BRANDS.has(String(brand).toLowerCase())) return true;
  if (host && PROXY_BYPASS_HOST_RE.test(host)) return true;
  return false;
}

/* ============================================================================
 * 运行时出口状态可观测（P2）
 * 配置 UI 只说「哪条生效」，这里说「此刻实际走哪条、为什么」。
 * 只回脱敏标签与原因，绝不暴露凭据。
 * ==========================================================================*/
export type ProxyRuntimeMode = 'none' | 'proxy' | 'bypass' | 'degraded-direct';

export interface ProxyRuntimeStatus {
  mode: ProxyRuntimeMode;
  reason: string;
  safeLabel: string | null;
  /** 降级直连剩余 ms（仅 degraded-direct）；到期自动复探代理 */
  directRemainingMs: number | null;
}

export function getProxyRuntimeStatus(brand?: string, host?: string): ProxyRuntimeStatus {
  const cfg = getProxyConfig();
  if (!cfg) {
    return { mode: 'none', reason: '未配置出口代理，全部直连', safeLabel: null, directRemainingMs: null };
  }
  if (isProxyUnreachable()) {
    return {
      mode: 'degraded-direct',
      reason: '出口代理不可达，已自动降级直连（到期自动复探）',
      safeLabel: cfg.safeLabel,
      directRemainingMs: Math.max(0, proxyDeadUntil - Date.now()),
    };
  }
  if (isProxyBypass(brand, host)) {
    return {
      mode: 'bypass',
      reason: '该品牌/主机在直连白名单（代理 IP 会被 Cloudflare 质询）',
      safeLabel: cfg.safeLabel,
      directRemainingMs: null,
    };
  }
  return { mode: 'proxy', reason: '使用已生效的出口代理', safeLabel: cfg.safeLabel, directRemainingMs: null };
}

export function getProxyDispatcher(brand?: string, host?: string): Dispatcher | null {
  if (isProxyBypass(brand, host)) return null; // Anker 等：直连绕过被 Cloudflare 质询的代理 IP
  if (isProxyUnreachable()) return null; // 代理已判定不可达 → 降级直连（Tier2→Tier1）
  const raw = process.env.CRAWL_PROXY_URL;
  const key = raw ?? '';
  if (dispatcherMemoKey === key) return dispatcherMemoVal;
  dispatcherMemoKey = key;
  if (!raw || raw.trim() === '') { dispatcherMemoVal = null; return null; }
  try {
    // raw 形如 http://user:pass@host:port；ProxyAgent 解析 userinfo 自动注入 Proxy-Authorization
    dispatcherMemoVal = new ProxyAgent(raw);
    return dispatcherMemoVal;
  } catch (err) {
    logger.warn('Crawler', `CRAWL_PROXY_URL 无法构建 fetch dispatcher，忽略: ${(err as Error).message}`);
    dispatcherMemoVal = null;
    return null;
  }
}

/** 仅供测试：清空解析缓存 */
export function __resetProxyMemo(): void {
  memoKey = undefined;
  memoVal = null;
  dispatcherMemoKey = undefined;
  dispatcherMemoVal = null;
  proxyDeadUntil = 0;
  proxyDeadWarned = false;
}
