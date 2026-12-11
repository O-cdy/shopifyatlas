import { describe, it, expect } from 'vitest';
import {
  isProxyBypass,
  getProxyDispatcher,
  proxyLaunchArgs,
  isProxyAutoDirectEnabled,
  markProxyUnreachable,
  isProxyUnreachable,
  isProxyConnectionError,
  __resetProxyMemo,
} from '../proxyConfig.js';

// #550 后续：Anker 直连绕过出口代理（ScraperAPI 数据中心 IP 被 Anker Cloudflare 质询，直连可达）。

describe('proxy bypass (Anker direct)', () => {
  it('品牌级：Anker 绕过，其他品牌不绕过', () => {
    expect(isProxyBypass('anker')).toBe(true);
    expect(isProxyBypass('Anker')).toBe(true);
    expect(isProxyBypass('bluetti')).toBe(false);
    expect(isProxyBypass('jackery')).toBe(false);
  });

  it('主机级：ankersolix 任意跨国子域绕过', () => {
    expect(isProxyBypass(undefined, 'www.ankersolix.com')).toBe(true);
    expect(isProxyBypass(undefined, 'ankersolix.de')).toBe(true);
    expect(isProxyBypass(undefined, 'ankersolix.co.uk')).toBe(true);
    expect(isProxyBypass(undefined, 'ankersolix.jp')).toBe(true);
    expect(isProxyBypass(undefined, 'www.bluetti.com')).toBe(false);
  });

  it('即便配置了 CRAWL_PROXY_URL，Anker 的 dispatcher 仍返回 null（直连）', () => {
    const prev = process.env.CRAWL_PROXY_URL;
    process.env.CRAWL_PROXY_URL = 'http://u:p@proxy.example.com:8001';
    __resetProxyMemo();
    try {
      expect(getProxyDispatcher('anker')).toBeNull();
      expect(getProxyDispatcher(undefined, 'ankersolix.com')).toBeNull();
      // 非 Anker 仍走代理
      expect(getProxyDispatcher('bluetti')).not.toBeNull();
    } finally {
      __resetProxyMemo();
      if (prev === undefined) delete process.env.CRAWL_PROXY_URL;
      else process.env.CRAWL_PROXY_URL = prev;
    }
  });
});

// 2026-10-20：代理出口在本环境 100% 不可达（status 000）但只有 Anker 在豁免名单，
// Bluetti/Jackery/EcoFlow 被强制走死代理 → robots/sitemap/products.json 全 fetch failed、
// 浏览器 ERR_CERT_AUTHORITY_INVALID → 整站 0 产品、任务失败。故增加「不可达自动降级直连」。

describe('proxy unreachable → auto direct (Tier2→Tier1)', () => {
  const PROXY = 'http://u:p@proxy.example.com:8001';
  function withProxy<T>(fn: () => T): T {
    const prev = process.env.CRAWL_PROXY_URL;
    const prevAd = process.env.CRAWL_PROXY_AUTO_DIRECT;
    process.env.CRAWL_PROXY_URL = PROXY;
    delete process.env.CRAWL_PROXY_AUTO_DIRECT;
    __resetProxyMemo();
    try { return fn(); } finally {
      __resetProxyMemo();
      if (prev === undefined) delete process.env.CRAWL_PROXY_URL; else process.env.CRAWL_PROXY_URL = prev;
      if (prevAd === undefined) delete process.env.CRAWL_PROXY_AUTO_DIRECT; else process.env.CRAWL_PROXY_AUTO_DIRECT = prevAd;
    }
  }

  it('连接级错误识别：fetch failed/ECONNREFUSED/ENOTFOUND 算，AbortError（自设超时）不算', () => {
    expect(isProxyConnectionError(new TypeError('fetch failed'))).toBe(true);
    expect(isProxyConnectionError(new Error('connect ECONNREFUSED 1.2.3.4:8001'))).toBe(true);
    expect(isProxyConnectionError(new Error('getaddrinfo ENOTFOUND proxy.example.com'))).toBe(true);
    expect(isProxyConnectionError(new Error('socket hang up'))).toBe(true);
    // 我们自己的 AbortController 超时：目标站可能只是慢，不能据此判代理死
    const ab = new Error('The operation was aborted'); ab.name = 'AbortError';
    expect(isProxyConnectionError(ab)).toBe(false);
    expect(isProxyConnectionError(new Error('unexpected server response'))).toBe(false);
    expect(isProxyConnectionError(null)).toBe(false);
  });

  it('标记不可达后：非豁免品牌的 dispatcher 与浏览器启动参数都降级为直连', () => {
    withProxy(() => {
      expect(getProxyDispatcher('bluetti')).not.toBeNull();      // 未降级前走代理
      markProxyUnreachable('fetch failed');
      expect(isProxyUnreachable()).toBe(true);
      expect(getProxyDispatcher('bluetti')).toBeNull();          // 降级直连
      expect(getProxyDispatcher('ecoflow')).toBeNull();
      expect(proxyLaunchArgs()).toEqual([]);                     // 浏览器也不再带 --proxy-server
      // Anker 本来就直连，不受影响
      expect(getProxyDispatcher('anker')).toBeNull();
    });
  });

  it('未配置代理时 isProxyUnreachable 无副作用（no-op 语义保持）', () => {
    const prev = process.env.CRAWL_PROXY_URL;
    delete process.env.CRAWL_PROXY_URL;
    __resetProxyMemo();
    try {
      markProxyUnreachable('fetch failed');
      expect(getProxyDispatcher('bluetti')).toBeNull();
    } finally {
      __resetProxyMemo();
      if (prev !== undefined) process.env.CRAWL_PROXY_URL = prev;
    }
  });

  it('CRAWL_PROXY_AUTO_DIRECT=0 时关闭降级（回到改造前硬失败行为）', () => {
    withProxy(() => {
      process.env.CRAWL_PROXY_AUTO_DIRECT = '0';
      expect(isProxyAutoDirectEnabled()).toBe(false);
      markProxyUnreachable('fetch failed');
      expect(isProxyUnreachable()).toBe(false);
      expect(getProxyDispatcher('bluetti')).not.toBeNull();     // 仍强制走代理
    });
  });
});
