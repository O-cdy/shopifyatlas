/**
 * useDashboardData — 仪表盘数据层聚合 hook。
 *
 * 把此前散落在 Dashboard.tsx 组件体内的数据获取样板整体下沉：
 *  - fetchStats：并行拉取 stats / summary / dataQuality（dataQuality 失败不阻塞主面板）；
 *  - 30s 自动轮询（N5：数据时效性）；
 *  - WS 进度订阅 + isCrawling 状态机（已收敛至 crawlProgressStore 单例，P3-4）；
 *  - snapshots 一次性加载（sparkline / 环比增量源）；
 *  - startCrawl：经 REST /api/crawl/start 触发爬取，并据返回 taskId 置 activeTaskId。
 *
 * 行为与原 Dashboard 内联实现 verbatim 等价，仅做位置迁移以让页面组件回归纯展示。
 */
import { useCallback, useEffect, useState } from 'react';
import { getDashboardStats, getDashboardSummary, getSnapshots, getDataQuality, startCrawl as apiStartCrawl } from '../services/api';
import { useCrawlProgress, setActiveTask, setCrawlActive } from '../store/crawlProgressStore';
import type { ProgressPayload, DashboardStats, DataQuality } from '../services/types';

export interface UseDashboardData {
  stats: DashboardStats | null;
  summary: any;
  dataQuality: DataQuality | null;
  snapshots: any[] | null;
  progress: ProgressPayload | null;
  isCrawling: boolean;
  loading: boolean;
  error: string | null;
  refetch: () => void;
  /** 触发爬取。不传 opts 时沿用历史行为（当前 region 全品牌主站）；
   * 传 siteIds 时走精确站点语义（brands=[]，不回退默认主站），用于「全量爬取」确认框。 */
  startCrawl: (opts?: { siteIds?: number[]; regions?: string[]; minGapMs?: number }) => void;
}

export function useDashboardData(region: string): UseDashboardData {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [dataQuality, setDataQuality] = useState<DataQuality | null>(null);
  const [summary, setSummary] = useState<any>(null);
  const [snapshots, setSnapshots] = useState<any[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchStats = useCallback(async () => {
    setError(null);
    try {
      const [data, sum, dq] = await Promise.all([
        getDashboardStats(region, { silent: true }), // 主面板失败有内联错误提示，避免与全局 toast 重复
        getDashboardSummary(),
        getDataQuality(region).catch(() => null), // S4：数据质量视图（失败不阻塞主面板）
      ]);
      setStats(data);
      setSummary(sum);
      setDataQuality(dq);
    } catch (err: any) {
      // 关键：加载失败单独提示，避免误显示为"无数据/请开始爬取"
      console.error('加载统计数据失败:', err);
      setError(err?.message || '无法获取仪表盘数据，请检查后端服务是否运行。');
    } finally {
      setLoading(false);
    }
  }, [region]);

  // 进度状态统一来自单例（P3-4）：WS 摄入 + REST 对账自愈已收敛至 crawlProgressStore。
  // 唯一 WS 连接现由 Layout 根级挂载（阶段4 #438），本 hook 不再自行建连，避免双连接。
  const { progress, isCrawling } = useCrawlProgress();

  // 终态 → 刷新统计（原 onProgress/onAgentDone 内的 fetchStats 行为等价迁移）
  useEffect(() => {
    if (progress && ['done', 'error', 'cancelled'].includes(progress.stage)) {
      fetchStats();
    }
  }, [progress?.stage, fetchStats]);

  useEffect(() => { fetchStats(); }, [fetchStats]);

  // N5: 仪表盘自动刷新（30s 轮询），解决 R6 数据时效性
  useEffect(() => {
    const timer = setInterval(() => { fetchStats(); }, 30000);
    return () => clearInterval(timer);
  }, [fetchStats]);

  // N3: 加载每日快照（用于 sparkline + 环比增量），失败不阻塞主面板
  useEffect(() => {
    getSnapshots(14).then(setSnapshots).catch(() => {});
  }, []);

  // L4-1/L4-2 修复：原实现走 WS crawl:start（空参，不传区域且与 CrawlManagement 语义分叉），
  // 且从不置 activeTaskId → 对账轮询误判终态 done。现统一走 REST startCrawl 透传当前区域，
  // 据返回 taskId 置 activeTaskId，使单一对账轮询精确匹配本任务（与 CrawlManagement 同语义）。
  // 阶段1(#447/#448)：支持 opts.siteIds 精确站点语义（brands=[] 不回退默认主站）+ minGapMs 限流透传。
  const startCrawl = useCallback(async (opts?: { siteIds?: number[]; regions?: string[]; minGapMs?: number; types?: string[] }) => {
    try {
      // R2（#596）：透传数据类型；缺省回退 ['product']（与 CrawlManager 语义一致）。
      const payload: any = { types: (opts?.types && opts.types.length) ? opts.types : ['product'] };
      if (opts?.siteIds && opts.siteIds.length) {
        payload.siteIds = opts.siteIds;
        payload.brands = []; // 精确站点语义：不回退到默认主站（后端 /start 据此跳过 Path B 合并）
        payload.regions = (opts.regions && opts.regions.length) ? opts.regions : [region];
      } else {
        payload.regions = [region];
        // R1：无 siteIds 的「全区域爬取」= 显式全量品牌，必须 opt-in（后端不再静默扩成全品牌，否则 400）。
        // 这里明确表达「按运行期所有品牌爬取」意图，避免范围不明确 fail-fast。
        payload.allBrands = true;
      }
      if (typeof opts?.minGapMs === 'number') payload.minGapMs = opts.minGapMs;
      const res: any = await apiStartCrawl(payload);
      const tid = res?.taskId ?? res?.data?.taskId;
      if (tid) setActiveTask(tid); else setCrawlActive(true);
    } catch (e: any) {
      // 请求异常拦截器已弹 toast；此处回滚爬取态，避免卡在"爬取中"
      setCrawlActive(false);
    }
  }, [region]);

  return { stats, summary, dataQuality, snapshots, progress, isCrawling, loading, error, refetch: fetchStats, startCrawl };
}
