/**
 * S2 行业适配器 hook（L4 状态层 → L5 组件层）
 * ================================================================================
 * 严格 opt-in：只有 URL 带 ?p=<slug|id> 时才请求行业适配器契约。
 * 无 p 时返回 null，商品页继续保持 legacy 全库 + 硬编码默认表（零回归）。
 *
 * S3 会把 ?p 升级为双向一等状态；本 hook 已监听 popstate 与自定义变更事件，
 * 无需在切项目时改组件契约。
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { IndustryAdapter, ProjectScope } from '@cia/shared';
import { getIndustryAdapter } from '../services/api';
import { EMPTY_SCOPE_META } from '../lib/adapterView';
import { readScopeParam, SCOPE_CHANGE_EVENT } from '../lib/scopeUrl';

export { SCOPE_CHANGE_EVENT } from '../lib/scopeUrl';

/** 只读项目作用域参数；S3 切项目时派发 SCOPE_CHANGE_EVENT 即自动同步。 */
export function useScopeParam(): string | null {
  const [p, setP] = useState<string | null>(() => readScopeParam());

  useEffect(() => {
    const sync = () => setP(readScopeParam());
    window.addEventListener('popstate', sync);
    window.addEventListener(SCOPE_CHANGE_EVENT, sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener(SCOPE_CHANGE_EVENT, sync);
    };
  }, []);

  return p;
}

export interface IndustryAdapterState {
  /** 无 p / 契约失败时为 null（组件自动回退 legacy 视图） */
  adapter: IndustryAdapter | null;
  scope: Omit<ProjectScope, 'adapter'>;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

export function useIndustryAdapter(p?: string | null): IndustryAdapterState {
  const [adapter, setAdapter] = useState<IndustryAdapter | null>(null);
  const [scope, setScope] = useState<Omit<ProjectScope, 'adapter'>>(EMPTY_SCOPE_META);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  const reload = useCallback(() => setNonce(n => n + 1), []);

  useEffect(() => {
    if (!p) {
      setAdapter(null);
      setScope(EMPTY_SCOPE_META);
      setLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    getIndustryAdapter(p)
      .then((res) => {
        if (cancelled) return;
        setAdapter(res?.data ?? null);
        setScope(res?.scope ?? EMPTY_SCOPE_META);
      })
      .catch((e: any) => {
        if (cancelled) return;
        // 契约失败不阻断页面：保留 legacy 组件，错误由 products 数据请求负责上屏
        setAdapter(null);
        setScope(EMPTY_SCOPE_META);
        setError(e?.message || '行业适配器加载失败');
      })
      .finally(() => { if (!cancelled) setLoading(false); });

    return () => { cancelled = true; };
  }, [p, nonce]);

  return useMemo(() => ({ adapter, scope, loading, error, reload }), [adapter, scope, loading, error, reload]);
}
