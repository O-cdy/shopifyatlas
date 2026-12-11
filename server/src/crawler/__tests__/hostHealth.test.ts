import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  consumeRequestBudget,
  friendlyHostMessage,
  getHostHealth,
  getHostVerification,
  markHostSuccess,
  getRequestBudgetSnapshot,
  isHostCoolingDown,
  markHostLimited,
  parseRetryAfterMs,
  remainingCooldownMs,
  reserveHostSlot,
  resetHostHealth,
  runWithRequestBudget,
} from '../hostHealth.js';

afterEach(() => {
  resetHostHealth();
  delete process.env.CRAWL_HOST_COOLDOWN_MS;
  delete process.env.CRAWL_DATA_FRESH_MS;
});

describe('hostHealth — 主机级熔断', () => {
  it('Retry-After 数字秒被解析为 ms 且有上限', () => {
    expect(parseRetryAfterMs('2')).toBe(2000);
    expect(parseRetryAfterMs('0')).toBe(1000);
    expect(parseRetryAfterMs(null)).toBeNull();
  });

  it('标记限流后 host 进入冷却，并给出中文友好提示', () => {
    markHostLimited('keychron.example', 'rate_limited', 3000);
    expect(isHostCoolingDown('keychron.example')).toBe(true);
    expect(getHostHealth('keychron.example')?.reason).toBe('rate_limited');
    expect(remainingCooldownMs('keychron.example')).toBeGreaterThan(0);
    expect(friendlyHostMessage('keychron.example')).toContain('限流');
  });

  it('env 可收紧冷却上限', () => {
    process.env.CRAWL_HOST_COOLDOWN_MS = '1500';
    const info = markHostLimited('short.example', 'challenged', null);
    expect(info.until - Date.now()).toBeLessThanOrEqual(1500);
  });
});

describe('runWithRequestBudget — 单次操作请求预算', () => {
  it('超额后 consume 返回 false，快照标记 exhausted', async () => {
    const run = await runWithRequestBudget(2, async () => {
      expect(consumeRequestBudget()).toBe(true);
      expect(consumeRequestBudget()).toBe(true);
      expect(consumeRequestBudget()).toBe(false);
      return getRequestBudgetSnapshot();
    });
    expect(run.snapshot).toEqual({ used: 2, max: 2, exhausted: true });
    expect(run.value.exhausted).toBe(true);
  });

  it('未包裹预算作用域时保持既有行为（no-op）', async () => {
    expect(consumeRequestBudget()).toBe(true);
    expect(getRequestBudgetSnapshot()).toEqual({ used: 0, max: 0, exhausted: false });
  });
});

describe('reserveHostSlot — 共享令牌桶', () => {
  it('同 host 连续预约被串行化，不同 host 互不阻塞', () => {
    const first = reserveHostSlot('bucket.example', 1000);
    const second = reserveHostSlot('bucket.example', 1000);
    const other = reserveHostSlot('other.example', 1000);
    expect(first).toBeGreaterThanOrEqual(100);
    expect(second).toBeGreaterThan(first);
    expect(other).toBeGreaterThanOrEqual(100);
  });

  it('极小 baseGap 保留 100ms 下限', () => {
    expect(reserveHostSlot('tiny.example', 1)).toBeGreaterThanOrEqual(100);
  });

  it('resetHostHealth 同步清理预约状态', () => {
    reserveHostSlot('reset.example', 5000);
    resetHostHealth('reset.example');
    expect(reserveHostSlot('reset.example', 200)).toBeLessThan(1000);
  });
});

describe('getHostVerification — P2 数据验证状态', () => {
  it('从未成功取证 → stale / unknown，不伪装成已验证', () => {
    expect(getHostVerification('never.example')).toMatchObject({
      state: 'stale', source: 'unknown', lastSuccessMs: null,
    });
  });

  it('成功取证后 fresh，并记录实际出口层级', () => {
    const before = Date.now();
    markHostSuccess('fresh.example', 'tier1-direct');
    const v = getHostVerification('fresh.example');
    expect(v.state).toBe('fresh');
    expect(v.source).toBe('tier1-direct');
    expect(v.lastSuccessMs).toBeGreaterThanOrEqual(before);
    expect(v.ageMs).toBeGreaterThanOrEqual(0);
  });

  it('冷却中 → cooldown + 截止时间，且不丢既有取证信息', () => {
    markHostSuccess('cool.example', 'tier2-proxy');
    markHostLimited('cool.example', 'rate_limited', 3000);
    const v = getHostVerification('cool.example');
    expect(v.state).toBe('cooldown');
    expect(v.reason).toBe('rate_limited');
    expect(v.cooldownUntil).not.toBeNull();
    expect(v.source).toBe('tier2-proxy');
  });

  it('CRAWL_DATA_FRESH_MS 收紧后旧证据判 stale（假时钟实证）', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
      process.env.CRAWL_DATA_FRESH_MS = '60000';
      markHostSuccess('old.example', 'tier1-direct');
      expect(getHostVerification('old.example').state).toBe('fresh');
      vi.setSystemTime(new Date('2026-01-01T00:02:00Z'));
      expect(getHostVerification('old.example').state).toBe('stale');
    } finally {
      vi.useRealTimers();
    }
  });
});
