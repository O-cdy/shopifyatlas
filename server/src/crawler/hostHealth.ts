/**
 * 主机级健康状态 + 单次操作请求预算（P0 限流韧性）。
 *
 * 第一性：429 / Cloudflare 挑战是「该 host 在当前时间窗内不欢迎我们」的事实，
 * 不是某个 URL 的偶发错误。第一次命中就应停止对该 host 的所有请求，
 * 并把 Retry-After / 有界 cooldown 作为单一状态源共享给所有抓取路径。
 */
import { AsyncLocalStorage } from 'node:async_hooks';

export type HostHealthReason = 'rate_limited' | 'challenged';

export interface HostHealthInfo {
  reason: HostHealthReason;
  /** 冷却截止时间戳（ms） */
  until: number;
  /** 站点明确声明的 Retry-After（ms）；null 表示站点未声明，走本地上限 */
  retryAfterMs: number | null;
}

const DEFAULT_COOLDOWN_MS = 15 * 60_000;
const MIN_COOLDOWN_MS = 1_000;

function cooldownCap(): number {
  const n = parseInt(process.env.CRAWL_HOST_COOLDOWN_MS || '', 10);
  if (!Number.isFinite(n)) return DEFAULT_COOLDOWN_MS;
  return Math.min(DEFAULT_COOLDOWN_MS, Math.max(MIN_COOLDOWN_MS, n));
}

/** 解析 Retry-After：数字秒或 HTTP-date；超出本地上限时截断。 */
export function parseRetryAfterMs(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const seconds = Number(raw.trim());
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(cooldownCap(), Math.max(MIN_COOLDOWN_MS, Math.round(seconds * 1000)));
  }
  const date = Date.parse(raw);
  if (!Number.isNaN(date)) {
    return Math.min(cooldownCap(), Math.max(MIN_COOLDOWN_MS, date - Date.now()));
  }
  return null;
}

const health = new Map<string, HostHealthInfo>();

function live(host: string): HostHealthInfo | null {
  const entry = health.get(host);
  if (!entry) return null;
  if (entry.until <= Date.now()) {
    health.delete(host);
    return null;
  }
  return entry;
}

export function getHostHealth(host: string): HostHealthInfo | null {
  return live(host);
}

export function isHostCoolingDown(host: string): boolean {
  return live(host) !== null;
}

export function markHostLimited(
  host: string,
  reason: HostHealthReason,
  retryAfterMs?: number | null,
): HostHealthInfo {
  const declared = retryAfterMs ?? null;
  const waitMs = declared ?? cooldownCap();
  const entry: HostHealthInfo = {
    reason,
    until: Date.now() + waitMs,
    retryAfterMs: declared,
  };
  health.set(host, entry);
  return entry;
}

export function remainingCooldownMs(host: string): number {
  const entry = live(host);
  return entry ? Math.max(0, entry.until - Date.now()) : 0;
}

/* ============================================================
 * 主机验证状态（P2）
 * 第一性：cooldown 只说明「现在不能问」，不代表已有数据错了；
 * 但也不能让旧证据看起来像刚验证过。状态必须诚实。
 * ============================================================ */
export type HostVerificationState = 'fresh' | 'stale' | 'cooldown';
/** 数据源阶梯：Tier1=直连，Tier2=出口代理；unknown=尚无成功取证。 */
export type DataSourceTier = 'tier1-direct' | 'tier2-proxy' | 'unknown';

export interface HostVerification {
  state: HostVerificationState;
  /** 最近一次真实网络成功取证的时刻（缓存命中不刷新） */
  lastSuccessMs: number | null;
  ageMs: number | null;
  cooldownUntil: string | null;
  reason: HostHealthReason | null;
  source: DataSourceTier;
}

interface SuccessMark { at: number; source: DataSourceTier; }
const lastSuccess = new Map<string, SuccessMark>();

function freshThresholdMs(): number {
  const n = parseInt(process.env.CRAWL_DATA_FRESH_MS || '', 10);
  return Number.isFinite(n)
    ? Math.max(60_000, Math.min(7 * 24 * 3600_000, n))
    : 24 * 3600_000;
}

/** 仅在真实网络返回 200 / 304 再验证时调用；缓存命中不刷新。 */
export function markHostSuccess(host: string, source: DataSourceTier): void {
  lastSuccess.set(host, { at: Date.now(), source });
}

export function getHostVerification(host: string): HostVerification {
  const cooling = live(host);
  const mark = lastSuccess.get(host);
  const ageMs = mark ? Math.max(0, Date.now() - mark.at) : null;
  return {
    state: cooling ? 'cooldown'
      : (ageMs !== null && ageMs <= freshThresholdMs() ? 'fresh' : 'stale'),
    lastSuccessMs: mark?.at ?? null,
    ageMs,
    cooldownUntil: cooling ? new Date(cooling.until).toISOString() : null,
    reason: cooling?.reason ?? null,
    source: mark?.source ?? 'unknown',
  };
}

export interface HostStateView {
  host: string;
  state: HostVerificationState;
  reason: HostHealthReason | null;
  remainingCooldownMs: number;
  source: DataSourceTier;
  lastSuccessMs: number | null;
}

/** 运行时可观测：列出所有有过冷却或成功取证的 host。 */
export function listHostStates(): HostStateView[] {
  const hosts = new Set<string>([...health.keys(), ...lastSuccess.keys()]);
  return [...hosts].map((host) => {
    const v = getHostVerification(host);
    return {
      host,
      state: v.state,
      reason: v.reason,
      remainingCooldownMs: remainingCooldownMs(host),
      source: v.source,
      lastSuccessMs: v.lastSuccessMs,
    };
  });
}

/* ============================================================
 * 主机令牌桶：所有抓取路径共享单例，带 ±25% 抖动。
 * 目的不是更快，而是让请求节奏不像固定间隔的机器。
 * ============================================================ */
const nextAllowed = new Map<string, number>();

/**
 * 为一次请求预约主机时间槽，返回需要等待的 ms。
 * 采用「先预约再等待」：并发任务不会同时落到同一可用点。
 */
export function reserveHostSlot(host: string, baseGapMs: number): number {
  const now = Date.now();
  const jitter = baseGapMs * 0.25 * (Math.random() * 2 - 1);
  const gap = Math.max(100, Math.round(baseGapMs + jitter));
  const due = Math.max(now, nextAllowed.get(host) || 0) + gap;
  nextAllowed.set(host, due);
  return Math.max(0, due - now);
}

/** 仅供测试 / 运维复位；传入 host 则只清该 host。 */
export function resetHostHealth(host?: string): void {
  if (host) {
    health.delete(host);
    nextAllowed.delete(host);
    lastSuccess.delete(host);
  } else {
    health.clear();
    nextAllowed.clear();
    lastSuccess.clear();
  }
}

/* ============================================================
 * 请求预算：只包裹「站点接入」这类短链路，不包裹长爬取任务。
 * AsyncLocalStorage 保证并发接入各自计数，不互相串扰。
 * ============================================================ */

interface RequestBudget {
  max: number;
  used: number;
  exhausted: boolean;
}

const budgetStore = new AsyncLocalStorage<RequestBudget>();

export interface RequestBudgetSnapshot {
  used: number;
  max: number;
  exhausted: boolean;
}

export async function runWithRequestBudget<T>(
  max: number,
  fn: () => Promise<T>,
): Promise<{ value: T; snapshot: RequestBudgetSnapshot }> {
  const budget: RequestBudget = { max, used: 0, exhausted: false };
  const value = await budgetStore.run(budget, fn);
  return { value, snapshot: { used: budget.used, max: budget.max, exhausted: budget.exhausted } };
}

/** 每次真实网络请求前调用；返回 false 表示预算已耗尽，调用方必须停止请求。 */
export function consumeRequestBudget(): boolean {
  const budget = budgetStore.getStore();
  if (!budget) return true; // 未在预算作用域内：保持既有行为
  if (budget.used >= budget.max) {
    budget.exhausted = true;
    return false;
  }
  budget.used += 1;
  return true;
}

export function getRequestBudgetSnapshot(): RequestBudgetSnapshot {
  const budget = budgetStore.getStore();
  if (!budget) return { used: 0, max: 0, exhausted: false };
  return { used: budget.used, max: budget.max, exhausted: budget.exhausted };
}

export function friendlyHostMessage(host: string): string | null {
  const info = live(host);
  if (!info) return null;
  const seconds = Math.max(1, Math.ceil((info.until - Date.now()) / 1000));
  if (info.reason === 'rate_limited') {
    return `站点 ${host} 暂时限流（HTTP 429），已暂停请求；约 ${seconds} 秒后可重试。`;
  }
  return `站点 ${host} 触发安全校验（Cloudflare），已暂停请求；约 ${seconds} 秒后可重试。`;
}
