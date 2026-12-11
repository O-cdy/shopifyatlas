// @vitest-environment jsdom
/**
 * 主题领域模块护栏（theme/core.ts）
 * 锁定产品级设计不变量：
 *  - 契约常量单一（STORAGE_KEY / DATA_ATTRIBUTE / THEME_MODES）
 *  - 真相源 = localStorage，DOM 只是投影；reconcile 以真相源校正漂移
 *  - DOM data-theme 写【解析后的实际明暗】：system 也写 light/dark（CSS 单源）
 *  - subscribe 提供跨标签页同步，且返回可解绑的 unsubscribe（无泄漏）
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  THEME_MODES, STORAGE_KEY, DATA_ATTRIBUTE, DEFAULT_MODE,
  isThemeMode, readMode, applyMode, reconcile, subscribe, resolveMode,
} from '../theme/core';

describe('主题领域核心（theme/core）', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute(DATA_ATTRIBUTE);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('契约常量稳定（首屏内联脚本镜像依赖它）', () => {
    expect(STORAGE_KEY).toBe('ci:theme');
    expect(DATA_ATTRIBUTE).toBe('data-theme');
    expect(THEME_MODES).toEqual(['light', 'dark', 'system']);
    expect(DEFAULT_MODE).toBe('system');
  });

  it('isThemeMode 拒绝非法值', () => {
    expect(isThemeMode('light')).toBe(true);
    expect(isThemeMode('nope')).toBe(false);
    expect(isThemeMode(null)).toBe(false);
  });

  it('readMode 缺失/非法 → system；不写盘', () => {
    expect(readMode()).toBe('system');
    localStorage.setItem(STORAGE_KEY, 'garbage');
    expect(readMode()).toBe('system');
  });

  it('applyMode 写真相源并投影解析态；system 解析为实际明暗', () => {
    applyMode('dark');
    expect(localStorage.getItem(STORAGE_KEY)).toBe('dark');
    expect(document.documentElement.getAttribute(DATA_ATTRIBUTE)).toBe('dark');
    applyMode('system');
    // jsdom 默认无 matchMedia → 降级 light，但属性必须存在（CSS 单源依赖此不变量）
    expect(document.documentElement.getAttribute(DATA_ATTRIBUTE)).toBe('light');
    expect(localStorage.getItem(STORAGE_KEY)).toBe('system');
  });

  it('resolveMode: system 跟随 matchMedia，显式模式直返', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    expect(resolveMode('system')).toBe('dark');
    expect(resolveMode('light')).toBe('light');
    expect(resolveMode('dark')).toBe('dark');
  });

  it('reconcile 以 localStorage 真相源校正 DOM 漂移', () => {
    // 模拟首屏脚本/外部把 DOM 改成了 light，但真相源是 dark
    localStorage.setItem(STORAGE_KEY, 'dark');
    document.documentElement.setAttribute(DATA_ATTRIBUTE, 'light');
    const mode = reconcile();
    expect(mode).toBe('dark');
    expect(document.documentElement.getAttribute(DATA_ATTRIBUTE)).toBe('dark');
  });

  it('subscribe 跨标签页同步：storage 事件更新本页 DOM 并通知', () => {
    const listener = vi.fn();
    const unsub = subscribe(listener);
    localStorage.setItem(STORAGE_KEY, 'dark');
    window.dispatchEvent(new StorageEvent('storage', { key: STORAGE_KEY, newValue: 'dark' }));
    expect(listener).toHaveBeenCalledWith('dark');
    expect(document.documentElement.getAttribute(DATA_ATTRIBUTE)).toBe('dark');
    unsub();
    // 解绑后不再通知
    listener.mockClear();
    window.dispatchEvent(new StorageEvent('storage', { key: STORAGE_KEY, newValue: 'light' }));
    expect(listener).not.toHaveBeenCalled();
  });

  it('subscribe 忽略非主题键的 storage 事件', () => {
    const listener = vi.fn();
    const unsub = subscribe(listener);
    window.dispatchEvent(new StorageEvent('storage', { key: 'other', newValue: 'x' }));
    expect(listener).not.toHaveBeenCalled();
    unsub();
  });
});
