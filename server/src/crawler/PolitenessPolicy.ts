/**
 * 爬取礼仪策略 (Crawl Politeness Policy)
 *
 * 确保爬虫"礼貌、合理、可持续"地获取数据，降低被封 IP / 被限流的风险。
 * 核心能力：
 *   1. robots.txt 尊重 —— 按 host 缓存、检查 Disallow、读取 Crawl-delay
 *   2. 抖动延迟 (jittered delay) —— 避免固定间隔被识别为爬虫指纹
 *   3. 指数退避重试 (exponential backoff) —— 429/503/网络错误自动退避，尊重 Retry-After
 *   4. 统一礼貌 User-Agent —— 标识 bot 身份 + 联系方式
 *
 * 设计原则：
 *   - 非侵入式：可独立使用，也可被 BaseCrawler 组合
 *   - 容错优先：robots.txt 拉取失败不阻断爬取（降级为"允许 + 默认延迟"）
 *   - 可配置：延迟基数、抖动幅度、最大重试次数均可通过环境变量调节
 */

import logger from '../utils/logger.js';
import { safeLogUrl } from '../utils/url.js';
import { getProxyDispatcher, markProxyUnreachable, isProxyConnectionError } from './proxyConfig.js';
import {
  consumeRequestBudget,
  getHostHealth,
  markHostLimited,
  markHostSuccess,
  parseRetryAfterMs,
  reserveHostSlot,
  type DataSourceTier,
} from './hostHealth.js';
import {
  cachedResponse,
  cachedResponseAfter304,
  cacheResponseFromText,
  discoveryConditionalHeaders,
  isDiscoveryScope,
} from './discoveryFetchCache.js';

/**
 * 判断是否为「重定向循环」错误：undici 跟满跳数后抛 `TypeError: fetch failed`，
 * 真实原因在 `err.cause.message === 'redirect count exceeded'`（外层 message 不含该信息，
 * 故必须看 cause）。命中即站点侧死链，重试无意义。
 */
function isRedirectLoopError(err: unknown): boolean {
  const cause = (err as { cause?: { message?: string; code?: string } })?.cause;
  if (!cause) return false;
  return cause.message === 'redirect count exceeded' || cause.code === 'ERR_REDIRECT_COUNT_EXCEEDED';
}

/** robots.txt 单条规则 */
interface RobotsRule {
  /** 路径前缀 */
  path: string;
  /** true=允许, false=禁止 */
  allowed: boolean;
}

/** robots.txt 解析结果（按 host 缓存） */
interface RobotsCache {
  rules: RobotsRule[];
  /** Crawl-delay 指令（秒）；无则为 undefined */
  crawlDelay?: number;
  fetchedAt: number;
}

/** fetch init 扩展：在标准 RequestInit 之上允许携带 undici 的 dispatcher（出口代理）。无 dispatcher 时等同直连。 */
type FetchInit = RequestInit & { dispatcher?: unknown };

export class PolitenessPolicy {
  /** robots.txt 缓存：host → 解析结果；TTL 1h */
  private robotsCache = new Map<string, RobotsCache>();
  private static readonly ROBOTS_TTL = 3600_000;

  /**
   * 同 host 最小请求间隔（ms）；不同 host 互不阻塞（按域名维度限速）。
   * 每任务可经 setMinGapMs 临时覆盖（如 UI「限流模式」），覆盖优先于环境变量；
   * 传 null 复位到环境变量（保证任务间不相互污染，纯串行爬取下零副作用）。
   */
  private minGapOverride: number | null = null;
  private get minGapMs(): number {
    if (this.minGapOverride !== null) return this.minGapOverride;
    return Math.max(200, parseInt(process.env.CRAWL_MIN_GAP_MS || '1000', 10));
  }
  /** 设置本实例（单例）的限流覆盖值；传 null 复位到环境变量默认。合法区间 [200, 30000]。 */
  setMinGapMs(ms: number | null): void {
    if (ms === null) { this.minGapOverride = null; return; }
    const n = Math.round(ms);
    if (Number.isFinite(n)) this.minGapOverride = Math.min(30000, Math.max(200, n));
  }

  /** bot 身份标识（礼貌要求：标识 + 联系方式） */
  readonly userAgent: string;
  /** 统一 Accept-Language，env 可覆盖；避免各模块各发一套头。 */
  readonly acceptLanguage: string;

  constructor(userAgent?: string) {
    this.userAgent = userAgent
      || process.env.CRAWL_USER_AGENT
      || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
    this.acceptLanguage = process.env.CRAWL_ACCEPT_LANGUAGE || 'en-US,en;q=0.9';
  }

  /** 发现路径用 robots Crawl-delay（有上限）；爬取路径维持 minGapMs。 */
  private async effectiveGapMs(url: string): Promise<number> {
    if (!isDiscoveryScope()) return this.minGapMs;
    const cap = Math.max(200, parseInt(process.env.CRAWL_DISCOVERY_DELAY_CAP_MS || '5000', 10));
    const fromRobots = await this.politeDelayMs(url, this.minGapMs);
    return Math.min(cap, fromRobots);
  }

  /* ============ robots.txt ============ */

  /** 检查 URL 是否被 robots.txt 允许抓取 */
  async isAllowed(url: string): Promise<boolean> {
    let u: URL;
    try { u = new URL(url); } catch { return true; /* 无效 URL 不阻断 */ }
    const host = u.host;
    const entry = await this.getRobots(host, u.protocol);
    if (!entry || entry.rules.length === 0) return true; // 无规则 = 全部允许

    const pathname = u.pathname + u.search;
    // 取最长匹配的 Disallow 规则
    let matched: RobotsRule | null = null;
    for (const rule of entry.rules) {
      if (pathname.startsWith(rule.path)) {
        if (!matched || rule.path.length > matched.path.length) matched = rule;
      }
    }
    return matched ? matched.allowed : true;
  }

  /** 获取 host 的 Crawl-delay（秒）；无则为 undefined */
  async getCrawlDelay(url: string): Promise<number | undefined> {
    let u: URL;
    try { u = new URL(url); } catch { return undefined; }
    const entry = await this.getRobots(u.host, u.protocol);
    return entry?.crawlDelay;
  }

  /** 获取并缓存 robots.txt（失败降级为空规则 = 允许全部） */
  private async getRobots(host: string, scheme = 'https:'): Promise<RobotsCache | null> {
    const cached = this.robotsCache.get(host);
    if (cached && Date.now() - cached.fetchedAt < PolitenessPolicy.ROBOTS_TTL) {
      return cached;
    }
    const rules: RobotsRule[] = [];
    let crawlDelay: number | undefined;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      const dispatcher = getProxyDispatcher(undefined, host);
      const init: FetchInit = {
        headers: { 'User-Agent': this.userAgent, 'Accept-Language': this.acceptLanguage },
        signal: ctrl.signal,
        redirect: 'follow',
      };
      if (dispatcher) init.dispatcher = dispatcher;
      if (!consumeRequestBudget()) return null; // 请求预算同样覆盖 robots.txt
      // scheme 来自原始 URL：硬编码 https 会让本地 mock / http 站点永远拿不到 robots。
      const resp = await fetch(`${scheme}//${host}/robots.txt`, init);
      clearTimeout(timer);
      if (resp.ok) {
        const text = await resp.text();
        // 解析 User-agent: * 段落下的 Disallow / Allow / Crawl-delay
        let inWildcard = false;
        for (const line of text.split('\n')) {
          const trimmed = line.trim();
          if (/^user-agent:\s*\*/i.test(trimmed)) { inWildcard = true; continue; }
          if (/^user-agent:/i.test(trimmed) && !/^\*\s*$/i.test(trimmed.slice(11).trim())) {
            inWildcard = false; continue;
          }
          if (!inWildcard) continue;
          const disM = trimmed.match(/^disallow:\s*(.*)$/i);
          if (disM) {
            const p = disM[1].trim();
            if (p) rules.push({ path: p, allowed: false });
            continue;
          }
          const allowM = trimmed.match(/^allow:\s*(.*)$/i);
          if (allowM) {
            const p = allowM[1].trim();
            if (p) rules.push({ path: p, allowed: true });
            continue;
          }
          const cdM = trimmed.match(/^crawl-delay:\s*(\d+)/i);
          if (cdM) crawlDelay = parseInt(cdM[1], 10);
        }
        logger.info('Politeness', `robots.txt [${host}]: ${rules.length} 条规则, Crawl-delay=${crawlDelay ?? 'N/A'}s`);
      }
    } catch {
      // 降级：robots.txt 不可达 → 允许全部 + 默认延迟（不阻断业务）
      logger.warn('Politeness', `robots.txt 不可达 [${host}]，降级为允许全部`);
    }
    const entry: RobotsCache = { rules, crawlDelay, fetchedAt: Date.now() };
    this.robotsCache.set(host, entry);
    return entry;
  }

  /* ============ 抖动延迟 ============ */

  /**
   * 抖动延迟：在基准值上叠加 ±amplitude 的随机偏移，使请求间隔不可预测。
   * 固定间隔（如恒定 3s）容易被 WAF / 反爬识别为爬虫指纹。
   * @param baseMs 基准延迟（毫秒）
   * @param amplitude 抖动幅度比例（默认 0.25 = ±25%）
   * @returns 实际延迟毫秒数
   */
  jitteredDelay(baseMs: number, amplitude = 0.25): number {
    const jitter = baseMs * amplitude * (Math.random() * 2 - 1); // [-amplitude, +amplitude]
    return Math.max(100, Math.round(baseMs + jitter));
  }

  /** 异步等待抖动后的延迟 */
  async politeSleep(baseMs: number, amplitude = 0.25): Promise<void> {
    const ms = this.jitteredDelay(baseMs, amplitude);
    await new Promise(r => setTimeout(r, ms));
  }

  /* ============ 指数退避重试 ============ */

  /**
   * 带指数退避的 fetch：
   *   - 429 / 503 → 读取 Retry-After 头，退避后重试
   *   - 网络错误 / 超时 → 指数退避 (1s, 2s, 4s...) 重试
   *   - 其余状态码直接返回（交由调用方处理）
   *
   * @param url 目标 URL
   * @param opts fetch 选项（headers 会自动注入 User-Agent）
   * @param maxRetries 最大重试次数（默认 3）
   * @param timeoutMs 单次请求超时（默认 15s）
   */
  /**
   * 可中断退避：在 ms 总时长内以 250ms 步长轮询 check()，
   * 一旦 check() 返回 true（如收到 CrawlManager 注入的取消信号）立即唤醒，
   * 避免取消被长退避（最长 30s）阻塞，从而让 /api/crawl/cancel 及时生效（#260）。
   */
  private static abortableSleep(ms: number, check?: () => boolean): Promise<void> {
    if (!ms || ms <= 0) return Promise.resolve();
    return new Promise((resolve) => {
      let elapsed = 0;
      const step = 250;
      const tick = () => {
        if (check?.()) return resolve();
        elapsed += step;
        if (elapsed >= ms) return resolve();
        setTimeout(tick, step);
      };
      setTimeout(tick, step);
    });
  }

  /**
   * B3：识别反爬挑战响应（Cloudflare / captcha / JS 验证页）。
   * 命中则返回 true，调用方据此降级（跳过该 URL、不重试），避免无谓的退避浪费。
   */
  private async isBotChallenge(resp: Response): Promise<boolean> {
    // ⚠️ 关键修正（2026-07-25）：`cf-ray` 与 `server: cloudflare` 是 Cloudflare
    // **所有正常响应**的标准头（无论是否正在挑战），绝不能据此判挑战——
    // 否则会误杀 Jackery/EcoFlow 等「挂在 Cloudflare 后面但正常返回 JSON」的站点，
    // 导致它们被冤枉成「0 产品」。唯一可靠的挑战信号是 `cf-mitigated`
    // （Cloudflare 仅在主动质询时下发：challenge/captcha/managed/jschallenge）。
    if (resp.headers.get('cf-mitigated')) return true;
    const status = resp.status;
    if (status === 403 || status === 503) {
      try {
        const text = await resp.clone().text();
        const low = text.toLowerCase();
        if (
          low.includes('just a moment') ||
          low.includes('cf-browser-verification') ||
          low.includes('attention required') ||
          low.includes('enable javascript and cookies to continue') ||
          low.includes('checking your browser')
        ) return true;
      } catch { /* ignore */ }
    }
        return false;
  }

  async fetchWithRetry(
    url: string,
    opts: { method?: string; headers?: Record<string, string>; timeoutMs?: number; redirect?: RequestRedirect; abortCheck?: () => boolean } = {},
    maxRetries = 3,
    timeoutMs = 15000,
  ): Promise<Response | null> {
    const discovery = isDiscoveryScope();
    const headers = {
      'User-Agent': this.userAgent,
      'Accept-Language': this.acceptLanguage,
      Accept: 'application/json, text/html;q=0.9, */*;q=0.8',
      ...discoveryConditionalHeaders(url),
      ...opts.headers,
    };
    let lastErr: unknown = null;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      // #260：取消信号即时中断重试循环（CrawlManager 注入的 abortCheck）
      if (opts.abortCheck?.()) {
        logger.warn('Politeness', `[${new URL(url).host}] 已收到取消信号，停止重试`);
        return null;
      }
      // B1：按域名限速 —— 同 host 请求间隔不低于 minGapMs（不同 host 独立、互不阻塞）
      const host = new URL(url).host;

      // P0：host 级熔断优先于一切重试。冷却窗口内连 DNS 都不再发起，
      // 避免多个探测阶段各自重试把对方 Cloudflare 进一步激怒。
      const cooling = getHostHealth(host);
      if (cooling) {
        logger.warn('Politeness', `[${host}] 冷却中（${cooling.reason}），跳过请求`);
        return null;
      }
      // P1：发现路径命中未过期缓存 → 零网络请求、零预算消耗。
      const fresh = cachedResponse(url);
      if (fresh) return fresh;
      if (!consumeRequestBudget()) {
        logger.warn('Politeness', `[${host}] 本次操作请求预算已耗尽，停止继续请求`);
        return null;
      }

      // P1：共享令牌桶「先预约再等待」——并发任务不会同时落到同一可用点。
      // 发现路径用 robots Crawl-delay（有上限），价格爬取维持 minGapMs。
      const gapMs = await this.effectiveGapMs(url);
      const waitMs = reserveHostSlot(host, gapMs);
      if (waitMs > 0) {
        await PolitenessPolicy.abortableSleep(waitMs, opts.abortCheck);
        if (opts.abortCheck?.()) {
          logger.warn('Politeness', `[${host}] 限速等待期间收到取消信号，停止`);
          return null;
        }
      }
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      let usedProxy = false;
      try {
        const dispatcher = getProxyDispatcher(undefined, host);
        const init: FetchInit = {
          method: opts.method || 'GET',
          headers,
          signal: ctrl.signal,
          redirect: opts.redirect ?? 'follow',
        };
        if (dispatcher) { init.dispatcher = dispatcher; usedProxy = true; }
        const resp = await fetch(url, init);
        clearTimeout(timer);

        // P1：条件请求 304 → 用发现缓存正文合成 200，调用方无需感知。
        // 只有 discovery scope 才发 If-None-Match / If-Modified-Since，价格主链路不会收到 304。
        if (resp.status === 304) {
          const replay = cachedResponseAfter304(url);
          if (replay) {
            markHostSuccess(host, usedProxy ? 'tier2-proxy' : 'tier1-direct');
            logger.info('Politeness', `[${host}] 304 未变更，复用发现缓存正文`);
            return replay;
          }
        }

        // B3：反爬挑战（Cloudflare / captcha / JS 验证页）识别。
        // 2026-12-11 P0：代理自身的挑战按出口不可达处理（立即降级直连）；
        // 目标站的挑战第一次命中即写 host cooldown 并停止，不再 3s+6s 反复撞墙。
        if (await this.isBotChallenge(resp)) {
          resp.text().catch(() => {}); // 消费 body 释放连接
          if (usedProxy) {
            markProxyUnreachable('出口代理返回反爬挑战');
            usedProxy = false; // P2：降级后真实出口是直连，source 必须诚实
            continue;
          }
          const info = markHostLimited(host, 'challenged', parseRetryAfterMs(resp.headers.get('Retry-After')));
          logger.warn('Politeness',
            `[${host}] 命中反爬挑战 → 主机冷却 ${Math.round((info.until - Date.now()) / 1000)}s，停止重试`);
          return null;
        }

        // 429：第一次命中即熔断，尊重站点声明的 Retry-After（有上限）。
        if (resp.status === 429) {
          resp.text().catch(() => {});
          const info = markHostLimited(host, 'rate_limited', parseRetryAfterMs(resp.headers.get('Retry-After')));
          logger.warn('Politeness',
            `[${host}] HTTP 429 → 主机冷却 ${Math.round((info.until - Date.now()) / 1000)}s，停止重试`);
          return null;
        }

        // 503 仍按既有有界退避重试（与限流挑战分开，避免误杀瞬时服务端故障）。
        if (resp.status === 503 && attempt < maxRetries) {
          const waitMs = Math.min(30000, 1000 * Math.pow(2, attempt));
          logger.warn('Politeness',
            `[${host}] 503 → 退避 ${Math.round(waitMs / 1000)}s 后重试 (attempt ${attempt + 1}/${maxRetries})`);
          resp.text().catch(() => {});
          await PolitenessPolicy.abortableSleep(waitMs, opts.abortCheck);
          continue;
        }
        // P2：真实网络 200 = 一次成功取证（缓存命中不刷新 lastSuccessAt）。
        if (resp.ok) markHostSuccess(host, usedProxy ? 'tier2-proxy' : 'tier1-direct');
        // P1：发现证据写入缓存。价格主链路不在 discovery scope，天然不缓存旧价。
        if (discovery && resp.ok) {
          try {
            cacheResponseFromText(url, resp, await resp.clone().text());
          } catch { /* body 读取失败不影响主流程 */ }
        }
        return resp;
      } catch (err) {
        clearTimeout(timer);
        lastErr = err;
        // 代理出口连接级失败 → 标记不可达并**立即直连重试**（不耗退避等待：目标站无辜）。
        // 否则死代理会让非豁免品牌的 robots/sitemap/products.json 全挂，整站 0 产品。
        if (usedProxy && isProxyConnectionError(err)) {
          markProxyUnreachable((err as Error).message);
          usedProxy = false; // P2：降级后真实出口是直连，source 必须诚实
          continue;
        }
        // 重定向循环（站点侧死链）：undici 跟满跳数后抛 fetch failed，cause='redirect count exceeded'。
        // Bluetti 2026-10 实测一批 `/products/*` 302 指向自身（如 bulk-sale-ac60、c10，
        // 7 月尚能爬、如今站内回归），跟满 20 跳才报错。**重试必然再失败**，故立即判死链、
        // 不再消耗 3 轮退避（每条死链原浪费 ~7s 退避 + 20 次无效请求）。
        if (isRedirectLoopError(err)) {
          logger.warn('Politeness', `[${host}] 重定向循环（疑似站点死链），跳过不重试: ${safeLogUrl(url)}`);
          return null;
        }
        if (attempt < maxRetries) {
          const waitMs = Math.min(30000, 1000 * Math.pow(2, attempt));
          logger.warn('Politeness',
            `[${new URL(url).host}] 网络错误: ${(err as Error).message} → ${Math.round(waitMs / 1000)}s 后重试 (attempt ${attempt + 1}/${maxRetries})`);
          await PolitenessPolicy.abortableSleep(waitMs, opts.abortCheck);
        }
      }
    }
    logger.error('Politeness', `[${safeLogUrl(url)}] ${maxRetries} 次重试后仍失败: ${(lastErr as Error)?.message}`);
    return null;
  }

  /* ============ 礼貌延迟计算 ============ */

  /**
   * 计算对指定 URL 的礼貌延迟（毫秒）。
   * 优先级：robots.txt Crawl-delay > 环境变量 CRAWL_DELAY_MS > 默认 3000。
   * @param url 目标 URL（用于读取 host 的 Crawl-delay）
   * @param fallbackMs 兜底延迟（默认读取环境变量）
   */
  async politeDelayMs(url: string, fallbackMs?: number): Promise<number> {
    const cd = await this.getCrawlDelay(url);
    if (cd != null && cd > 0) return cd * 1000; // Crawl-delay 秒 → 毫秒
    return fallbackMs ?? parseInt(process.env.CRAWL_DELAY_MS || '3000', 10);
  }
}

/** 全局单例（全应用共享 robots.txt 缓存） */
let _instance: PolitenessPolicy | null = null;
export function getPolitenessPolicy(): PolitenessPolicy {
  if (!_instance) _instance = new PolitenessPolicy();
  return _instance;
}
