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

const Ctx = createContext<RegionCtxValue | null>(null);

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
    <Ctx.Provider value={{ region, setRegion, regions, loading, refresh: load }}>
      {children}
    </Ctx.Provider>
  );
}

export function useRegion(): RegionCtxValue {
  const c = useContext(Ctx);
  if (!c) throw new Error('useRegion 必须在 RegionProvider 内使用');
  return c;
}
