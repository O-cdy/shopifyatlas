import { afterEach, describe, expect, it } from 'vitest';
import {
  __resetProxyMemo,
  getProxyRuntimeStatus,
  markProxyUnreachable,
} from '../proxyConfig.js';

afterEach(() => {
  delete process.env.CRAWL_PROXY_URL;
  delete process.env.CRAWL_PROXY_AUTO_DIRECT;
  __resetProxyMemo();
});

describe('getProxyRuntimeStatus — 运行时出口可观测（P2）', () => {
  it('未配置代理 → none（零配置直连）', () => {
    expect(getProxyRuntimeStatus()).toMatchObject({
      mode: 'none', directRemainingMs: null, safeLabel: null,
    });
  });

  it('配置后 → proxy，safeLabel 脱敏（凭据不回显）', () => {
    process.env.CRAWL_PROXY_URL = 'http://user:secret@proxy.example:8080';
    const s = getProxyRuntimeStatus();
    expect(s.mode).toBe('proxy');
    expect(s.safeLabel).toContain('proxy.example:8080');
    expect(s.safeLabel).not.toContain('secret');
  });

  it('代理不可达 → degraded-direct 且给出复探剩余', () => {
    process.env.CRAWL_PROXY_URL = 'http://proxy.example:8080';
    markProxyUnreachable('单测');
    const s = getProxyRuntimeStatus();
    expect(s.mode).toBe('degraded-direct');
    expect(s.directRemainingMs).toBeGreaterThan(0);
    expect(s.reason).toContain('降级');
  });

  it('Anker 品牌/主机 → bypass（代理 IP 被 Cloudflare 质询）', () => {
    process.env.CRAWL_PROXY_URL = 'http://proxy.example:8080';
    expect(getProxyRuntimeStatus('anker').mode).toBe('bypass');
    expect(getProxyRuntimeStatus(undefined, 'us.ankersolix.com').mode).toBe('bypass');
  });

  it('CRAWL_PROXY_AUTO_DIRECT=0 时不降级（回到硬失败语义）', () => {
    process.env.CRAWL_PROXY_URL = 'http://proxy.example:8080';
    process.env.CRAWL_PROXY_AUTO_DIRECT = '0';
    markProxyUnreachable('单测');
    expect(getProxyRuntimeStatus().mode).toBe('proxy');
  });
});
