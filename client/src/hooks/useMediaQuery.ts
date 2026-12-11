/**
 * useMediaQuery — 响应式断点的单一真相源 Hook
 * ------------------------------------------------------------
 * 背景：过去断点散落在 CSS @media 与各组件的 window.innerWidth 判断里，
 * 导致「桌面折叠态被带到移动端抽屉」这类漂移。本 Hook 让 JS 与 CSS
 * 共用同一断点定义，组件据此渲染，不再各自猜宽度。
 *
 * 契约：断点常量与 Layout.css 的 @media (max-width: 900px) 对应。
 * 新增断点：在此加常量 + 一个语义 Hook（如 useIsMobile），CSS 加对应 @media。
 * 零依赖：仅用原生 matchMedia，SSR/老环境安全降级 false。
 */
import { useEffect, useState } from 'react';

/** 断点常量（与 CSS @media 保持同步，改此处须同步 Layout.css） */
export const BREAKPOINTS = {
  /** 移动端抽屉断点（对应 Layout.css @media max-width:900px） */
  mobile: '(max-width: 900px)',
} as const;

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState<boolean>(() => {
    try {
      return typeof window !== 'undefined' && !!window.matchMedia?.(query)?.matches;
    } catch { return false; }
  });

  useEffect(() => {
    let mql: MediaQueryList | null = null;
    try { mql = window.matchMedia?.(query) ?? null; } catch { return; }
    if (!mql) return;
    const onChange = (e: MediaQueryListEvent) => setMatches(e.matches);
    setMatches(mql.matches); // 挂载时对齐真相源（防 SSR 首帧漂移）
    mql.addEventListener?.('change', onChange);
    return () => mql?.removeEventListener?.('change', onChange);
  }, [query]);

  return matches;
}

/** 语义封装：是否处于移动端抽屉布局 */
export function useIsMobile(): boolean {
  return useMediaQuery(BREAKPOINTS.mobile);
}
