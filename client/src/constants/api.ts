/**
 * API端点常量
 */

const API_BASE = '/api';

export const API = {
  health: `${API_BASE}/health`,

  // 爬取管理
  crawlStart: `${API_BASE}/crawl/start`,
  crawlResume: `${API_BASE}/crawl/resume`,
  crawlCancel: `${API_BASE}/crawl/cancel`,
  crawlTasks: `${API_BASE}/crawl/tasks`,
  crawlTaskDetail: `${API_BASE}/crawl/tasks`, // + /:id
  crawlTaskDelete: `${API_BASE}/crawl/tasks`, // + /:id
  crawlTaskUpdate: `${API_BASE}/crawl/tasks`, // + /:id (PUT, A1)
  crawlTaskRerun: (id: string) => `${API_BASE}/crawl/tasks/${id}/rerun`, // A1

  // 产品
  products: `${API_BASE}/products`,
  productPriceHistory: (id: number) => `${API_BASE}/products/${id}/price-history`,
  productVariantPriceHistory: (productId: number, variantId: number) => `${API_BASE}/products/${productId}/variants/${variantId}/price-history`,

  // 博客（独立 blogs 表）
  blogs: `${API_BASE}/blogs`,
  blogsExport: `${API_BASE}/blogs/export`,

  // 分析
  analysis: `${API_BASE}/analysis`,
  analysisRun: `${API_BASE}/analysis/run`,
  analysisMatrix: `${API_BASE}/analysis/matrix`,
  analysisLatest: `${API_BASE}/analysis/latest`,

  // 报告
  reports: `${API_BASE}/reports`,
  reportsBatchDelete: `${API_BASE}/reports/batch-delete`,
  reportsGenerate: `${API_BASE}/reports/generate`,
  reportDownload: (id: number) => `${API_BASE}/reports/${id}/download`,
  reportPreview: (id: number) => `${API_BASE}/reports/${id}/preview`,

  // 仪表盘
  dashboardStats: `${API_BASE}/dashboard/stats`,
  dashboardDataQuality: `${API_BASE}/dashboard/data-quality`, // S4
  regions: `${API_BASE}/regions`,   // F1: 区域清单
  dashboardSummary: `${API_BASE}/dashboard/summary`,
  dashboardSnapshot: `${API_BASE}/dashboard/snapshot`,
  dashboardSnapshots: `${API_BASE}/dashboard/snapshots`,
  dashboardDeltas: `${API_BASE}/dashboard/deltas`,

  // 站点发现（P0-A: 区域发现前置步骤）
  discoverAll: `${API_BASE}/discover/all`,
  sites: `${API_BASE}/sites`,
  siteUpdate: `${API_BASE}/sites`, // + /:id (PUT)
  siteDelete: `${API_BASE}/sites`, // + /:id (DELETE)
  // P1（ShopifyAtlas）: 任意 Shopify URL 接入
  sitesDiscover: `${API_BASE}/sites/discover`,

  // G4：通用行业字段配置（自动推断 + 动态渲染）
  industryConfigs: `${API_BASE}/industry-configs`,
  industryConfigKey: (key: string) => `${API_BASE}/industry-configs/${key}`,
  industryConfigInfer: (siteId: number) => `${API_BASE}/industry-configs/sites/${siteId}/infer-schema`,
  industryConfigApply: (siteId: number) => `${API_BASE}/industry-configs/sites/${siteId}/apply-schema`,
  // S2：行业适配器契约（L5 动态筛选/表格/图表的数据源）
  industryAdapters: `${API_BASE}/industry-adapters`,
  industryAdapterKey: (key: string) => `${API_BASE}/industry-adapters/${encodeURIComponent(key)}`,

  // S2（傻瓜式代理）：设置持久化
  proxySettings: `${API_BASE}/settings/proxy`,
  /** P2：运行时出口状态（此刻实际走直连还是代理、为什么） */
  proxyRuntime: `${API_BASE}/settings/proxy/runtime`,
} as const;

/** 品牌配置（单源：收敛自 utils/brandColors 的 BRAND_CONFIG，杜绝品牌色手抄漂移 · P3-3 / R-总-5） */
export { BRAND_CONFIG } from '../utils/brandColors';

/** 品类配置 */
export const CATEGORY_OPTIONS = [
  { value: '储能', label: '储能(移动电源)' },
  { value: '太阳能板', label: '太阳能板' },
  { value: '电池包', label: '电池包' },
  { value: '配件', label: '配件' },
  { value: '其他生态产品', label: '其他生态产品' },
] as const;

/** 子品类(容量)配置 */
export const SUB_CATEGORY_OPTIONS = [
  { value: '1度电(1kWh)', label: '1度电 (≤1kWh)' },
  { value: '1-2度电(1-2kWh)', label: '1-2度电 (1-2kWh)' },
  { value: '3度电+(3kWh+)', label: '3度电+ (>3kWh)' },
] as const;

/** 产品类型配置 */
export const PRODUCT_TYPE_OPTIONS = [
  { value: '组合品', label: '组合品(Bundle)' },
  { value: '单品', label: '单品(Standalone)' },
] as const;
