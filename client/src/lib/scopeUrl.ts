/**
 * scopeUrl · 项目作用域 URL 一等状态（S3）
 * ================================================================================
 * 单一真相源：`?p=<slug>` 决定「当前是否处于项目作用域」。
 *  - 无 p：legacy 全库视图（诚实，不冒充某个项目——S1 实证约束）
 *  - 有效 p：项目作用域；数字 id 只作为输入兼容，自动规范化为 slug
 *  - 非法 p：显式错误，绝不静默回退到全库或第一个项目
 *
 * 与 routeState 的关系：页面导航使用 hash（#/products），项目作用域使用 query（?p=），
 * 两者正交；写入 p 时必须保留 hash，否则会让用户正在看的页面丢失。
 *
 * 本文件只做纯函数 + History 副作用封装，无 React / 无 API 依赖。
 */

export const SCOPE_CHANGE_EVENT = 'ci:scope-change';

/** 从 URL search 读取 p；无 window（SSR/单测）时返回 null */
export function readScopeParam(search?: string): string | null {
  const raw = search ?? (typeof window !== 'undefined' ? window.location.search : '');
  // 防御：调用方可能传入 search + hash 的拼接串；URLSearchParams 会把 # 之后当查询值，
  // 导致 p 被污染成 "slug#/products"。页面 hash 与作用域 query 必须严格正交。
  const query = raw.split('#')[0];
  const p = new URLSearchParams(query).get('p');
  return p?.trim() || null;
}

/** 生成写入 p 后的完整相对 URL，保留现有 pathname / hash / 其他 query */
export function buildScopeUrl(
  p: string | null,
  loc?: { pathname: string; search: string; hash: string },
): string {
  const l = loc ?? (typeof window !== 'undefined'
    ? { pathname: window.location.pathname, search: window.location.search, hash: window.location.hash }
    : { pathname: '/', search: '', hash: '' });
  const params = new URLSearchParams(l.search);
  if (p) params.set('p', p);
  else params.delete('p');
  const qs = params.toString();
  return `${l.pathname || '/'}${qs ? `?${qs}` : ''}${l.hash || ''}`;
}

/**
 * 写入 URL 并通知消费方。
 * - push：用户主动切项目，产生一条可后退的历史记录
 * - replace：规范化 slug / 清除非法 p，不污染历史栈
 */
export function writeScopeParam(p: string | null, mode: 'push' | 'replace' = 'push'): void {
  if (typeof window === 'undefined') return;
  const url = buildScopeUrl(p);
  if (url === `${window.location.pathname}${window.location.search}${window.location.hash}`) return;
  if (mode === 'push') window.history.pushState({ scope: p }, '', url);
  else window.history.replaceState({ scope: p }, '', url);
  window.dispatchEvent(new CustomEvent(SCOPE_CHANGE_EVENT, { detail: { p } }));
}

export interface ScopeResolution {
  /** 命中的项目 id；无 p / 非法 p 均为 null */
  projectId: number | null;
  /** 规范 slug（数字 id 输入时回写为 slug） */
  canonicalSlug: string | null;
  /** p 存在但找不到项目 */
  invalid: boolean;
}

/**
 * 从项目列表解析 URL 作用域。
 * 严格 opt-in：rawP 为空 → 不猜项目（legacy 全库）。
 */
export function resolveProjectScope(
  projects: Array<{ id: number; slug: string }>,
  rawP: string | null | undefined,
): ScopeResolution {
  const raw = (rawP ?? '').trim();
  if (!raw) return { projectId: null, canonicalSlug: null, invalid: false };

  let hit = projects.find(p => p.slug === raw);
  if (!hit && /^\d+$/.test(raw)) hit = projects.find(p => p.id === Number(raw));
  if (!hit) return { projectId: null, canonicalSlug: null, invalid: true };

  return { projectId: hit.id, canonicalSlug: hit.slug, invalid: false };
}

/** localStorage 里的上次项目只在用户显式「返回上次项目」时使用，不再自动生效 */
export function findStoredProjectId(
  projects: Array<{ id: number }>,
  storedId: number | null,
): number | null {
  if (storedId === null) return null;
  return projects.some(p => p.id === storedId) ? storedId : null;
}
