/**
 * 防御纵深 Tier1：无头浏览器指纹中和（零依赖，不引入 puppeteer-extra）。
 * ============================================================================
 * 仅做「让 Puppeteer 看起来更像真实桌面 Chrome」这一件事：
 *   1. launch args（在 BaseCrawler.initialize 注入）`--disable-blink-features=AutomationControlled`；
 *   2. 每页 evaluateOnNewDocument 中和 `navigator.webdriver` 并补全 `window.chrome` 结构。
 * 直接攻击 Cloudflare「无头浏览器被识别」这一根因（ankersolix www 站实证：
 * sitemap 发现 1939 URL 成功，但逐页 Puppeteer DOM 抓取被挑战 → 0 产品）。
 *
 * 与后续阶段正交：
 *   - Tier2（server/stealth 之外）负责 cf_clearance cookie 复用 + DOM 路径挑战识别；
 *   - Tier3 负责挑战感知的有界重试；
 *   本模块只管「指纹」，不碰 cookie、不碰重试语义。
 */
import { Page, HTTPResponse } from 'puppeteer';

/**
 * 真实且完整的桌面 Chrome UA（缺省；可被 CRAWL_USER_AGENT 覆盖）。
 * 不完整的 UA（如缺失 Chrome 版本）本身就会被反爬按指纹标记。
 */
export const STEALTH_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

/**
 * 对单个 Puppeteer 页面施加指纹中和。须在 page.goto 之前调用。
 * 幂等：重复调用无害。
 */
export async function applyStealth(page: Page): Promise<void> {
  await page.setUserAgent(process.env.CRAWL_USER_AGENT || STEALTH_USER_AGENT);
  // 注意：回调内严禁写具名绑定函数（`const fn=()=>{}` / `function fn(){}` /
  // 属性值箭头 `get:()=>{}`）——esbuild(keepNames) 会包成 __name，浏览器上下文
  // 无 __name 定义会抛错（见 #351/#460）。故只用纯对象字面量，不出现任何函数。
  await page.evaluateOnNewDocument(() => {
    try {
      // 用数据属性覆盖原型上的 webdriver 访问器（实例自身属性优先），避免 getter 函数
      Object.defineProperty(navigator, 'webdriver', { value: undefined, configurable: true });
    } catch (e) { /* 某些环境不可重定义，忽略 */ }
    try {
      // 无头浏览器常缺失 window.chrome，补最小结构避免被识别
      if (!(window as any).chrome) (window as any).chrome = { runtime: {} };
    } catch (e) { /* 忽略 */ }
  });
}

/**
 * 判定一次 HTTP 响应是否为 Cloudflare 反爬挑战页。
 * 可靠信号：`cf-mitigated` 头（Cloudflare 仅在主动质询时下发）。
 * 用于 DOM 路径（page.goto 的 HTTPResponse）识别挑战，避免「数据为空」静默跳过。
 */
export function isCfChallengeResponse(resp: HTTPResponse | null): boolean {
  if (!resp) return false;
  if (resp.headers()['cf-mitigated']) return true;
  const s = resp.status();
  // 403/503 单独出现不一定是挑战（可能是真实拒绝），但结合 cf-mitigated 已覆盖；
  // 此处仅作弱信号，供调用方决定是否重试（阶段3）。
  return s === 403 || s === 503;
}
