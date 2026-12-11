// @vitest-environment jsdom
/**
 * 配置领域模块护栏（config/core.ts + i18n）
 * 锁定产品级不变量：
 *  - 四个维度契约稳定（locale/accent/font/appearance）
 *  - 真相源 localStorage，DOM data-* 是投影；reconcile 校正漂移
 *  - 非法值回落默认值；外观与 theme/core 共用同一把钥匙（单源）
 *  - subscribe 可解绑无泄漏；i18n 缺 key 回退中文
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  CONFIG_KEYS, APPEARANCE_KEY, DEFAULTS, LOCALES, ACCENTS, FONTS,
  readLocale, readAccent, readFont, readAppearance,
  reconcile, applyConfig, subscribe,
} from '../config/core';
import { LOCALE_PACKS, I18N_KEYS } from '../config/presets';
import { translate } from '../config/i18n';

describe('配置领域核心（config/core）', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-locale');
    document.documentElement.removeAttribute('data-accent');
    document.documentElement.removeAttribute('data-font');
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('契约常量稳定（首屏脚本镜像依赖）', () => {
    expect(CONFIG_KEYS).toEqual({ locale: 'ci:locale', accent: 'ci:accent', font: 'ci:font' });
    expect(APPEARANCE_KEY).toBe('ci:theme'); // 与 theme/core 单源
    expect(LOCALES).toEqual(['zh', 'en']);
    expect(ACCENTS).toEqual(['brick', 'indigo', 'forest', 'amber']);
    expect(FONTS).toEqual(['site', 'serif', 'mono']);
    expect(DEFAULTS).toEqual({ locale: 'zh', accent: 'brick', font: 'site' });
  });

  it('缺失/非法值回落默认；不写盘', () => {
    expect(readLocale()).toBe('zh');
    expect(readAccent()).toBe('brick');
    expect(readFont()).toBe('site');
    expect(readAppearance()).toBe('system');
    localStorage.setItem(CONFIG_KEYS.locale, 'fr');
    localStorage.setItem(CONFIG_KEYS.accent, 'neon');
    expect(readLocale()).toBe('zh');
    expect(readAccent()).toBe('brick');
  });

  it('applyConfig 写真相源并投影 DOM；外观走 theme 钥匙', () => {
    applyConfig('locale', 'en');
    applyConfig('accent', 'indigo');
    applyConfig('font', 'serif');
    expect(localStorage.getItem(CONFIG_KEYS.locale)).toBe('en');
    expect(document.documentElement.getAttribute('data-locale')).toBe('en');
    expect(document.documentElement.getAttribute('data-accent')).toBe('indigo');
    expect(document.documentElement.getAttribute('data-font')).toBe('serif');

    applyConfig('appearance', 'dark');
    expect(localStorage.getItem(APPEARANCE_KEY)).toBe('dark');
    expect(readAppearance()).toBe('dark');
  });

  it('reconcile 以真相源校正 DOM 漂移', () => {
    localStorage.setItem(CONFIG_KEYS.locale, 'en');
    document.documentElement.setAttribute('data-locale', 'zh');
    reconcile();
    expect(document.documentElement.getAttribute('data-locale')).toBe('en');
  });

  it('subscribe 可解绑无泄漏', () => {
    const listener = vi.fn();
    const unsub = subscribe(listener);
    applyConfig('font', 'mono');
    expect(listener).toHaveBeenCalled();
    unsub();
    listener.mockClear();
    applyConfig('font', 'site');
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('语言包完整性', () => {
  it('中英两包 key 集一致，无缺失', () => {
    const zhKeys = Object.keys(LOCALE_PACKS.zh).sort();
    const enKeys = Object.keys(LOCALE_PACKS.en).sort();
    expect(zhKeys).toEqual([...I18N_KEYS].sort());
    expect(enKeys).toEqual([...I18N_KEYS].sort());
  });

  it('翻译缺失 key 回退中文', () => {
    expect(translate('nav.dashboard', 'zh')).toBe('仪表盘');
    expect(translate('nav.dashboard', 'en')).toBe('Dashboard');
    // 未知 key 强制转型：返回 key 本身（不崩）
    expect(translate('not.a.key' as any, 'en')).toBe('not.a.key');
  });
});
