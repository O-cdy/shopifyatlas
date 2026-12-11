import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cachedResponse,
  cachedResponseAfter304,
  cacheResponseFromText,
  discoveryConditionalHeaders,
  getDiscoveryCacheStats,
  isDiscoveryScope,
  resetDiscoveryCache,
  runWithDiscoveryCache,
} from '../discoveryFetchCache.js';
import { getHostVerification, resetHostHealth } from '../hostHealth.js';

vi.mock('../proxyConfig.js', async () => {
  const actual = await vi.importActual<typeof import('../proxyConfig.js')>('../proxyConfig.js');
  return { ...actual, getProxyDispatcher: () => null };
});

import { PolitenessPolicy } from '../PolitenessPolicy.js';

function stubFetch(handler: (url: string) => Response, robotsBody = 'User-agent: *\n') {
  const mock = vi.fn(async (input: RequestInfo | URL) => {
    const u = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (u.includes('/robots.txt')) return new Response(robotsBody, { status: 200 });
    return handler(u);
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}

beforeEach(() => {
  resetDiscoveryCache();
  resetHostHealth();
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetDiscoveryCache();
  resetHostHealth();
  delete process.env.CRAWL_DISCOVERY_CACHE_TTL_MS;
  delete process.env.CRAWL_DISCOVERY_DELAY_CAP_MS;
});

describe('discoveryFetchCache — 缓存边界', () => {
  it('非 discovery scope 全部 no-op（价格主链路零污染）', () => {
    const url = 'https://price.example/products.json';
    expect(isDiscoveryScope()).toBe(false);
    expect(cachedResponse(url)).toBeNull();
    expect(discoveryConditionalHeaders(url)).toEqual({});
    cacheResponseFromText(url, new Response('[]', { status: 200 }), '[]');
    expect(cachedResponseAfter304(url)).toBeNull();
    expect(getDiscoveryCacheStats().size).toBe(0);
  });

  it('scope 内先存后取：命中合成 200，正文与 etag 保持', async () => {
    const url = 'https://cache.example/';
    await runWithDiscoveryCache(async () => {
      expect(isDiscoveryScope()).toBe(true);
      expect(cachedResponse(url)).toBeNull();
      cacheResponseFromText(
        url,
        new Response('HELLO', { status: 200, headers: { etag: '"v1"', 'content-type': 'text/html' } }),
        'HELLO',
      );
      const hit = cachedResponse(url)!;
      expect(hit.status).toBe(200);
      expect(await hit.text()).toBe('HELLO');
      expect(hit.headers.get('x-discovery-cache')).toBe('hit');
      expect(hit.headers.get('etag')).toBe('"v1"');
      expect(getDiscoveryCacheStats()).toMatchObject({ hits: 1, misses: 1, stores: 1, size: 1 });
    });
  });

  it('条件头取自已存 etag / last-modified', async () => {
    const url = 'https://cond.example/';
    await runWithDiscoveryCache(async () => {
      cacheResponseFromText(url, new Response('x', {
        status: 200,
        headers: { etag: '"e9"', 'last-modified': 'Wed, 21 Oct 2015 07:28:00 GMT' },
      }), 'x');
      expect(discoveryConditionalHeaders(url)).toEqual({
        'If-None-Match': '"e9"',
        'If-Modified-Since': 'Wed, 21 Oct 2015 07:28:00 GMT',
      });
    });
  });

  it('304 用缓存正文合成 200 并刷新 TTL', async () => {
    process.env.CRAWL_DISCOVERY_CACHE_TTL_MS = '30000';
    const url = 'https://reval.example/';
    await runWithDiscoveryCache(async () => {
      cacheResponseFromText(url, new Response('BODY', { status: 200 }), 'BODY');
      const replay = cachedResponseAfter304(url)!;
      expect(replay.status).toBe(200);
      expect(await replay.text()).toBe('BODY');
      expect(replay.headers.get('x-discovery-cache')).toBe('revalidated');
      expect(getDiscoveryCacheStats().revalidated).toBe(1);
    });
  });

  it('TTL=0 立即过期，不返回旧缓存但保留正文供 304 再验证', async () => {
    process.env.CRAWL_DISCOVERY_CACHE_TTL_MS = '0';
    const url = 'https://ttl.example/';
    await runWithDiscoveryCache(async () => {
      cacheResponseFromText(url, new Response('OLD', { status: 200 }), 'OLD');
      expect(cachedResponse(url)).toBeNull();
      // 过期条目不立即删除：304 再验证需要它；仅超过 24h 硬上限才淘汰。
      expect(getDiscoveryCacheStats().size).toBe(1);
    });
  });
});

describe('PolitenessPolicy + 发现缓存端到端', () => {
  it('scope 内 200 写缓存，第二次同 URL 零网络请求', async () => {
    let productHits = 0;
    stubFetch(() => {
      productHits += 1;
      return new Response('{"products":[]}', {
        status: 200,
        headers: { etag: '"v1"', 'content-type': 'application/json' },
      });
    });
    const policy = new PolitenessPolicy('test-agent');
    policy.setMinGapMs(200);
    const url = 'https://e2e-cache.example/products.json?limit=1';

    await runWithDiscoveryCache(() => policy.fetchWithRetry(url, { timeoutMs: 1000 }, 0, 1000));
    const firstMark = getHostVerification('e2e-cache.example').lastSuccessMs;
    await runWithDiscoveryCache(() => policy.fetchWithRetry(url, { timeoutMs: 1000 }, 0, 1000));

    expect(productHits).toBe(1);
    expect(getDiscoveryCacheStats().hits).toBe(1);
    // P2：缓存命中是零网络，不能刷新「最近成功取证时刻」
    expect(getHostVerification('e2e-cache.example').lastSuccessMs).toBe(firstMark);
  });

  it('过期后条件请求收到 304 时返回合成 200，正文来自保留的 stale 条目', async () => {
    process.env.CRAWL_DISCOVERY_CACHE_TTL_MS = '0'; // 立即过期 → 必须走条件请求路径
    let n = 0;
    stubFetch(() => {
      n += 1;
      return n === 1
        ? new Response('CACHED', { status: 200, headers: { etag: '"e1"' } })
        : new Response(null, { status: 304 }); // 304 不允许带 body（undici 构造器约束）
    });
    const policy = new PolitenessPolicy('test-agent');
    policy.setMinGapMs(200);
    const url = 'https://e2e-304.example/products.json?limit=1';

    const first = await runWithDiscoveryCache(() => policy.fetchWithRetry(url, { timeoutMs: 1000 }, 0, 1000));
    const second = await runWithDiscoveryCache(() => policy.fetchWithRetry(url, { timeoutMs: 1000 }, 0, 1000));

    expect(first?.status).toBe(200);
    expect(await first!.text()).toBe('CACHED');
    expect(second?.status).toBe(200);
    expect(await second!.text()).toBe('CACHED');
    expect(second?.headers.get('x-discovery-cache')).toBe('revalidated');
    expect(getDiscoveryCacheStats().revalidated).toBe(1);
  });

  it('非 discovery scope 两次请求都真实发出（价格链路不缓存）', async () => {
    let n = 0;
    stubFetch(() => { n += 1; return new Response('[]', { status: 200 }); });
    const policy = new PolitenessPolicy('test-agent');
    policy.setMinGapMs(200);
    const url = 'https://e2e-nocache.example/products.json';

    await policy.fetchWithRetry(url, { timeoutMs: 1000 }, 0, 1000);
    await policy.fetchWithRetry(url, { timeoutMs: 1000 }, 0, 1000);

    expect(n).toBe(2);
    expect(getDiscoveryCacheStats().stores).toBe(0);
    // P2：真实网络 200 记录取证时间与出口层级（直连 mock）
    expect(getHostVerification('e2e-nocache.example').source).toBe('tier1-direct');
    expect(getHostVerification('e2e-nocache.example').state).toBe('fresh');
  });

  it('robots Crawl-delay 受 CRAWL_DISCOVERY_DELAY_CAP_MS 上限约束', async () => {
    process.env.CRAWL_DISCOVERY_DELAY_CAP_MS = '300';
    stubFetch(() => new Response('{"products":[]}', { status: 200 }), 'User-agent: *\nCrawl-delay: 120\n');
    const policy = new PolitenessPolicy('test-agent');
    const url = 'https://e2e-delay.example/products.json?limit=1';

    const started = Date.now();
    await runWithDiscoveryCache(() => policy.fetchWithRetry(url, { timeoutMs: 1000 }, 0, 1000));
    const elapsed = Date.now() - started;

    expect(await policy.getCrawlDelay(url)).toBe(120);
    expect(elapsed).toBeLessThan(3000); // 未 cap 时会等待 120s，测试早已超时
  });
});
