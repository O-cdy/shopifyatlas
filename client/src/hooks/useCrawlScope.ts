/**
 * useCrawlScope — 全量爬取「范围计算」hook（阶段1 #447）。
 *
 * 把「全部已配置活跃站点」的拉取与聚合下沉为单例式 hook，
 * 供确认对话框 / 仪表盘入口复用，让 Dashboard 视图壳保持轻量。
 *
 * 数据来源：GET /api/sites（BrandSiteRepository.listAll，已过滤 is_active=1 且带 brand_name）。
 * 计算产物：
 *   - allSiteIds：全部活跃站点 id（跨所有区域、全品牌）——「全量」语义的真相集
 *   - allRegions：去重区域并集
 *   - groupedByBrand：品牌 → 区域 → 站点（供对话框分组勾选）
 *   - estimateSeconds(siteIds, gapMs)：粗略 ETA（仅 UI 预估，非精确）
 *
 * 注意：本 hook 不关心「当前 region」（全局全量），与 RegionContext 解耦。
 */
import { useCallback, useEffect, useState } from 'react';
import { getSites } from '../services/api';

export interface ScopeSite {
  id: number;
  brand: string;
  region: string;
  isPrimary: boolean;
  locale: string;
  siteUrl: string;
  host: string;
}

export interface ScopeBrandGroup {
  brand: string;
  regions: string[];
  sites: ScopeSite[];
}

/** ETA 估算常量（粗略，仅用于 UI 预估，非精确计时） */
const AVG_REQUESTS_PER_SITE = 40; // 每站点平均请求数（产品分页 + 资源）
const BASE_PER_SITE_SEC = 15; // 每站点基础耗时（渲染/解析/落库，与限流无关）

function hostOf(url: string): string {
  try { return new URL(url).host; } catch { return url; }
}

export function useCrawlScope() {
  const [sites, setSites] = useState<ScopeSite[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res: any = await getSites();
      const rows: any[] = Array.isArray(res) ? res : (res?.data ?? []);
      const mapped: ScopeSite[] = rows.map((r) => ({
        id: r.id,
        brand: r.brand_name,
        region: r.region,
        isPrimary: !!r.is_primary,
        locale: r.locale || 'en-US',
        siteUrl: r.site_url,
        host: hostOf(r.site_url),
      }));
      mapped.sort((a, b) => a.brand.localeCompare(b.brand) || a.region.localeCompare(b.region));
      setSites(mapped);
    } catch (e: any) {
      setError(e?.message || '加载站点列表失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const allSiteIds = sites.map((s) => s.id);
  const allRegions = Array.from(new Set(sites.map((s) => s.region)));
  const groupedByBrand: ScopeBrandGroup[] = (() => {
    const map = new Map<string, ScopeSite[]>();
    for (const s of sites) {
      if (!map.has(s.brand)) map.set(s.brand, []);
      map.get(s.brand)!.push(s);
    }
    return Array.from(map.entries()).map(([brand, ss]) => ({
      brand,
      regions: Array.from(new Set(ss.map((x) => x.region))),
      sites: ss,
    }));
  })();

  /** 粗略 ETA（秒）：随站点数与限流间隔线性增长，用于对话框展示预计完成时间。 */
  const estimateSeconds = useCallback((siteIds: number[], gapMs = 1000) => {
    const n = siteIds.length;
    if (!n) return 0;
    const gapSec = Math.max(200, gapMs) / 1000;
    return Math.ceil(n * (BASE_PER_SITE_SEC + AVG_REQUESTS_PER_SITE * gapSec));
  }, []);

  return {
    sites,
    allSiteIds,
    allRegions,
    groupedByBrand,
    estimateSeconds,
    loading,
    error,
    reload: load,
  };
}
