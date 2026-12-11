import { afterEach, describe, expect, it, vi } from 'vitest';
import { getHostHealth, resetHostHealth } from '../hostHealth.js';

vi.mock('../proxyConfig.js', async () => {
  const actual = await vi.importActual<typeof import('../proxyConfig.js')>('../proxyConfig.js');
  return { ...actual, getProxyDispatcher: () => null };
});

import { PolitenessPolicy } from '../PolitenessPolicy.js';

afterEach(() => {
  resetHostHealth();
  vi.unstubAllGlobals();
});

describe('fetchWithRetry — P0 首次限流即熔断', () => {
  it('HTTP 429 不再重试，后续请求直接短路', async () => {
    const fetchMock = vi.fn(async () => new Response('', {
      status: 429,
      headers: { 'Retry-After': '1' },
    }));
    vi.stubGlobal('fetch', fetchMock);
    const policy = new PolitenessPolicy('test-agent');
    policy.setMinGapMs(200);
    const url = 'https://ratelimit.example/products.json';

    expect(await policy.fetchWithRetry(url, { timeoutMs: 1000 }, 2, 1000)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getHostHealth('ratelimit.example')?.reason).toBe('rate_limited');

    expect(await policy.fetchWithRetry(url, { timeoutMs: 1000 }, 2, 1000)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1); // 冷却期内不再发请求
  });

  it('Cloudflare 挑战第一次命中即写 challenged 冷却', async () => {
    const fetchMock = vi.fn(async () => new Response('blocked', {
      status: 403,
      headers: { 'cf-mitigated': 'challenge' },
    }));
    vi.stubGlobal('fetch', fetchMock);
    const policy = new PolitenessPolicy('test-agent');
    policy.setMinGapMs(200);

    expect(await policy.fetchWithRetry('https://challenged.example/', { timeoutMs: 1000 }, 2, 1000)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getHostHealth('challenged.example')?.reason).toBe('challenged');
  });
});
