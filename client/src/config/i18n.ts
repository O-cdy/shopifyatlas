/**
 * i18n React 消费层 —— t() 翻译函数与 useI18n Hook
 * ------------------------------------------------------------
 * 底层真相源在 config/core.ts；本文件只做 React 绑定。
 * 缺失 key 回退中文包（数据健壮性），新增文案只需改 presets 的语言包。
 */
import { useEffect, useState, useCallback } from 'react';
import { readLocale, subscribe, reconcile } from './core';
import { LOCALE_PACKS, type I18nKey } from './presets';

/** 获取当前语言 */
export function useLocale() {
  const [locale, setLocale] = useState(() => { reconcile(); return readLocale(); });
  useEffect(() => subscribe(() => setLocale(readLocale())), []);
  return locale;
}

/** 翻译 Hook：返回稳定的 t 函数 + 当前 locale */
export function useI18n() {
  const locale = useLocale();
  const t = useCallback((key: I18nKey): string => {
    const pack = LOCALE_PACKS[locale] ?? LOCALE_PACKS.zh;
    return pack[key] ?? LOCALE_PACKS.zh[key] ?? key;
  }, [locale]);
  return { t, locale };
}

/** 非 React 环境（如常量初始化）的同步翻译 */
export function translate(key: I18nKey, locale = readLocale()): string {
  const pack = LOCALE_PACKS[locale] ?? LOCALE_PACKS.zh;
  return pack[key] ?? LOCALE_PACKS.zh[key] ?? key;
}
