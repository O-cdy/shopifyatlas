/**
 * 商品与内容页控制器（阶段7 #432 / 3.2-#1）
 *
 * 从 Products.tsx（715 行智能容器）抽离的全部非渲染逻辑：
 * 筛选 state / 分页 / 产品与博客数据加载 / 内联编辑 / 溯源复核 / 行业配置 / 删除。
 * 页面退化为纯视图壳，仅消费本 hook 的返回值（对齐 useDashboardData / useCrawlController）。
 * 注：路由跳转（onNavigate）属视图职责，由页面自行透传，本 hook 不持有。
 */

import { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import {
  getProducts, getProductSource, verifyProductSource, updateProduct,
  deleteProduct, batchDeleteProducts, productsExportUrl,
  getBlogs, getProductFacets,
  listIndustryConfigs, getIndustryConfig,
} from '../services/api';
import { useRegion } from '../context/RegionContext';
import type { Product, PaginatedResponse, IndustryConfig } from '../services/types';
import { toast } from '../components/toastStore';
import { useConfirm } from '../hooks/useConfirm';
import { useScopeParam, useIndustryAdapter } from './useIndustryAdapter';
import {
  adapterDimensionsToDisplayColumns,
  getAdapterFieldValue,
  splitAdapterFilterFields,
} from '../lib/adapterView';
import { type CenterTab } from '../components/products/constants';

export const FILTERS_STORAGE_KEY = 'ci:products:filters';

export const DEFAULT_PRODUCT_FILTERS = {
  search: '', brand: '', category: '', sub_category: '', type: '',
  quality: '', sortBy: 'last_crawled_at', sortOrder: 'DESC',
  region: '',
};

export function useProductsController() {
  const { region } = useRegion();
  /** S2：只读 ?p 作用域；无 p 时所有请求与组件保持 legacy 行为 */
  const scopeP = useScopeParam();
  const industry = useIndustryAdapter(scopeP);
  const [activeTab, setActiveTab] = useState<CenterTab>('product');
  const [overviewOpen, setOverviewOpen] = useState(true);
  const [seoOpen, setSeoOpen] = useState(false);
  const [products, setProducts] = useState<Product[]>([]);
  /** 非动态模式：服务端过滤后的「全量集合」(pageSize 5000)，用于品牌分组。
   *  若不单独拉取，productsByBrand 只能聚合当前页 50 条，按 last_crawled_at DESC
   *  排序时首页被单一品牌(如 Anker)占满 → UI 仅渲染 1 个品牌组，误判"只能看单一品牌"。 */
  const [fullSet, setFullSet] = useState<Product[]>([]);
  const [pagination, setPagination] = useState<PaginatedResponse<Product> | null>(null);
  const [loading, setLoading] = useState(false);
  /** P2-c：产品加载失败错误态 */
  const [loadError, setLoadError] = useState<string | null>(null);

  /* G1 服务端分页状态（复用 Pagination.tsx，后端 /api/products 原生支持 page/pageSize） */
  const [page, setPage] = useState(1);
  const [pageSize, setPageSizeState] = useState(50);
  /** 列表区容器 ref：翻页后平滑滚动到列表区顶部（而非整页最顶），让用户从新一页第一条看起 */
  const productListRef = useRef<HTMLDivElement>(null);
  /** P3-1（UX-5）：产品列表视图模式（表格 / 卡片），复用 BlogList F3 双视图 */
  const [viewMode, setViewMode] = useState<'table' | 'card'>('table');

  // 博客 / SEO Tab 用：区域全量数据（不受产品筛选影响）
  const [auxProducts, setAuxProducts] = useState<Product[]>([]);
  /** P2：SEO 区域全量加载失败错误态（原静默降级为 []，吞错致 SEO Tab 误显空）。 */
  const [auxError, setAuxError] = useState<string | null>(null);
  // 博客 Tab 徽章计数：博客已收口到独立 blogs 表，需单独查总数（不再从 products.blogs 派生）
  const [blogTotal, setBlogTotal] = useState(0);

  const [filters, setFilters] = useState(() => {
    try {
      const saved = localStorage.getItem(FILTERS_STORAGE_KEY);
      if (saved) return JSON.parse(saved);
    } catch {/* ignore */}
    return { ...DEFAULT_PRODUCT_FILTERS };
  });

  // v3: 是否有活跃筛选（控制"重置"按钮显隐）
  const hasActiveFilters = !!(filters.brand || filters.category || filters.type || filters.sub_category || filters.quality || filters.region || filters.search);

  // v5：品牌折叠状态
  const [expandedBrands, setExpandedBrands] = useState<Set<number>>(new Set());
  // v5：内联编辑状态
  const [saveStatus, setSaveStatus] = useState<Record<number, 'saving' | 'ok' | 'err'>>({});

  /* ---- 溯源弹窗状态 ---- */
  const [sourceModal, setSourceModal] = useState<{
    product: Product | null; name: string; url: string | null; sourceDataPath: string | null;
    rawData: any; crawlResultId?: number | null; region?: string | null; lastCrawledAt?: string | null;
    origin?: { x: number; y: number } | null;
  } | null>(null);
  const [sourceLoading, setSourceLoading] = useState(false);
  const [verifyState, setVerifyState] = useState<{ loading: boolean; result: any | null }>({ loading: false, result: null });
  const [reviewedIds, setReviewedIds] = useState<number[]>(() => {
    try { const s = localStorage.getItem('ci:products:reviewed'); return s ? JSON.parse(s) : []; } catch { return []; }
  });

  // P1：产品多选 + 批量删除 + 导出
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [batchDeleting, setBatchDeleting] = useState(false);

  // 阶段3(T1/P-CRUD-1)：手动新增产品弹窗
  const [createModalOpen, setCreateModalOpen] = useState(false);
  /** 阶段5(#430/P-CRUD-2)：变体管理弹窗（仅持有产品 id，变体数据由弹窗内现取） */
  const [variantsModalProductId, setVariantsModalProductId] = useState<number | null>(null);

  /* ==================== G4：行业字段配置（动态渲染 + 确认 UX） ==================== */
  const DEFAULT_INDUSTRY = 'portable_power'; // 默认种子：走硬编码表（零变化）
  const [configList, setConfigList] = useState<Array<{ industry_key: string; display_name: string; auto_generated: number }>>([]);
  const [activeKey, setActiveKey] = useState<string>(DEFAULT_INDUSTRY);
  const [activeConfig, setActiveConfig] = useState<IndustryConfig | null>(null);
  const [dynFilter, setDynFilter] = useState<Record<string, string>>({});
  const [configModalOpen, setConfigModalOpen] = useState(false);

  /** 加载行业配置摘要列表 */
  const loadConfigList = useCallback(async () => {
    try {
      const res = await listIndustryConfigs();
      const list = (res?.data as any[]) || [];
      setConfigList(list);
      if (!list.some(c => c.industry_key === activeKey)) setActiveKey(DEFAULT_INDUSTRY);
    } catch { /* toast handled */ }
  }, [activeKey]);

  /** 加载当前激活行业的配置明细（display_columns / filter_fields / spec_schema） */
  const loadActiveConfig = useCallback(async (key: string) => {
    try {
      const res = await getIndustryConfig(key);
      setActiveConfig(res?.data ?? null);
    } catch {
      // 兜底：种子缺失时回退硬编码路径
      setActiveConfig(null);
    }
  }, []);

  useEffect(() => { loadConfigList(); }, [loadConfigList]);
  useEffect(() => { loadActiveConfig(activeKey); }, [activeKey, loadActiveConfig]);

  /** G4 旧路径：手动切换行业配置且非默认种子（默认 UI 零变化） */
  const isLegacyDynamic = !!activeConfig && activeKey !== DEFAULT_INDUSTRY;

  /** S2 新路径：项目作用域 adapter 驱动维度（无 p 时为 null，legacy 零变化） */
  const scopeAdapter = industry.adapter;
  const adapterFilterView = useMemo(
    () => scopeAdapter ? splitAdapterFilterFields(scopeAdapter.filterFields) : { core: [], dynamic: [] },
    [scopeAdapter],
  );
  const adapterDisplayColumns = useMemo(
    () => scopeAdapter ? adapterDimensionsToDisplayColumns(scopeAdapter.dimensions) : [],
    [scopeAdapter],
  );

  /** 统一动态视图契约：旧 G4 配置优先，其次 S2 adapter */
  const effectiveDynamicFields = isLegacyDynamic ? (activeConfig!.filter_fields || []) : adapterFilterView.dynamic;
  const effectiveDisplayColumns = isLegacyDynamic
    ? activeConfig!.display_columns
    : (adapterDisplayColumns.length ? adapterDisplayColumns : undefined);
  const isFilterDynamic = effectiveDynamicFields.length > 0;

  /** 切换项目时清空 spec 级筛选与核心筛选，避免把 A 项目的筛选条件带到 B 项目 */
  useEffect(() => {
    setDynFilter({});
    setFilters({ ...DEFAULT_PRODUCT_FILTERS });
  }, [scopeP]);

  /** 动态模式：客户端按 dynFilter 过滤已加载产品（spec 字段）。
   *  必须 useMemo：本值最终流入 BrandTable 的虚拟滚动 resetSignal，
   *  若每次渲染都产出新数组引用，会触发「reset→setState→重渲染」自激循环
   *  （React 报 Maximum update depth exceeded ... in <tr>）。 */
  const matchesDynamicFilter = useCallback((p: Product) => (
    effectiveDynamicFields.every((f) => {
      const v = dynFilter[f.key];
      if (!v) return true;
      const val = getAdapterFieldValue(p, f.key);
      if (f.type === 'number') return Number(val) >= Number(v);
      if (f.type === 'boolean') return String(val) === v;
      return String(val ?? '').includes(String(v));
    })
  ), [effectiveDynamicFields, dynFilter]);

  const dynamicFiltered = useMemo(() => (
    isFilterDynamic ? products.filter(matchesDynamicFilter) : products
  ), [isFilterDynamic, products, matchesDynamicFilter]);

  const dynamicFullSet = useMemo(() => (
    isFilterDynamic ? fullSet.filter(matchesDynamicFilter) : fullSet
  ), [isFilterDynamic, fullSet, matchesDynamicFilter]);

  const handleDynFilterChange = (k: string, v: string) =>
    setDynFilter(prev => ({ ...prev, [k]: v }));
  const handleDynReset = () => setDynFilter({});

  const handleSwitchIndustry = (key: string) => {
    setDynFilter({});
    setActiveKey(key);
  };

  useEffect(() => {
    try { localStorage.setItem(FILTERS_STORAGE_KEY, JSON.stringify(filters)); } catch {}
  }, [filters]);

  // R6-FIX: 支持 overrideParams 解决 onChange 中 stale closure 竞态条件。
  // onChange 调用 setFilters 后立刻调 fetchProducts(override) 时，
  // 闭包中的 filters 还是旧值（React state 异步批量更新）；
  // 显式传入新值可绕过闭包延迟，避免"发旧参数请求→被正确请求覆盖/反覆盖"的竞态。
  // R7-FIX: override 同时支持传入 region（区域切换时 RegionSwitcher 回调拿到的是新 region，
  // 但 fetchProducts 闭包捕获的是旧 region；把 region 也纳入 override + deps，杜绝切换区域后请求旧区域）。
  // S2-FIX: 增加序号守卫——保存后 fetchProducts 与初始/筛选中的在途请求可能乱序返回，
  // 旧响应若后到会把 UI 回滚成旧值（冒烟实证：PUT 已写库但表格仍显示原名）。
  const productsSeqRef = useRef(0);
  const fetchProducts = useCallback(async (overrideParams?: Partial<typeof filters> & { region?: string; page?: number; pageSize?: number }) => {
    const seq = ++productsSeqRef.current;
    setLoading(true);
    try {
      const effective = { ...filters, ...overrideParams };
      const regionToUse = overrideParams?.region ?? region;
      const pageToUse = overrideParams?.page ?? page;
      const pageSizeToUse = overrideParams?.pageSize ?? pageSize;
      const data = await getProducts({
        search: effective.search, brand: effective.brand,
        category: effective.category, sub_category: effective.sub_category,
        type: effective.type, quality: effective.quality,
        sortBy: effective.sortBy, sortOrder: effective.sortOrder,
        region: regionToUse, page: pageToUse, pageSize: pageSizeToUse,
        p: scopeP || undefined,
      });
      if (seq !== productsSeqRef.current) return;
      setProducts(data?.data || []);
      setPagination(data);
      setLoadError(null);
    } catch (err: any) {
      if (seq !== productsSeqRef.current) return;
      console.error('加载产品失败:', err);
      setLoadError(err?.message || '加载产品失败');
    } finally {
      if (seq === productsSeqRef.current) setLoading(false);
    }
  }, [filters, region, page, pageSize, scopeP]);

  // 区域全量数据（供 SEO Tab 与其计数使用）；随区域变化刷新，不受产品筛选影响
  useEffect(() => {
    let cancelled = false;
    getProducts({ region, pageSize: 5000, p: scopeP || undefined })
      .then(r => { if (!cancelled) { setAuxProducts(r?.data || []); setAuxError(null); } })
      .catch((err: any) => { if (!cancelled) { setAuxProducts([]); setAuxError(err?.message || '加载 SEO 数据失败'); } });
    return () => { cancelled = true; };
  }, [region, scopeP]);

  // 非动态模式：拉取「服务端过滤后的全量集合」(pageSize 5000) 供品牌分组使用。
  // 复用 /api/products 同一过滤逻辑（服务端单一事实源），避免客户端重复过滤导致口径漂移；
  // 动态模式无全量客户端数据，跳过本拉取（分组退化为当前页，与历史一致）。
  // 【失效纪律】fullSet 是分组表的真实渲染源，任何写操作后都必须与 products 同步失效，
  // 否则表格会持续显示旧值（改名不生效 / 已删行不消失）。故抽为可复用的 fetchFullSet，
  // 由「筛选变化 effect」与「保存/删除后」共同驱动；seq 序号丢弃过期响应，防并发覆盖。
  const fullSetSeqRef = useRef(0);
  const fetchFullSet = useCallback(async () => {
    // 旧 G4 手动行业配置没有服务端 spec 过滤，跳过；S2 adapter 模式仍走服务端全量分组。
    if (isLegacyDynamic) { setFullSet([]); return; }
    const seq = ++fullSetSeqRef.current;
    try {
      const r = await getProducts({
        search: filters.search, brand: filters.brand,
        category: filters.category, sub_category: filters.sub_category,
        type: filters.type, quality: filters.quality,
        sortBy: filters.sortBy, sortOrder: filters.sortOrder,
        region, page: 1, pageSize: 5000,
        p: scopeP || undefined,
      });
      if (seq === fullSetSeqRef.current) setFullSet(r?.data || []);
    } catch {
      if (seq === fullSetSeqRef.current) setFullSet([]);
    }
  }, [filters, region, isLegacyDynamic, scopeP]);

  useEffect(() => { fetchFullSet(); }, [fetchFullSet]);

  /** P2：SEO 区域全量加载失败后的重试入口（供 Products SEO Tab ErrorState 使用）。 */
  const reloadAux = useCallback(() => {
    getProducts({ region, pageSize: 5000, p: scopeP || undefined })
      .then(r => { setAuxProducts(r?.data || []); setAuxError(null); })
      .catch((err: any) => { setAuxProducts([]); setAuxError(err?.message || '加载 SEO 数据失败'); });
  }, [region, scopeP]);

  // 博客总数（跨区域，独立 blogs 表）：供博客 Tab 徽章计数
  useEffect(() => {
    let cancelled = false;
    getBlogs({ pageSize: 1 })
      .then(r => { if (!cancelled) setBlogTotal(r?.meta?.total || 0); })
      .catch(() => { if (!cancelled) setBlogTotal(0); });
    return () => { cancelled = true; };
  }, [activeTab]);

  /* ---- 阶段C(#456)：筛选分面计数（各维度在「其他已选筛选」下的命中数，供下拉避免盲筛） ---- */
  const [facets, setFacets] = useState<Record<string, Record<string, number>>>({});
  useEffect(() => {
    let cancelled = false;
    getProductFacets({
      search: filters.search, brand: filters.brand, category: filters.category,
      sub_category: filters.sub_category, type: filters.type, quality: filters.quality, region,
      p: scopeP || undefined,
    })
      .then((r: any) => {
        if (!cancelled && r?.data) {
          const map: Record<string, Record<string, number>> = {};
          for (const [dim, arr] of Object.entries(r.data) as [string, Array<{ value: string; count: number }>][]) {
            map[dim] = {};
            for (const item of arr) map[dim][item.value] = item.count;
          }
          setFacets(map);
        }
      })
      .catch(() => { /* silent：分面预显失败不阻断主列表 */ });
    return () => { cancelled = true; };
  }, [filters, region, scopeP]);

  /* ---- 操作处理 ---- */
  const handleOpenSource = async (p: Product, e?: React.MouseEvent) => {
    // 捕获点击按钮的视口位置，用于将弹窗定位到点击行附近
    const btn = e?.currentTarget as HTMLElement | undefined;
    const rect = btn?.getBoundingClientRect();
    const origin = rect ? { x: rect.left + rect.width / 2, y: rect.top } : (e ? { x: e.clientX, y: e.clientY } : null);
    setSourceLoading(true);
    setVerifyState({ loading: false, result: null });
    setSourceModal({
      product: p, name: p.name, url: p.url, sourceDataPath: p.sourceDataPath || null, rawData: null,
      crawlResultId: p.crawlResultId ?? null, region: p.region ?? 'US', lastCrawledAt: p.lastCrawledAt ?? null,
      origin,
    });
    try {
      const data = await getProductSource(p.id);
      setSourceModal(prev => (prev ? {
        ...prev,
        rawData: data.rawData,
        sourceDataPath: data.sourceDataPath ?? prev.sourceDataPath,
      } : prev));
    } catch {
      setSourceModal(prev => (prev ? { ...prev, rawData: { error: '无法加载原始爬取数据' } } : prev));
    } finally {
      setSourceLoading(false);
    }
  };

  const handleVerify = async (id: number) => {
    setVerifyState({ loading: true, result: null });
    try {
      const data = await verifyProductSource(id);
      setVerifyState({ loading: false, result: data });
    } catch (error: any) {
      setVerifyState({ loading: false, result: { alive: false, note: error?.message || '复核请求失败' } });
    }
  };

  const toggleReviewed = (id: number) => {
    setReviewedIds(prev => {
      const next = prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id];
      try { localStorage.setItem('ci:products:reviewed', JSON.stringify(next)); } catch {}
      return next;
    });
  };

  /** v5：保存内联编辑 */
  const handleSaveField = async (id: number, field: string, val: string) => {
    setSaveStatus(prev => ({ ...prev, [id]: 'saving' }));
    try {
      const payload: Record<string, any> = { [field]: val };
      // 数值字段转换
      if (['capacity_kwh', 'power_watt', 'price', 'original_price'].includes(field)) {
        const n = parseFloat(val);
        payload[field] = isNaN(n) ? null : n;
      }
      await updateProduct(id, payload);
      // 刷新当前页数据 + 分组渲染源（fullSet 不同步会导致表格仍显示旧值）
      await Promise.all([fetchProducts(), fetchFullSet()]);
      setSaveStatus(prev => ({ ...prev, [id]: 'ok' }));
      setTimeout(() => setSaveStatus(prev => { const n = Object.assign({}, prev); delete n[id]; return n; }), 1200);
    } catch {
      setSaveStatus(prev => ({ ...prev, [id]: 'err' }));
      toast.error('保存失败，已还原为服务端数据');
      // 回退 UI 到 DB 真值，避免静默分歧（编辑态残留脏值）；分组源同步回退
      await Promise.all([fetchProducts(), fetchFullSet()]);
      setTimeout(() => setSaveStatus(prev => { const n = Object.assign({}, prev); delete n[id]; return n; }), 2000);
    }
  };

  /* ---- P1：产品删除 / 批量删除 / 导出 ---- */
  const toggleSelectProduct = (id: number) => {
    setSelectedIds(prev => { const s = new Set(prev); if (s.has(id)) s.delete(id); else s.add(id); return s; });
  };
  const toggleSelectGroup = (items: Product[]) => {
    setSelectedIds(prev => {
      const s = new Set(prev);
      const allIn = items.every(i => s.has(i.id));
      if (allIn) items.forEach(i => s.delete(i.id));
      else items.forEach(i => s.add(i.id));
      return s;
    });
  };
  const { confirm, dialog } = useConfirm();

  const handleDeleteProduct = (p: Product) => {
    confirm({
      title: '删除产品',
      message: `确认删除产品「${p.name}」？\n将级联删除其变体、价格历史与博客关联，且不可撤销。`,
      danger: true,
      onConfirm: async () => {
        await deleteProduct(p.id);
        toast.success('已删除产品');
        setProducts(prev => prev.filter(x => x.id !== p.id));
        // 分组表渲染 fullSet，需同步剔除，否则已删行仍留在表内
        setFullSet(prev => prev.filter(x => x.id !== p.id));
        setSelectedIds(prev => { const s = new Set(prev); s.delete(p.id); return s; });
      },
    });
  };
  const handleBatchDeleteProducts = () => {
    if (selectedIds.size === 0) return;
    confirm({
      title: '批量删除产品',
      message: `确认删除已选中的 ${selectedIds.size} 个产品？\n将级联删除各自的变体、价格历史与博客关联，且不可撤销。`,
      danger: true,
      onConfirm: async () => {
        setBatchDeleting(true);
        try {
          const ids = Array.from(selectedIds);
          const res = await batchDeleteProducts(ids);
          const deleted = res?.data?.deleted || 0;
          if (deleted > 0) {
            toast.success(`已删除 ${deleted} 个产品`);
            const dead = new Set(ids);
            setProducts(prev => prev.filter(x => !dead.has(x.id)));
            // 分组表渲染 fullSet，需同步剔除（同 handleDeleteProduct）
            setFullSet(prev => prev.filter(x => !dead.has(x.id)));
            setSelectedIds(new Set());
          } else {
            toast.warning('未找到可删除的记录');
          }
        } finally { setBatchDeleting(false); }
      },
    });
  };
  const handleExportProducts = () => {
    const params: Record<string, any> = {};
    if (filters.search) params.search = filters.search;
    if (filters.brand) params.brand = filters.brand;
    if (filters.category) params.category = filters.category;
    if (filters.sub_category) params.sub_category = filters.sub_category;
    if (filters.type) params.type = filters.type;
    if (filters.quality) params.quality = filters.quality;
    if (region) params.region = region;
    if (scopeP) params.p = scopeP;
    window.open(productsExportUrl(params), '_blank');
  };
  /** G1：翻页后平滑滚动到列表区顶部（而非整页最顶），让用户从新一页第一条看起 */
  const handleProductsPageChange = (p: number) => {
    setPage(p);
    requestAnimationFrame(() => {
      productListRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    });
  };

  useEffect(() => { fetchProducts(); }, [fetchProducts]);

  // P1：筛选/区域变化 → 清空选择，避免悬空 ID
  useEffect(() => { setSelectedIds(new Set()); }, [filters, region]);

  const isEmpty = !loading && !loadError && products.length === 0;

  /* ---- G2 品牌分面计数（零成本复用 auxProducts 区域全量，供钻取） ---- */
  const brandFacets = useMemo(() => {
    const map: Record<string, number> = {};
    for (const p of auxProducts) {
      const name = p.brand_name || '未知';
      map[name] = (map[name] || 0) + 1;
    }
    return Object.entries(map)
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({ name, count }));
  }, [auxProducts]);

  /* ---- 品牌分组派生数据 ----
   * 非动态模式：用服务端过滤全量(fullSet)聚合，首页即显示全部品牌组；
   * 动态模式：无全量客户端数据，退化为当前页(dynamicFiltered)聚合（与历史一致）。
   * 必须 useMemo：groups[bid].items 会作为 items prop 传入 BrandTable，
   * 并经 sortedItems→rows 成为 useWindowing 的 resetSignal；未 memo 时每次渲染
   * 都是新数组引用 → reset() 每渲染必触发 → setState → 无限重渲染。 */
  const groupingSource = !isLegacyDynamic && (fullSet.length > 0 || isFilterDynamic)
    ? dynamicFullSet
    : dynamicFiltered;
  const productsByBrand = useMemo(() => groupingSource.reduce((groups, p) => {
    const bid = p.brand_id;
    if (!groups[bid]) groups[bid] = { brandName: p.brand_name || '未知', items: [] as Product[] };
    groups[bid].items.push(p);
    return groups;
  }, {} as Record<number, { brandName: string; items: Product[] }>), [groupingSource]);

  /* ---- 各 Tab 计数（动态模式用过滤后计数） ---- */
  const productCount = (isLegacyDynamic || scopeAdapter)
    ? groupingSource.length
    : (pagination?.total ?? products.length);
  const tabCounts: Record<CenterTab, number> = {
    product: productCount,
    blog: blogTotal,
  };

  /* ---- SEO 元信息条目数（供折叠面板标题展示，区域全量口径） ---- */
  const seoCount = auxProducts.filter(p =>
    (Array.isArray(p.seo_keywords) && p.seo_keywords.length > 0) ||
    (p.description && p.description.trim().length > 0)
  ).length;

  /* ==================== 渲染 ==================== */

  return {
    activeTab, setActiveTab, overviewOpen,
    setOverviewOpen, seoOpen, setSeoOpen, products, fullSet,
    pagination, loading, loadError, page,
    setPage, pageSize, setPageSizeState, productListRef,
    viewMode, setViewMode, auxProducts, auxError, reloadAux, filters,
    setFilters, hasActiveFilters, expandedBrands, setExpandedBrands,
    saveStatus, sourceModal, setSourceModal, sourceLoading,
    verifyState, reviewedIds, selectedIds, setSelectedIds,
    batchDeleting, createModalOpen, setCreateModalOpen, variantsModalProductId,
    setVariantsModalProductId, configList, activeKey, activeConfig,
    dynFilter, configModalOpen, setConfigModalOpen, loadConfigList,
    loadActiveConfig, isDynamic: isLegacyDynamic, dynamicFiltered, handleDynFilterChange,
    handleDynReset, handleSwitchIndustry, fetchProducts, handleOpenSource,
    handleVerify, toggleReviewed, handleSaveField, toggleSelectProduct,
    toggleSelectGroup, dialog, handleDeleteProduct, handleBatchDeleteProducts,
    handleExportProducts, handleProductsPageChange, isEmpty, brandFacets,
    productsByBrand, tabCounts, seoCount, facets, productCount,
    /* S2 适配器契约 */
    scopeP, scopeAdapter, scopeMeta: industry.scope, adapterLoading: industry.loading,
    adapterFilterFields: adapterFilterView.core, adapterDisplayColumns,
    effectiveDisplayColumns, dynamicCoreFields: adapterFilterView.dynamic,
  };
}
