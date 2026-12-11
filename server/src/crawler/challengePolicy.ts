/**
 * 防御纵深 Tier1c：反爬挑战「感知 + 有界重试」策略（零依赖）。
 * ============================================================================
 * 前两阶段解决「不被挑战」（Tier1a 指纹中和）与「过一次就复用」（Tier1b cf_clearance）；
 * 本阶段解决**已经被挑战之后怎么办**——此前两条路径都是「静默/直接跳过」：
 *   - `PolitenessPolicy.fetchWithRetry`：`isBotChallenge → return null`（0 次重试）；
 *   - `BaseCrawler.crawlProductDetail`：`isCfChallengeResponse → warn + return null`。
 * Cloudflare 的 managed/JS 挑战多为**瞬时**（同一 IP 稍后放行；且真实浏览器内
 * 交互式挑战会在数秒内自解并跳转到真实内容）。一次挑战即永久放弃该 URL，
 * 在 1939 个 URL 的站点上等价于整站 0 产品（ankersolix www 实测）。
 *
 * 本模块只提供**策略与等待原语**，不持有状态、不决定调用点语义：
 *   - `getChallengeRetryConfig()` 统一配额（env 可调，硬上界防止无限重试）；
 *   - `challengeBackoffMs()` 指数退避（带封顶）；
 *   - `isChallengeDom()` / `waitForChallengeResolution()` 浏览器侧挑战自解等待。
 *
 * 与前阶段正交：不碰指纹（stealth.ts）、不碰 cookie 缓存（BaseCrawler.cfCookies）。
 */
import { Page } from 'puppeteer';

export interface ChallengeRetryConfig {
  /** 挑战专用重试次数上界（不含首次请求） */
  maxRetries: number;
  /** 首次退避基数（毫秒），按 2^n 增长并封顶 */
  backoffMs: number;
  /** 浏览器内等待挑战自解的最长时间（毫秒） */
  waitMs: number;
}

/** 退避封顶：任何单次等待都不超过此值，防止一个 URL 拖垮整轮爬取 */
export const CHALLENGE_BACKOFF_CAP_MS = 20000;

function clampInt(raw: string | undefined, dflt: number, min: number, max: number): number {
  // ⚠️ `Number('')` / `Number('  ')` === 0（不是 NaN）——.env 里写 `CRAWL_CHALLENGE_RETRIES=`
  // 这种空值会被静默解析成 0，等于悄悄关掉重试 / 把退避压到下界。必须先判空。
  if (raw === undefined || raw.trim() === '') return dflt;
  const n = Number(raw);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

/**
 * 读取挑战重试配额。全部有**硬上界**——env 配错也不会导致无限重试。
 *   CRAWL_CHALLENGE_RETRIES      默认 2，范围 0..5（设 0 即回到旧的「直接跳过」行为）
 *   CRAWL_CHALLENGE_BACKOFF_MS   默认 3000，范围 500..30000
 *   CRAWL_CHALLENGE_WAIT_MS      默认 8000，范围 1000..30000
 */
export function getChallengeRetryConfig(): ChallengeRetryConfig {
  return {
    maxRetries: clampInt(process.env.CRAWL_CHALLENGE_RETRIES, 2, 0, 5),
    backoffMs: clampInt(process.env.CRAWL_CHALLENGE_BACKOFF_MS, 3000, 500, 30000),
    waitMs: clampInt(process.env.CRAWL_CHALLENGE_WAIT_MS, 8000, 1000, 30000),
  };
}

/** 第 attempt 次（0 基）挑战重试前的退避时长，指数增长并封顶。 */
export function challengeBackoffMs(attempt: number, baseMs: number): number {
  const a = Math.max(0, Math.trunc(attempt));
  return Math.min(CHALLENGE_BACKOFF_CAP_MS, baseMs * Math.pow(2, a));
}

/** 可被取消信号打断的等待（250ms 粒度）。 */
export function abortableSleep(ms: number, abortCheck?: () => boolean): Promise<void> {
  if (!ms || ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    let elapsed = 0;
    const step = 250;
    const tick = () => {
      if (abortCheck?.()) return resolve();
      elapsed += step;
      if (elapsed >= ms) return resolve();
      setTimeout(tick, step);
    };
    setTimeout(tick, step);
  });
}

/**
 * 浏览器侧判定：当前 DOM 是否仍停在 Cloudflare 挑战页。
 * 注意：回调内**不得出现具名绑定函数**（esbuild keepNames 会包 `__name`，
 * 浏览器上下文无该 helper → 抛错；见 #351/#460，gate 的 evaluate-inject 守卫常驻）。
 */
export async function isChallengeDom(page: Page): Promise<boolean> {
  try {
    return await page.evaluate(() => {
      const title = (document.title || '').toLowerCase();
      const titleHit =
        title.includes('just a moment') ||
        title.includes('attention required') ||
        title.includes('checking your browser');
      const domHit = !!document.querySelector(
        '#challenge-running, #cf-challenge-running, #challenge-form, #cf-please-wait, [data-translate="checking_browser"]',
      );
      return titleHit || domHit;
    });
  } catch {
    // 页面正在导航/已关闭时 evaluate 会抛错，此时不做挑战判定
    return false;
  }
}

/**
 * 等待浏览器内的挑战自解（真实 Chrome 会执行 CF 的 JS 并自动跳转到真实内容）。
 * 轮询而非 `waitForFunction`，避免再引入一处需序列化注入的回调。
 * @returns true = 挑战已消失（可继续解析）；false = 超时仍在挑战页
 */
export async function waitForChallengeResolution(
  page: Page,
  timeoutMs: number,
  abortCheck?: () => boolean,
): Promise<boolean> {
  const deadline = Date.now() + Math.max(0, timeoutMs);
  const step = 500;
  // 先判一次：若本来就不在挑战页，立即返回
  if (!(await isChallengeDom(page))) return true;
  while (Date.now() < deadline) {
    if (abortCheck?.()) return false;
    await abortableSleep(step, abortCheck);
    if (!(await isChallengeDom(page))) return true;
  }
  return false;
}
