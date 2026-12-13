/**
 * routeState — 轻量前端路由（无第三方依赖）。
 *
 * 替代 App.tsx 手写的 `useState<Page>` + localStorage 模拟，提供：
 *  - 深链 / 刷新保持：URL hash（形如 #/products）为一等来源；
 *  - 浏览器前进/后退：监听 popstate + hashchange 同步回状态；
 *  - 向后兼容：localStorage('ci:lastPage') 作为无 hash 时的回退（冒烟自测依赖此路径）。
 *
 * 关键设计（务必保持）：
 *  - init 仅在 hash 非空时采用 hash，否则回退 localStorage、再默认 dashboard；
 *  - init **不**自动写 hash（仅在显式 navigate 时 pushState）——
 *    这样「setLocalStorage + reload」的切页路径（冒烟自测 & 旧行为）不被残留 hash 覆盖。
 */
import { useCallback, useEffect, useState } from 'react';

// 'products' 现为「商品与内容」（已合并原「数据查看/dataviewer」模块）
// 'brands' 现为「品牌与行业」（原「行业设置」重命名，代理基建已迁出至 'system'）
// 'system' 为独立「系统设置」顶层 tab（全局爬虫基建，如出口代理）
export type Page = 'dashboard' | 'crawl' | 'products' | 'analysis' | 'reports' | 'brands' | 'system';

export interface NavigateOptions {
  /** 用当前历史条目替换页面，而非新增一条（项目切换的智能落点需要「一次切换 = 一条历史」） */
  replace?: boolean;
}
export type Navigate = (page: Page, options?: NavigateOptions) => void;

const STORAGE_KEY_PAGE = 'ci:lastPage';
const PAGES: Page[] = ['dashboard', 'crawl', 'products', 'analysis', 'reports', 'brands', 'system'];

/** 规范化任意字符串为合法 Page；处理历史迁移；非法返回 null */
function normalize(raw: string | null | undefined): Page | null {
  if (!raw) return null;
  if (raw === 'dataviewer') return 'products'; // 迁移：原「数据查看」已并入「商品与内容」
  if (raw === 'settings') return 'brands';      // 迁移：原「行业设置」已重命名为「品牌与行业」
  return PAGES.includes(raw as Page) ? (raw as Page) : null;
}

/** 从 location.hash 解析页面（形如 #/products / #products） */
function pageFromHash(): Page | null {
  try {
    return normalize(window.location.hash.replace(/^#\/?/, ''));
  } catch {
    return null;
  }
}

/** 初始页面：hash 优先（深链/刷新保持），其次 localStorage，最后默认 dashboard */
function initialPage(): Page {
  try {
    return pageFromHash() || normalize(localStorage.getItem(STORAGE_KEY_PAGE)) || 'dashboard';
  } catch {
    return 'dashboard';
  }
}

export function useRoute(): [Page, Navigate] {
  const [page, setPage] = useState<Page>(initialPage);

  const navigate = useCallback<Navigate>((p, options) => {
    setPage(p);
    try { localStorage.setItem(STORAGE_KEY_PAGE, p); } catch {/* ignore */}
    try {
      const target = `#/${p}`;
      // pushState/replaceState 不触发 popstate/hashchange，避免 navigate 自反循环。
      // 显式拼上 pathname + search：项目作用域 ?p= 与页面 hash 正交，切页不得丢作用域。
      if (window.location.hash !== target) {
        const url = `${window.location.pathname}${window.location.search}${target}`;
        if (options?.replace) window.history.replaceState({ page: p }, '', url);
        else window.history.pushState({ page: p }, '', url);
      }
    } catch {/* ignore */}
  }, []);

  // 浏览器前进/后退 + 手动改 hash：从 hash（回退 localStorage）同步回状态
  useEffect(() => {
    const sync = () => {
      setPage(pageFromHash() || normalize(localStorage.getItem(STORAGE_KEY_PAGE)) || 'dashboard');
    };
    window.addEventListener('popstate', sync);
    window.addEventListener('hashchange', sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener('hashchange', sync);
    };
  }, []);

  return [page, navigate];
}
