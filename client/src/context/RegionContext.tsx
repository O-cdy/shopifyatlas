import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { getRegions } from '../services/api';
import type { RegionCode, RegionInfo } from '../services/types';

const FALLBACK: RegionInfo[] = [
  { code: 'US', label: '美国 (US)', available: true, productCount: 0 },
  { code: 'EU', label: '欧洲 (EU)', available: false, productCount: 0 },
  { code: 'DE', label: '德国 (DE)', available: false, productCount: 0 },
  { code: 'JP', label: '日本 (JP)', available: false, productCount: 0 },
  { code: 'UK', label: '英国 (UK)', available: false, productCount: 0 },
  { code: 'AU', label: '澳洲 (AU)', available: false, productCount: 0 },
];

interface RegionCtxValue {
  region: RegionCode;
  setRegion: (r: RegionCode) => void;
  regions: RegionInfo[];
  loading: boolean;
  refresh: () => void;
}

type RegionContextInstanceType = React.Context<RegionCtxValue | null>;
type RegionContextRegistry = { __shopifyatlasRegionContext?: RegionContextInstanceType };

/**
 * HMR / 重复 import 稳定单例。
 *
 * 根因背景：Vite HMR 或同模块带 query 重复加载会生成两份 RegionContext 模块实例；
 * 若 Provider 与 useRegion 分别绑定到不同 Context 对象，useRegion 会误判「不在 Provider 内」，
 * 即使组件树实际已包裹 Provider（截图中的仪表盘渲染出错即此路径）。
 * Context 对象本身无状态，适合挂在 globalThis 上做跨模块实例复用——这是上下文身份的单源。
 */
const registry = globalThis as typeof globalThis & RegionContextRegistry;
export const RegionContextInstance: RegionContextInstanceType =
  registry.__shopifyatlasRegionContext ?? createContext<RegionCtxValue | null>(null);
registry.__shopifyatlasRegionContext = RegionContextInstance;

export function RegionProvider({ children }: { children: React.ReactNode }) {
  const [region, setRegion] = useState<RegionCode>('US');
  const [regions, setRegions] = useState<RegionInfo[]>(FALLBACK);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await getRegions();
      const data: RegionInfo[] = d?.data;
      if (Array.isArray(data) && data.length) setRegions(data);
    } catch {
      /* 用兜底清单，不影响主流程 */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  return (
    <RegionContextInstance.Provider value={{ region, setRegion, regions, loading, refresh: load }}>
      {children}
    </RegionContextInstance.Provider>
  );
}

export function useRegion(): RegionCtxValue {
  const c = useContext(RegionContextInstance);
  if (!c) throw new Error('useRegion 必须在 RegionProvider 内使用');
  return c;
}
