import { describe, expect, it, vi } from 'vitest';

const proxyState = vi.hoisted(() => ({ marked: false }));

vi.mock('../proxyConfig.js', async () => {
  const actual = await vi.importActual<typeof import('../proxyConfig.js')>('../proxyConfig.js');
  return {
    ...actual,
    getProxyDispatcher: () => (proxyState.marked ? null : {}),
    markProxyUnreachable: () => { proxyState.marked = true; },
  };
});

import { PolitenessPolicy } from '../PolitenessPolicy.js';

describe('fetchWithRetry — 出口代理自身的反爬挑战', () => {
  it('代理返回 cf-mitigated 时立即降级直连，不消耗目标站挑战退避', async () => {
    proxyState.marked = false;
    const route: string[] = [];
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      route.push((init as { dispatcher?: unknown } | undefined)?.dispatcher ? 'proxy' : 'direct');
      if (route.length === 1) {
        return new Response('blocked', { status: 403, headers: { 'cf-mitigated': 'challenge' } });
      }
      return new Response('{"products":[]}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      const policy = new PolitenessPolicy('test-agent');
      policy.setMinGapMs(200);
      const resp = await policy.fetchWithRetry(
        'https://keychron.example/products.json?limit=1',
        { timeoutMs: 2000 },
        1,
        2000,
      );
      expect(resp?.status).toBe(200);
      expect(route).toEqual(['proxy', 'direct']);
      expect(proxyState.marked).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
