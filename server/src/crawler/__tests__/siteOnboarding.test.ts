import { beforeEach, describe, expect, it, vi } from 'vitest';

const fetched: string[] = [];

vi.mock('../PolitenessPolicy.js', () => ({
  getPolitenessPolicy: () => ({
    fetchWithRetry: async (url: string) => {
      fetched.push(url);
      if (/products\.json\?limit=1/.test(url)) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          json: async () => ({ products: [] }),
        };
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'text/html' },
        text: async () => '<html><link rel="stylesheet" href="/cdn.shopify.com/x.css"></html>',
      };
    },
  }),
}));

import { buildDiscoveryCandidates, SiteDiscoverer } from '../SiteDiscoverer.js';
import { probeCapabilities } from '../siteProbe.js';
import { markHostLimited, resetHostHealth } from '../hostHealth.js';

beforeEach(() => {
  fetched.length = 0;
  resetHostHealth();
});

describe('buildDiscoveryCandidates — 未知品牌只信官方证据', () => {
  it('无官方链接时只生成用户给出的主站，不猜测通用子域', () => {
    const c = buildDiscoveryCandidates('https://keychron.com', null);
    expect(c.size).toBe(1);
    expect([...c.values()][0]).toMatchObject({
      url: 'https://keychron.com',
      isPrimary: true,
    });
    expect([...c.keys()].some(k => k.includes('us.keychron.com'))).toBe(false);
  });

  it('官方首页自声明的区域链接保留，通用猜测子域仍不生成', () => {
    const html = `
      <a href="https://keychron.co.jp/">日本語</a>
      <a href="https://keychron.de">Deutschland</a>
      <a href="https://sg.keychron.com">Singapore</a>
      <a href="https://launcher.keychron.com">Launcher</a>
      <a href="https://help-center.keychron.com/en-us">Help</a>
      <a href="https://www.keychron.com/pages/contact">Contact</a>
    `;
    const c = buildDiscoveryCandidates('https://keychron.com', html);
    const urls = [...c.values()].map(x => x.url);
    expect(urls).toContain('https://keychron.com');
    expect(urls).toContain('https://keychron.co.jp');
    expect(urls).toContain('https://keychron.de');
    expect(urls).toContain('https://sg.keychron.com');
    expect(urls.some(u => u.startsWith('https://us.keychron.com'))).toBe(false);
    expect(urls).not.toContain('https://launcher.keychron.com');
    expect(urls).not.toContain('https://help-center.keychron.com/en-us');
  });

  it('已知品牌保持完整区域候选（含官方子域与路径）', () => {
    const c = buildDiscoveryCandidates('https://jackery.com', null);
    const urls = [...c.values()].map(x => x.url);
    expect(urls.length).toBeGreaterThan(20);
    expect(urls).toContain('https://us.jackery.com');
    expect(urls).toContain('https://jackery.com/fr');
  });

  it('已知品牌用国家子域输入也命中同一份配置', () => {
    const c = buildDiscoveryCandidates('https://us.jackery.com', null);
    expect([...c.values()].map(x => x.url)).toContain('https://de.jackery.com');
  });
});

describe('probeCapabilities quick — 站点接入只做 Shopify 闸门', () => {
  it('quick 模式不请求 blogs / sitemap / cart', async () => {
    fetched.length = 0;
    const caps = await probeCapabilities('https://keychron.com', { quick: true });
    expect(caps.platform).toBe('shopify');
    expect(caps.productStrategy).toBe('ShopifyJSON');
    expect(caps.blogStrategy).toBe('none');
    expect(caps.cartAvailable).toBe(false);
    expect(fetched.some(u => /blogs|sitemap|cart\.js/.test(u))).toBe(false);
    // products.json 已是充分证据：连可能被 429 挑战的首页都不该请求
    expect(fetched.every(u => u.includes('/products.json'))).toBe(true);
  });

  it('host 冷却期内 discoverForUrl 直接返回 rate_limited，不再发请求', async () => {
    markHostLimited('keychron.com', 'rate_limited', 3000);
    const result = await new SiteDiscoverer().discoverForUrl('https://keychron.com');
    expect(result.ok).toBe(false);
    expect(result.status).toBe('rate_limited');
    expect(result.reason).toContain('限流');
    expect(fetched).toHaveLength(0);
    expect(result.budgetUsed).toBe(0);
  });
});
