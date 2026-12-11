import { useState, useEffect, useCallback } from 'react';
import {
  getCrawlTasks, startCrawl, getRegions, getSites, discoverAllSites,
  resumeCrawl, discoverBrandSites, cancelCrawl, discoverSites,
  updateSite, deleteSite, getTaskDetail, deleteTask, updateTask, rerunTask,
  batchDeleteTasks,
} from '../services/api';
import type { CrawlTask, DiscoveredSite, RegionInfo } from '../services/types';
import { toast } from '../components/toastStore';
import { useCrawlProgress, setActiveTask, setCrawlActive, ingestProgress, getSnapshot } from '../store/crawlProgressStore';
import { BRAND_OPTIONS, formatDate } from '../lib/display';
import type { BrandGroup, BrandOptionLike } from '../components/crawl/SiteSelectionPanel';

/**
 * 数据采集页控制器（阶段7 #432 / 3.2-#1）
 *
 * 从 CrawlManagement.tsx（752 行巨容器）抽离的全部非渲染逻辑：
 * state / effect / 数据加载 / 站点发现 / 启动-恢复-取消 / 任务 CRUD。
 * 页面退化为纯视图壳，仅消费本 hook 的返回值。
 * 注：路由跳转（onNavigate）属于视图职责，仍由页面直接透传给子组件，本 hook 不持有。
 */
export function useCrawlController() {
  /* ---- 现有状态 ---- */
  const [tasks, setTasks] = useState<CrawlTask[]>([]);
  const [pagination, setPagination] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [tasksError, setTasksError] = useState<string | null>(null);
  const [sitesError, setSitesError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  // 快速模式（仅在尚未发现任何站点时可用）：品牌 / 区域
  // #604：默认空数组 —— 此前默认 ['bluetti','jackery','ecoflow','anker'] 4 品牌全勾是 product bug，
  // 用户即使 checkbox 全空，selectedBrands 仍隐式预选 4 品牌，违反「所见即所得」。
  // 改为空后：用户无操作 = 无任何品牌预选；按主按钮才走 regions 全量默认（合约路径）。
  const [selectedBrands, setSelectedBrands] = useState<string[]>([]);
  const [selectedRegions, setSelectedRegions] = useState<string[]>([]);
  const [selectedTypes, setSelectedTypes] = useState<string[]>(['product', 'blog']);
  // P3-4：进度状态统一来自 crawlProgressStore 单例（WS 摄入 + REST 对账自愈已收敛）。
  // 唯一 WS 连接现由 Layout 根级挂载（阶段4 #438），本 hook 不再自行建连，避免双连接。
  const { progress: wsProgress, brandProgress, crawlActive, reconnectNonce } = useCrawlProgress();

  /* ---- P0-A/B 新增状态 ---- */
  const [discoverExpanded, setDiscoverExpanded] = useState(true);
  const [discovering, setDiscovering] = useState(false);
  const [sites, setSites] = useState<DiscoveredSite[]>([]);
  const [regions, setRegions] = useState<RegionInfo[]>([]);
  const [lastDiscoveredAt, setLastDiscoveredAt] = useState<string | null>(null);
  // v4：站点级勾选（直接对应 brand_sites.id）
  const [selectedSiteIds, setSelectedSiteIds] = useState<number[]>([]);
  // v5：品牌组折叠状态（默认全部展开）
  const [expandedBrands, setExpandedBrands] = useState<Set<number>>(new Set<number>());
  // P1：任意 Shopify URL 接入
  const [urlDiscovering, setUrlDiscovering] = useState(false);
  const [urlDiscoverSummary, setUrlDiscoverSummary] = useState<string | null>(null);
  // P0：限流/挑战冷却截止时间（ms），供接入面板显示倒计时并禁用重复提交
  const [urlDiscoverCooldownUntil, setUrlDiscoverCooldownUntil] = useState<number | null>(null);

  // P3-A1：市场级折叠 + 站内搜索
  const [expandedMarkets, setExpandedMarkets] = useState<Set<string>>(new Set<string>());
  const [searchText, setSearchText] = useState('');
  const toggleMarketExpand = (key: string) => {
    setExpandedMarkets(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };

  // P3-A2：站点编辑（轻量内联表单）
  const [editingSite, setEditingSite] = useState<DiscoveredSite | null>(null);
  const [editRegion, setEditRegion] = useState('');
  const [editLocale, setEditLocale] = useState('');
  const [editActive, setEditActive] = useState(true);
  const [savingSite, setSavingSite] = useState(false);
  const openEditSite = (site: DiscoveredSite) => {
    setEditingSite(site);
    setEditRegion(site.region || '');
    setEditLocale(site.locale || '');
    setEditActive(!!site.is_active);
  };
  const handleSaveSite = async () => {
    if (!editingSite) return;
    setSavingSite(true);
    try {
      await updateSite(editingSite.id, { region: editRegion, locale: editLocale, is_active: editActive });
      toast.success('站点已更新');
      setEditingSite(null);
      fetchDiscoveryData();
    } catch (e: any) {
      toast.error(e?.message || '更新失败');
    } finally {
      setSavingSite(false);
    }
  };
  const handleDeleteSite = (site: DiscoveredSite) => {
    setConfirmDialog({
      open: true,
      title: '确认删除站点',
      message: `确定要删除站点 ${site.site_url} 吗？该操作不可撤销。`,
      danger: true,
      onConfirm: async () => {
        setConfirmDialog(null);
        try {
          await deleteSite(site.id);
          toast.success('站点已删除');
          fetchDiscoveryData();
        } catch (e: any) {
          toast.error(e?.message || '删除失败');
        }
      },
    });
  };

  // P3-A3：任务详情 + 删除
  const [detailTask, setDetailTask] = useState<any | null>(null);
  const [, setDetailLoading] = useState(false);
  // T2：多选状态
  const [selectedTaskIds, setSelectedTaskIds] = useState<Set<string>>(new Set());
  const [batchDeleting, setBatchDeleting] = useState(false);
  // T3：确认弹窗状态
  const [confirmDialog, setConfirmDialog] = useState<{ open: boolean; title: string; message: string; danger: boolean; onConfirm: () => void } | null>(null);
  const openTaskDetail = async (taskId: string) => {
    setDetailLoading(true);
    setDetailTask({ id: taskId, loading: true });
    try {
      const d = await getTaskDetail(taskId);
      setDetailTask({ ...d, loading: false });
    } catch (e: any) {
      setDetailTask({ id: taskId, loading: false, error: e?.message || '加载失败' });
    } finally {
      setDetailLoading(false);
    }
  };
  const handleDeleteTask = (taskId: string) => {
    setConfirmDialog({
      open: true,
      title: '确认删除任务',
      message: '确定要删除该爬取任务记录吗？关联的产品数据将保留（仅解除任务关联），报告与分析结果将被一并删除。此操作不可撤销。',
      danger: true,
      onConfirm: async () => {
        setConfirmDialog(null);
        try {
          await deleteTask(taskId);
          toast.success('任务记录已删除');
          setSelectedTaskIds(prev => { const next = new Set(prev); next.delete(taskId); return next; });
          setDetailTask(null);
          fetchTasks();
        } catch (e: any) {
          toast.error(e?.message || '删除失败');
        }
      },
    });
  };

  // T2：多选 toggle
  const toggleTaskSelect = (id: string) => {
    setSelectedTaskIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  const toggleTaskSelectAll = () => {
    if (selectedTaskIds.size === tasks.length) {
      setSelectedTaskIds(new Set());
    } else {
      setSelectedTaskIds(new Set(tasks.map(t => String(t.task_id || t.id))));
    }
  };

  // T2：批量删除
  const handleBatchDeleteTasks = () => {
    if (selectedTaskIds.size === 0) return;
    setConfirmDialog({
      open: true,
      title: `批量删除 ${selectedTaskIds.size} 条任务`,
      message: `确定要删除选中的 ${selectedTaskIds.size} 条爬取任务记录吗？关联的产品数据将保留（仅解除任务关联），报告与分析结果将被一并删除。此操作不可撤销。`,
      danger: true,
      onConfirm: async () => {
        setConfirmDialog(null);
        setBatchDeleting(true);
        try {
          await batchDeleteTasks(Array.from(selectedTaskIds));
          toast.success(`已批量删除 ${selectedTaskIds.size} 条任务记录`);
          setSelectedTaskIds(new Set());
          fetchTasks();
        } catch (e: any) {
          toast.error(e?.message || '批量删除失败');
        } finally {
          setBatchDeleting(false);
        }
      },
    });
  };

  // A1：任务重跑（按原任务配置创建新任务，历史保留）
  const [rerunningId, setRerunningId] = useState<string | null>(null);
  const handleRerunTask = async (taskId: string) => {
    if (crawlActive) { toast.error('已有爬取进行中，请先等待完成或取消'); return; }
    setRerunningId(taskId);
    try {
      const res: any = await rerunTask(taskId);
      const tid = res?.taskId ?? res?.data?.taskId;
      if (tid) setActiveTask(tid);
      else setCrawlActive(true);
      setDetailTask(null);
      const skipped: number[] = res?.skippedSiteIds || [];
      toast.success(skipped.length
        ? `重跑已启动（${skipped.length} 个原站点已失效被跳过）`
        : '重跑已启动（按原任务范围）');
      setTimeout(fetchTasks, 1000);
    } catch (e: any) {
      console.error('重跑失败:', e?.message || e);
      toast.error(e?.message || '重跑失败，请稍后重试');
    } finally {
      setRerunningId(null);
    }
  };

  // A1：任务范围编辑（仅非运行中任务；编辑的是「下次重跑的范围」）
  const [editingTask, setEditingTask] = useState<CrawlTask | null>(null);
  const [editTaskRegions, setEditTaskRegions] = useState<string[]>([]);
  const [editTaskTypes, setEditTaskTypes] = useState<string[]>([]);
  const [savingTask, setSavingTask] = useState(false);
  const openEditTask = (task: CrawlTask) => {
    const cfg: any = task.config || {};
    setEditingTask(task);
    setEditTaskRegions(Array.isArray(cfg.regions) && cfg.regions.length ? cfg.regions : ['US']);
    setEditTaskTypes(Array.isArray(cfg.types) && cfg.types.length ? cfg.types : ['product', 'blog']);
  };
  const handleSaveTask = async () => {
    if (!editingTask) return;
    if (!editTaskRegions.length) { toast.error('至少保留一个区域'); return; }
    if (!editTaskTypes.length) { toast.error('至少保留一种数据类型'); return; }
    setSavingTask(true);
    try {
      await updateTask(String(editingTask.task_id || editingTask.id), {
        regions: editTaskRegions, types: editTaskTypes,
      });
      toast.success('任务范围已更新（重跑时生效）');
      setEditingTask(null);
      fetchTasks();
    } catch (e: any) {
      console.error('编辑任务失败:', e?.message || e);
      toast.error(e?.message || '编辑任务失败，请稍后重试');
    } finally {
      setSavingTask(false);
    }
  };

  /* E30: 判断某品牌是否为当前活跃处理品牌 */
  const isActiveBrand = useCallback((brand: string | undefined) => {
    return !!brand && brand === wsProgress?.brand;
  }, [wsProgress]);

  /* ---- WebSocket（P3-4）：连接与进度摄入已收敛至 crawlProgressStore 单例，
     本页不再持有 useWebSocket / 本地进度 state ---- */

  /* ---- 进度对账（自愈，P3-4）：已收敛至 crawlProgressStore 单例的单一轮询，
     本页不再持有重复的对账逻辑 ---- */

  /* ---- 数据加载 ---- */
  /* 阶段4(#434/P-UI-2)：任务历史接入共享 Pagination —— 此前固定 getCrawlTasks(1, 50)
     只能看最近 50 条且无翻页；现改为服务端分页（后端 /crawl/tasks 原生支持 page/pageSize/total）。 */
  const [taskPage, setTaskPage] = useState(1);
  const [taskPageSize, setTaskPageSize] = useState(20);
  const fetchTasks = useCallback(async () => {
    setLoading(true);
    setTasksError(null);
    try {
      const data = await getCrawlTasks(taskPage, taskPageSize);
      const list = data?.data || [];
      setTasks(list);
      setPagination(data);
      // 删除/批量删除后当前页可能被删空：自动回退上一页（page=1 时保持空态）
      if (list.length === 0 && taskPage > 1) {
        setTaskPage(p => Math.max(1, p - 1));
      }
      // A3（Issue A 双信号收尾）：终态对账 —— 若当前 active 任务在 DB 已是终态，
      // 但 wsProgress 仍陈旧（残留进行中 / 空 / 与任务行不一致），经**单一写者**
      // ingestProgress 把横幅翻到与任务行一致，消除「状态条 / 任务行不一致」。
      // 与 store 内单一对账轮询共用同一写者（latest-wins），不另立数据源。
      const snap = getSnapshot();
      if (snap.activeTaskId) {
        const active = list.find((t: any) => String(t.task_id) === String(snap.activeTaskId));
        if (active) {
          const STAGE_MAP: Record<string, string> = { completed: 'done', failed: 'error', cancelled: 'cancelled' };
          const stage = STAGE_MAP[active.status];
          const isTerminalStage = stage === 'done' || stage === 'error' || stage === 'cancelled';
          const stale = !snap.progress
            || !['done', 'error', 'cancelled'].includes(snap.progress.stage as any)
            || (snap.progress.stage !== stage);
          if (stage && isTerminalStage && stale) {
            ingestProgress({
              brand: 'system',
              stage: stage as any,
              progress: 100,
              productsCompleted: active.total_products || 0,
              productsTotal: active.total_products || 0,
              message:
                stage === 'done'
                  ? `爬取完成 · 共 ${active.total_products || 0} 个产品入库`
                  : stage === 'error'
                    ? (active.error_message || '爬取异常')
                    : '爬取已取消',
            } as any);
          }
        }
      }
    } catch (e: any) {
      // 加载失败 ≠ 空态：明确报错 + 提供重试，避免用户误以为"没有任务"
      setTasksError(e?.message || '加载爬取任务失败，请检查后端连接');
    } finally {
      setLoading(false);
    }
  }, [taskPage, taskPageSize]);
  /* P3-4：进度进入终态 → 刷新任务列表（原 onProgress 终态内 fetchTasks 行为等价迁移） */
  useEffect(() => {
    if (wsProgress && ['done', 'error', 'cancelled'].includes(wsProgress.stage as any)) {
      fetchTasks();
    }
  }, [wsProgress?.stage, fetchTasks]);

  /* #601 收尾：WS 重连自愈后（reconnectNonce 自增），重新拉取任务历史，
     丢弃可能存在的幽灵行（如后端恢复前的脏任务记录）。仅在 nonce>0（发生过至少一次重连）时触发，
     避免与下方挂载即拉取（L332）重复。 */
  useEffect(() => {
    if (reconnectNonce > 0) fetchTasks();
  }, [reconnectNonce, fetchTasks]);

  const fetchDiscoveryData = useCallback(async () => {
    setSitesError(null);
    try {
      const [sitesRes, regionsRes] = await Promise.all([getSites(), getRegions()]);
      setSites(sitesRes?.data || []);
      // N4 修复：getRegions() 经 axios 拦截器已返回响应体 { data: [...] }，
      // 之前多解一层 .data 导致 regions 恒为 []，快速模式区域勾选区空白。
      setRegions(regionsRes?.data || []);
    } catch (e: any) {
      setSitesError(e?.message || '加载站点/区域数据失败');
    }
  }, []);
  useEffect(() => { fetchTasks(); fetchDiscoveryData(); }, [fetchTasks, fetchDiscoveryData]);

  /* ---- 操作处理 ---- */
  const handleStartCrawl = async () => {
    const hasSites = selectedSiteIds.length > 0;
    const hasBrands = selectedBrands.length > 0;
    const hasRegions = selectedRegions.length > 0;
    // 「无显式范围」= 显式全量爬取意图（按钮文案即"全部 N 个活跃站点"）；
    // 仅当连活跃站点都没有时才 fail-fast，避免"点了没反应"（T6/P-UX-1）。
    const fallbackAll = !hasSites && !hasBrands && !hasRegions;
    if (fallbackAll && activeSites.length === 0) {
      toast.warning('暂无可用活跃站点，请先执行站点扫描或手动选择爬取范围');
      return;
    }
    setStarting(true);
    try {
      // v5：合并模式 —— 品牌与站点同时勾选时两者都传，后端合并解析：
      //   · 显式 siteIds → 精确爬这些站点
      //   · brands → 对没有显式站点的品牌自动补主站（避免"勾了品牌但只传了1个站点导致其他品牌被丢"）
      const payload: Record<string, any> = { types: selectedTypes };
      if (hasSites) payload.siteIds = selectedSiteIds;
      if (hasBrands) payload.brands = selectedBrands;
      if (hasRegions) payload.regions = selectedRegions;
      // 无显式站点/品牌 = 显式全量（allBrands:true）；后端 R1 fail-fast 要求不可静默空 payload，
      // 否则 /start 返回 400「爬取范围不明确」。
      if (!hasSites && !hasBrands) payload.allBrands = true;
      const res: any = await startCrawl(payload);
      // 记录本次任务 id，供进度对账精确匹配（避免误用历史任务）
      const tid = res?.taskId ?? res?.data?.taskId;
      if (tid) setActiveTask(tid);
      else setCrawlActive(true);
      setSelectedSiteIds([]);
      // #604：toast 精确表达「实际生效范围」—— 这是用户感知与实际行为对齐的关键
      const scopeText = hasSites
        ? (hasBrands
            ? `已选 ${selectedSiteIds.length} 个站点 + ${selectedBrands.length} 个品牌（v5 合并：其余品牌主站自动补齐）`
            : `已选 ${selectedSiteIds.length} 个站点`)
        : hasBrands
          ? `已选 ${selectedBrands.length} 个品牌（每品牌主站）`
          : fallbackAll
            ? '全部活跃站点（默认全量）'
            : `已选 ${selectedRegions.length} 个区域`;
      toast.success(`爬取任务已启动（${scopeText}）`);
      setTimeout(fetchTasks, 1000);
    } catch (e: any) {
      // 阶段5(T6/P-UX-1)：补 toast 残点 —— 请求类异常拦截器已弹（总线层同文案 2.5s 去重，不会双弹），
      // 此处兜底覆盖非请求类异常（如响应解析/本地逻辑抛错），根除「点了启动没反应」。
      toast.error(e?.message || '启动爬取失败');
      console.error('启动爬取失败:', e?.message || e);
    } finally {
      setStarting(false);
    }
  };

  const handleResumeCrawl = async () => {
    setResuming(true);
    try {
      // 统一走 apiClient（resumeCrawl）：失败会经拦截器自动弹 toast，不再静默吞错
      // 续跑前先定位「待续跑」任务，记录其 id 供进度对账精确匹配
      const tasksRes: any = await getCrawlTasks(1, 5);
      const prevTask = (tasksRes?.data || []).find(
        (t: any) => t.status === 'running' || t.status === 'cancelled',
      );
      if (prevTask) setActiveTask(prevTask.task_id);
      else setCrawlActive(true);
      await resumeCrawl();
      toast.success('断点续跑已启动');
      setTimeout(fetchTasks, 1000);
    } catch (e: any) {
      // 拦截器已弹错误 toast；此处仅留日志便于排查（如"没有可恢复的爬取任务"）
      console.error('续跑爬取失败:', e?.message || e);
    } finally {
      setResuming(false);
    }
  };

  const handleCancelCrawl = async () => {
    setCancelling(true);
    try {
      // 走 apiClient（cancelCrawl）：失败自动弹 toast；保留断点供「继续上次爬取」
      await cancelCrawl();
      // 标记活跃，使进度对账能在 DB 变为 cancelled 时把 UI 一并置为终态
      setCrawlActive(true);
      toast.success('已发送取消信号，将在当前「品牌×区域」组完成后停止并保留断点');
      setTimeout(fetchTasks, 1000);
      // A3：取消后 ~3s 乐观置 cancelled —— 若后端/爬取卡住、未在 WS 或单一对账轮询中
      // 翻终态，经**单一写者** ingestProgress 把横幅翻为 cancelled，避免状态条长期停在
      // 「进行中」；若已终态则跳过（latest-wins 幂等）。
      setTimeout(() => {
        const snap = getSnapshot();
        if (!snap.progress || !['done', 'error', 'cancelled'].includes(snap.progress.stage as any)) {
          ingestProgress({
            brand: 'system', stage: 'cancelled', progress: 0,
            productsCompleted: 0, productsTotal: 0, message: '爬取已取消',
          } as any);
        }
      }, 3000);
    } catch (e: any) {
      console.error('取消爬取失败:', e?.message || e);
    } finally {
      setCancelling(false);
    }
  };

  const handleDiscoverAll = async () => {
    setDiscovering(true);
    try {
      await discoverAllSites();
      setLastDiscoveredAt(formatDate(new Date(), { timeOnly: true }));
      toast.success('全品牌站点扫描已启动，结果将自动刷新');
      await fetchDiscoveryData();
    } catch (e: any) {
      // 阶段5(T6/P-UX-1)：同 handleStartCrawl，toast 兜底 + 总线层去重防双弹
      toast.error(e?.message || '扫描站点失败');
      console.error('扫描站点失败:', e?.message || e);
    } finally {
      setDiscovering(false);
    }
  };

  const handleDiscoverBrand = async (brandId: number) => {
    setDiscovering(true);
    try {
      // 统一走 apiClient（discoverBrandSites）：失败自动 toast，不再静默吞错
      await discoverBrandSites(brandId);
      setLastDiscoveredAt(formatDate(new Date(), { timeOnly: true }));
      await fetchDiscoveryData();
    } catch (e: any) {
      // 阶段5(T6/P-UX-1)：toast 兜底（总线层去重防与拦截器双弹）
      toast.error(e?.message || `品牌 ${brandId} 扫描失败`);
      console.error(`品牌 ${brandId} 扫描失败:`, e?.message || e);
    } finally {
      setDiscovering(false);
    }
  };

  /* ---- P1：任意 Shopify URL 接入 ---- */
  const handleDiscoverUrls = async (urls: string[]) => {
    if (urlDiscovering) return; // 防止重复点击造成并发接入任务
    setUrlDiscovering(true);
    setUrlDiscoverSummary(null);
    try {
      const res = await discoverSites(urls);
      const results = res?.results || [];
      const okOnes = results.filter(r => r.ok);
      const rejected = results.filter(r => !r.ok);
      const lines: string[] = [];
      if (okOnes.length) {
        lines.push(`✅ 接入成功 ${okOnes.length} 个：` + okOnes
          .map(r => {
            const base = `${r.brandName}${r.brandCreated ? '（新品牌）' : ''} · 新发现 ${r.newAlerts?.length || 0} 个站点${r.degraded ? '（部分站点待补）' : ''}`;
            const v = r.verification;
            if (!v) return base;
            // P2：cooldown / stale 不伪装成「已验证」，用户能看到证据来源与取证日。
            const state = v.state === 'fresh' ? '已验证'
              : v.state === 'cooldown' ? '限流冷却中·数据待验证'
              : '待验证（旧证据）';
            const source = v.source === 'tier2-proxy' ? '出口代理'
              : v.source === 'tier1-direct' ? '直连' : '';
            const at = v.lastSuccessMs ? ` · 取证 ${new Date(v.lastSuccessMs).toISOString().slice(0, 10)}` : '';
            return `${base} · ${state}${source ? `（${source}）` : ''}${at}`;
          })
          .join('；'));
      }
      if (rejected.length) {
        lines.push(`未接入 ${rejected.length} 个：` + rejected
          .map(r => {
            if (r.status === 'rate_limited' || r.status === 'challenged' || r.status === 'budget_exceeded') {
              return `${r.url}（${r.reason || '站点暂时不可用'}）`;
            }
            return `${r.url}（${r.reason || '未知原因'}）`;
          })
          .join('；'));
      }
      setUrlDiscoverSummary(lines.join('\n') || '无结果');
      const cooldowns = results
        .map(r => {
          if (r.cooldownUntil) return Date.parse(r.cooldownUntil);
          if (r.retryAfterMs) return Date.now() + r.retryAfterMs;
          return 0;
        })
        .filter(n => Number.isFinite(n) && n > Date.now());
      setUrlDiscoverCooldownUntil(cooldowns.length ? Math.max(...cooldowns) : null);
      if (okOnes.length) {
        toast.success(`已接入 ${okOnes.length} 个 Shopify 站点`);
        setLastDiscoveredAt(formatDate(new Date(), { timeOnly: true }));
        await fetchDiscoveryData();
      }
    } catch (e: any) {
      const msg = e?.message || '';
      const friendly = /timeout of \d+ms exceeded/i.test(msg)
        ? '接入校验超时：服务器已停止继续请求以避免触发站点限流，请稍后重试。'
        : `接入失败：${msg || '网络或服务异常'}`;
      setUrlDiscoverSummary(friendly);
    } finally {
      setUrlDiscovering(false);
    }
  };

  /* ---- v5：品牌组折叠处理 ---- */
  const toggleBrandExpand = (brandId: number) => {
    setExpandedBrands(prev => {
      const next = new Set(prev);
      if (next.has(brandId)) next.delete(brandId); else next.add(brandId);
      return next;
    });
  };

  /* ---- v4：站点级勾选处理 ---- */
  const toggleSite = (id: number) => {
    setSelectedSiteIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  };
  const toggleAllForBrand = (brandSites: DiscoveredSite[]) => {
    const ids = brandSites.map(s => s.id);
    const allSelected = ids.every(id => selectedSiteIds.includes(id));
    setSelectedSiteIds(prev => {
      if (allSelected) return prev.filter(x => !ids.includes(x));
      // 只新增「已验证可达」的站点
      const addable = ids.filter(id =>
        !prev.includes(id) && (() => {
          const s = brandSites.find(x => x.id === id);
          return !!s && (!!s.is_active);
        })()
      );
      return [...prev, ...addable];
    });
  };

  // #264: toggle a whole market (region) — selects/deselects all its language sites at once.
  const toggleMarket = (marketSites: DiscoveredSite[]) => {
    const ids = marketSites.map(s => s.id);
    const allSelected = ids.length > 0 && ids.every(id => selectedSiteIds.includes(id));
    setSelectedSiteIds(prev => {
      if (allSelected) return prev.filter(x => !ids.includes(x));
      const addable = ids.filter(id =>
        !prev.includes(id) && (() => {
          const s = marketSites.find(x => x.id === id);
          return !!s && (!!s.is_active);
        })()
      );
      return [...prev, ...addable];
    });
  };

  /* ---- 派生数据 ---- */
  const activeSites = sites.filter(s => !!s.is_active);
  // #264: aggregate by (brand, region) into "market" cards. Same-market multilingual
  // sites (e.g. ca en/fr) merge into one card; checking the market selects all its
  // language sites (backend de-dups products via canonical site).
  // P1：品牌组改为「数据驱动」—— 不再由写死的 BRAND_OPTIONS 枚举站点归属，
  //     URL 接入的新品牌（brand_id > 4）同样可见/可勾选；已知品牌沿用原色与排序。
  const knownBrandById = new Map<number, BrandOptionLike>(BRAND_OPTIONS.map(b => [b.brandId, b]));
  const NEW_BRAND_PALETTE = ['#8b5cf6', '#ec4899', '#10b981', '#f59e0b', '#06b6d4', '#84cc16'];
  const brandIdsInSites: number[] = [];
  for (const s of sites) if (!brandIdsInSites.includes(s.brand_id)) brandIdsInSites.push(s.brand_id);
  brandIdsInSites.sort((a, b) => {
    const ka = knownBrandById.has(a) ? 0 : 1;
    const kb = knownBrandById.has(b) ? 0 : 1;
    return ka !== kb ? ka - kb : a - b; // 已知 4 品牌在前（原顺序≈id 序），新品牌按 id 排后
  });
  const sitesByBrand: BrandGroup[] = brandIdsInSites
    .map((brandId, idx) => {
      const list = sites.filter(s => s.brand_id === brandId);
      const known = knownBrandById.get(brandId);
      const brandName = list[0]?.brand_name || `品牌 #${brandId}`;
      const brand = known ?? {
        value: brandName.toLowerCase(),
        label: brandName,
        color: NEW_BRAND_PALETTE[idx % NEW_BRAND_PALETTE.length],
        brandId,
      };
      // P2：优先按持久化 market_group 分组（后端迁移 012 + 发现层维护）；
      //     老数据/未回填行回退到运行时 (brand,region) 聚合，行为等价。
      const byMarket = new Map<string, { region: string; key: string; marketGroup: string | null; sites: DiscoveredSite[] }>();
      for (const s of list) {
        const key = s.market_group || `${s.brand_id}:${s.region}`;
        if (!byMarket.has(key)) byMarket.set(key, { region: s.region, key, marketGroup: s.market_group ?? null, sites: [] });
        byMarket.get(key)!.sites.push(s);
      }
      const markets = Array.from(byMarket.values())
        .sort((a, b) => a.region.localeCompare(b.region))
        .map(({ region, key, marketGroup, sites: ms }) => {
          const sorted = ms.slice().sort((a, b) => {
            // P2：树根（parent_site_id 为 null 的规范站）排最前
            const ra = a.parent_site_id == null ? 1 : 0;
            const rb = b.parent_site_id == null ? 1 : 0;
            if (ra !== rb) return rb - ra;
            const ea = (a.locale || '').startsWith('en') ? 1 : 0;
            const eb = (b.locale || '').startsWith('en') ? 1 : 0;
            if (ea !== eb) return eb - ea;
            return (b.is_primary ? 1 : 0) - (a.is_primary ? 1 : 0);
          });
          return { region, key, marketGroup, sites: sorted };
        });
      return { brand, list, markets };
    })
    .filter(g => g.list.length > 0);

  const selectedBrandSet = new Set(
    activeSites.filter(s => selectedSiteIds.includes(s.id)).map(s => s.brand_id)
  );
  const selectedRegionSet = new Set(
    activeSites.filter(s => selectedSiteIds.includes(s.id)).map(s => s.region)
  );

  const hasCheckpoint = tasks.some(t => t.status === 'running' || t.status === 'cancelled');
  const isEmpty = !loading && tasks.length === 0 && !tasksError;

  /* ==================== 渲染 ==================== */

  return {
    discoverExpanded, setDiscoverExpanded, lastDiscoveredAt, sitesError,
    discovering, sites, sitesByBrand, selectedSiteIds,
    expandedBrands, selectedBrandSet, selectedRegionSet, activeSites,
    handleDiscoverAll, fetchDiscoveryData, toggleBrandExpand, handleDiscoverBrand,
    toggleAllForBrand, toggleMarket, toggleSite, handleDiscoverUrls,
    urlDiscovering, urlDiscoverSummary, urlDiscoverCooldownUntil, expandedMarkets, toggleMarketExpand,
    searchText, setSearchText, openEditSite, handleDeleteSite,
    selectedBrands, setSelectedBrands, regions, selectedRegions,
    setSelectedRegions, selectedTypes, setSelectedTypes, starting,
    resuming, hasCheckpoint, handleStartCrawl, handleResumeCrawl,
    wsProgress, brandProgress, isActiveBrand, handleCancelCrawl,
    cancelling, loading, tasksError, isEmpty, fetchTasks,
    tasks, pagination, rerunningId, crawlActive,
    selectedTaskIds, toggleTaskSelect, toggleTaskSelectAll, openTaskDetail,
    handleRerunTask, openEditTask, handleDeleteTask, handleBatchDeleteTasks,
    batchDeleting, taskPage, taskPageSize, setTaskPage,
    setTaskPageSize, editingSite, editRegion, editLocale,
    editActive, savingSite, setEditRegion, setEditLocale,
    setEditActive, setEditingSite, handleSaveSite, editingTask,
    editTaskRegions, editTaskTypes, savingTask, setEditTaskRegions,
    setEditTaskTypes, setEditingTask, handleSaveTask, detailTask,
    setDetailTask, confirmDialog, setConfirmDialog
  };
}
