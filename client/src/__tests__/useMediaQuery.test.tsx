// @vitest-environment jsdom
/**
 * 响应式断点 Hook 护栏（useMediaQuery）
 * 锁定：
 *  - 断点常量契约（与 Layout.css @media max-width:900px 对应）
 *  - 初始值对齐 matchMedia 真相源
 *  - 订阅 change 事件实时更新；卸载后解绑无泄漏
 *  - 无 matchMedia（SSR/老环境）安全降级 false
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useMediaQuery, useIsMobile, BREAKPOINTS } from '../hooks/useMediaQuery';

type Listener = (e: MediaQueryListEvent) => void;

function mockMatchMedia(matches: boolean) {
  const listeners = new Set<Listener>();
  const mql = {
    matches,
    media: '(max-width: 900px)',
    addEventListener: (_: string, fn: Listener) => listeners.add(fn),
    removeEventListener: (_: string, fn: Listener) => listeners.delete(fn),
    addListener: (fn: Listener) => listeners.add(fn),
    removeListener: (fn: Listener) => listeners.delete(fn),
    dispatchEvent: () => true,
    onchange: null,
  };
  vi.stubGlobal('matchMedia', vi.fn(() => mql));
  return {
    fire(next: boolean) {
      mql.matches = next;
      listeners.forEach(fn => fn({ matches: next } as MediaQueryListEvent));
    },
    get listenerCount() { return listeners.size; },
  };
}

describe('响应式断点 Hook（useMediaQuery）', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('断点常量契约稳定（与 CSS @media 对应）', () => {
    expect(BREAKPOINTS.mobile).toBe('(max-width: 900px)');
  });

  it('useIsMobile 初始值对齐 matchMedia', () => {
    mockMatchMedia(true);
    const { result } = renderHook(() => useIsMobile());
    expect(result.current).toBe(true);
  });

  it('订阅 change 实时更新，卸载后解绑（无泄漏）', () => {
    const mq = mockMatchMedia(false);
    const { result, unmount } = renderHook(() => useMediaQuery(BREAKPOINTS.mobile));
    expect(result.current).toBe(false);
    expect(mq.listenerCount).toBe(1);
    act(() => mq.fire(true));
    expect(result.current).toBe(true);
    unmount();
    expect(mq.listenerCount).toBe(0);
  });

  it('无 matchMedia 安全降级 false（SSR/老环境）', () => {
    vi.stubGlobal('matchMedia', undefined);
    const { result } = renderHook(() => useIsMobile());
    expect(result.current).toBe(false);
  });
});
