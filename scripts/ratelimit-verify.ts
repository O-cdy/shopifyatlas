/**
 * 实证：HTTP 429 端到端熔断（P3）。
 * 本地 mock 站对 products.json 返回 429 + Retry-After，真实调用
 * SiteDiscoverer.discoverForUrl()，断言：
 *   1) 第一次 429 即停，不对同一 host 反复重试；
 *   2) 冷却期内再接入 → 零网络请求、零预算消耗；
 *   3) 失败不脏落库、不伪装成「非 Shopify」；
 *   4) 验证态为 cooldown。
 * 运行：tsx scripts/ratelimit-verify.ts
 */
import http from 'node:http';
import { once } from 'node:events';
import { resetHostHealth } from '../server/src/crawler/hostHealth.js';
import { __resetProxyMemo } from '../server/src/crawler/proxyConfig.js';
import { SiteDiscoverer } from '../server/src/crawler/SiteDiscoverer.js';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, extra = ''): void {
  if (cond) {
    pass++;
    console.log(`  ✅ ${name}`);
  } else {
    fail++;
    console.log(`  ❌ ${name} ${extra}`);
  }
}

async function main(): Promise<void> {
  let requests = 0;
  let limitedHits = 0;
  const server = http.createServer((req, res) => {
    requests++;
    // robots.txt 单独放行：它不计入「被限流请求」，避免计数误导
    if (req.url && req.url.startsWith('/robots.txt')) {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('User-agent: *\n');
      return;
    }
    limitedHits++;
    res.writeHead(429, {
      'Content-Type': 'application/json',
      'Retry-After': '2',
    });
    res.end('{"error":"rate limited"}');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = (server.address() as { port: number }).port;
  const host = `127.0.0.1:${port}`;
  const url = `http://${host}`;

  // 本地 mock 绝不走出口代理；清空配置避免环境干扰
  delete process.env.CRAWL_PROXY_URL;
  __resetProxyMemo();
  resetHostHealth(host);

  console.log('\n[限流韧性 · 端到端验证]');
  try {
    const disc = new SiteDiscoverer();
    const first = await disc.discoverForUrl(url);

    check('首次 429 → status=rate_limited', first.status === 'rate_limited', `status=${first.status}`);
    check('首次 429 即停：被限流请求只发 1 次', limitedHits === 1, `limitedHits=${limitedHits}`);
    check('预算未撞满即停（≤2 含 robots）', (first.budgetUsed ?? 99) <= 2, `used=${first.budgetUsed}`);
    check('验证态 cooldown', first.verification?.state === 'cooldown', `state=${first.verification?.state}`);
    check('冷却截止时间存在', !!first.cooldownUntil, `cooldownUntil=${first.cooldownUntil}`);
    check('失败不伪装成非 Shopify', first.status !== 'non_shopify', `status=${first.status}`);
    check('失败不脏落库（未创建品牌）', first.brandId === undefined, `brandId=${first.brandId}`);

    const snapshot = requests;
    const second = await disc.discoverForUrl(url);
    check('冷却期二次 → 零新增网络请求', requests === snapshot, `before=${snapshot} after=${requests}`);
    check('冷却期二次 → budgetUsed=0', second.budgetUsed === 0, `used=${second.budgetUsed}`);
    check('冷却期二次 → 仍为 rate_limited', second.status === 'rate_limited', `status=${second.status}`);
  } finally {
    resetHostHealth(host);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  console.log(`\n[结果] ${pass} 通过 / ${fail} 失败`);
  process.exitCode = fail > 0 ? 1 : 0;
}

main().catch((e) => {
  console.error('[ratelimit-verify] 异常:', e);
  process.exitCode = 1;
});
