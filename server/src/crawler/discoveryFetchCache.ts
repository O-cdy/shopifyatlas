/**
 * 仅用于「站点发现 / 能力探测」的响应缓存（P1）。
 *
 * 边界很重要：价格爬取主链路**不进入**此作用域，绝不让 ETag 缓存把旧价格
 * 悄悄喂给 products / price_history / 快照。这里缓存的是首页、sitemap、
 * blogs.json、products.json?limit=1 这类 discovery 证据，不是商品真相。
 */
import { AsyncLocalStorage } from 'node:async_hooks';

interface CacheEntry {
  body: string;
  etag: string | null;
  lastModified: string | null;
  contentType: string;
  storedAt: number;
  expiresAt: number;
}

export interface DiscoveryCacheStats {
  hits: number;
  misses: number;
  stores: number;
  revalidated: number;
  size: number;
}

/** 过期条目保留窗口：TTL 到期后仍需正文来应答 304「未变更」，超时才真正淘汰。 */
const STALE_GRACE_MS = 24 * 60 * 60_000;

const store = new Map<string, CacheEntry>();
const scope = new AsyncLocalStorage<boolean>();
const stats: DiscoveryCacheStats = { hits: 0, misses: 0, stores: 0, revalidated: 0, size: 0 };

function ttlMs(): number {
  const n = parseInt(process.env.CRAWL_DISCOVERY_CACHE_TTL_MS || '', 10);
  if (!Number.isFinite(n)) return 15 * 60_000;
  return Math.min(60 * 60_000, Math.max(0, n));
}

function maxBodyChars(): number {
  const n = parseInt(process.env.CRAWL_DISCOVERY_CACHE_MAX_BODY_CHARS || '', 10);
  return Number.isFinite(n) ? Math.min(20_000_000, Math.max(1000, n)) : 5_000_000;
}

export function runWithDiscoveryCache<T>(fn: () => Promise<T>): Promise<T> {
  return scope.run(true, fn);
}

export function isDiscoveryScope(): boolean {
  return scope.getStore() === true;
}

function headersFor(entry: CacheEntry): Record<string, string> {
  const h: Record<string, string> = { 'content-type': entry.contentType || 'text/plain' };
  if (entry.etag) h.etag = entry.etag;
  if (entry.lastModified) h['last-modified'] = entry.lastModified;
  return h;
}

/** 命中未过期缓存时直接返回合成 200；不消耗网络请求与请求预算。 */
export function cachedResponse(url: string): Response | null {
  if (!isDiscoveryScope()) return null;
  const entry = store.get(url);
  if (!entry) { stats.misses += 1; return null; }
  if (entry.expiresAt <= Date.now()) {
    // 过期条目保留：它正是条件请求收到 304 时用来合成 200 的正文。
    // 只有超过硬上限才淘汰，避免无限囤积。
    if (entry.expiresAt + STALE_GRACE_MS <= Date.now()) {
      store.delete(url);
      stats.size = store.size;
    }
    stats.misses += 1;
    return null;
  }
  stats.hits += 1;
  const headers = headersFor(entry);
  headers['x-discovery-cache'] = 'hit';
  return new Response(entry.body, { status: 200, headers });
}

/** 缓存缺失/过期时输出条件请求头；每次 fetchWithRetry 只调用一次。 */
export function discoveryConditionalHeaders(url: string): Record<string, string> {
  if (!isDiscoveryScope()) return {};
  const entry = store.get(url);
  const out: Record<string, string> = {};
  if (entry?.etag) out['If-None-Match'] = entry.etag;
  if (entry?.lastModified) out['If-Modified-Since'] = entry.lastModified;
  return out;
}

export function cacheResponseFromText(url: string, resp: Response, body: string): void {
  if (!isDiscoveryScope() || resp.status !== 200) return;
  if (body.length > maxBodyChars()) return;
  const entry: CacheEntry = {
    body,
    etag: resp.headers.get('etag'),
    lastModified: resp.headers.get('last-modified'),
    contentType: resp.headers.get('content-type') || 'text/plain',
    storedAt: Date.now(),
    expiresAt: Date.now() + ttlMs(),
  };
  store.set(url, entry);
  stats.stores += 1;
  stats.size = store.size;
}

/** 服务端 304：用缓存正文合成 200，调用方无需感知条件请求。 */
export function cachedResponseAfter304(url: string): Response | null {
  if (!isDiscoveryScope()) return null;
  const entry = store.get(url);
  if (!entry) return null;
  if (entry.expiresAt + STALE_GRACE_MS <= Date.now()) {
    store.delete(url);
    stats.size = store.size;
    return null;
  }
  entry.expiresAt = Date.now() + ttlMs();
  stats.revalidated += 1;
  const headers = headersFor(entry);
  headers['x-discovery-cache'] = 'revalidated';
  return new Response(entry.body, { status: 200, headers });
}

export function getDiscoveryCacheStats(): DiscoveryCacheStats {
  return { ...stats, size: store.size };
}

/** 仅供测试；生产无需清空。 */
export function resetDiscoveryCache(): void {
  store.clear();
  stats.hits = 0;
  stats.misses = 0;
  stats.stores = 0;
  stats.revalidated = 0;
  stats.size = 0;
}
