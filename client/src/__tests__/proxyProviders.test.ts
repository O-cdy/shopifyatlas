import { describe, it, expect } from 'vitest';
import {
  buildProxyUrl,
  listProxyProviders,
  getProxyProvider,
  PROXY_PROVIDERS,
  PROXY_ENV_KEY,
} from '@cia/shared';

describe('proxyProviders (傻瓜式代理服务商注册表)', () => {
  it('scraperapi 编译出可直喂 proxyConfig 的 raw URL（反向代理模式）', () => {
    const url = buildProxyUrl('scraperapi', 'my-secret-key');
    expect(url).toBe('http://scraperapi:my-secret-key@proxy-server.scraperapi.com:8001');
  });

  it('编译出的 URL 与 proxyConfig 约定的 env 键一致', () => {
    expect(PROXY_ENV_KEY).toBe('CRAWL_PROXY_URL');
  });

  it('listProxyProviders 含 scraperapi 且为脱敏元数据（无 build 函数）', () => {
    const list = listProxyProviders();
    const sa = list.find((p) => p.id === 'scraperapi');
    expect(sa).toBeTruthy();
    expect(sa?.label).toBe('ScraperAPI');
    expect(sa?.freeTier).toContain('免费');
    // 元数据不应泄露编译函数
    expect(sa).not.toHaveProperty('build');
  });

  it('getProxyProvider 可按 id 取到含 build 的预设', () => {
    const p = getProxyProvider('scraperapi');
    expect(p).toBeDefined();
    expect(typeof p?.build).toBe('function');
  });

  it('注册表当前至少包含 scraperapi 一项', () => {
    expect(PROXY_PROVIDERS.some((p) => p.id === 'scraperapi')).toBe(true);
  });

  it('空密钥抛错（含纯空白）', () => {
    expect(() => buildProxyUrl('scraperapi', '')).toThrow();
    expect(() => buildProxyUrl('scraperapi', '   ')).toThrow();
  });

  it('未知服务商抛错', () => {
    expect(() => buildProxyUrl('does-not-exist', 'k')).toThrow(/未知/);
  });
});
