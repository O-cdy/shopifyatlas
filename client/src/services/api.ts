import axios, { type AxiosRequestConfig } from 'axios';
import { API } from '../constants/api';
import type { DisplayColumn, IndustryConfig, InferredIndustry } from './types';
import type { ProxyProfileView, IndustryAdapter, ProjectScope } from '@cia/shared';
import { toast } from '../components/toastStore';
import { getApiToken } from './authToken';

const apiClient = axios.create({
  baseURL: '',
  timeout: 30000,
  headers: { 'Content-Type': 'application/json' },
});

/** 相同错误消息 4s 内去重，避免轮询/批量失败时刷屏 */
let lastToastMsg = '';
let lastToastAt = 0;
function errorToast(message: string) {
  const now = Date.now();
  if (message === lastToastMsg && now - lastToastAt < 4000) return;
  lastToastMsg = message;
  lastToastAt = now;
  toast.error(message);
}

apiClient.interceptors.response.use(
  (response) => response.data as any,
  (error) => {
    const message = error.response?.data?.error || error.message || '请求失败';
    // silent：旁路/轮询类请求失败不弹全局 toast（由调用方自行处理）
    const silent = (error.config as (AxiosRequestConfig & { silent?: boolean }) | undefined)?.silent;
    if (!silent) {
      errorToast(message);
    }
    // 5xx 为真实服务端故障 → 保留 console.error 暴露；
    // 4xx 为可预期的参数/校验错误（已弹 toast 提示用户）→ 不刷 error 噪声
    const status = error.response?.status;
    if (status && status >= 500) {
      console.error('[API]', message);
    }
    return Promise.reject(new Error(message));
  }
);

// 鉴权令牌注入（阶段1 #435）：启用鉴权时携带 Bearer / x-api-token；缺省 no-op（dev 零行为变化）。
apiClient.interceptors.request.use((config) => {
  const token = getApiToken();
  if (token) {
    const headers = config.headers as Record<string, string>;
    headers.Authorization = `Bearer ${token}`;
    headers['x-api-token'] = token;
  }
  return config;
});

// ==================== 类型标注 ====================

export async function startCrawl(data?: { brands?: string[]; regions?: string[]; types?: string[]; siteIds?: number[]; minGapMs?: number; allBrands?: boolean }): Promise<any> {
  return apiClient.post(API.crawlStart, data);
}

/** F1: 获取区域清单（可用/候选） */
export async function getRegions(): Promise<any> {
  return apiClient.get(API.regions);
}

export async function getCrawlTasks(page = 1, pageSize = 20): Promise<any> {
  return apiClient.get(`${API.crawlTasks}?page=${page}&pageSize=${pageSize}`);
}

export async function getCrawlTaskDetail(taskId: string): Promise<any> {
  return apiClient.get(`${API.crawlTasks}/${taskId}`);
}

export async function getProducts(params?: Record<string, any>): Promise<any> {
  const searchParams = new URLSearchParams();
  if (params) {
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== '' && !(Array.isArray(value) && value.length === 0)) {
        searchParams.set(key, Array.isArray(value) ? value.join(',') : String(value));
      }
    });
  }
  const queryStr = searchParams.toString();
  return apiClient.get(queryStr ? `${API.products}?${queryStr}` : API.products);
}

/** 阶段C(#456)：筛选分面预显 —— 各维度在「其他已选筛选」下的命中数（供下拉避免盲筛）。 */
export async function getProductFacets(params?: Record<string, any>): Promise<any> {
  const searchParams = new URLSearchParams();
  if (params) {
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== '' && !(Array.isArray(value) && value.length === 0)) {
        searchParams.set(key, Array.isArray(value) ? value.join(',') : String(value));
      }
    });
  }
  const queryStr = searchParams.toString();
  return apiClient.get(queryStr ? `${API.products}/facets?${queryStr}` : `${API.products}/facets`);
}

export async function getProductById(id: number): Promise<any> {
  return apiClient.get(`${API.products}/${id}`);
}

export async function runAnalysis(): Promise<any> {
  return apiClient.post(API.analysisRun);
}

export async function getPriceMatrix(): Promise<any> {
  return apiClient.get(API.analysisMatrix);
}

export async function getLatestAnalysis(): Promise<any> {
  return apiClient.get(API.analysisLatest);
}

export async function getReports(page = 1, pageSize = 20, analysisId?: number | null): Promise<any> {
  const q = `?page=${page}&pageSize=${pageSize}${analysisId != null ? `&analysis_id=${analysisId}` : ''}`;
  return apiClient.get(`${API.reports}${q}`);
}

/** 获取分析列表（用于报告"按来源分析筛选"下拉） */
export async function getAnalyses(): Promise<any> {
  return apiClient.get(`${API.analysis}?pageSize=100`);
}

export async function generateReport(format: 'html' | 'pdf' | 'md'): Promise<any> {
  return apiClient.post(API.reportsGenerate, { format });
}

export async function downloadReport(id: number): Promise<any> {
  return apiClient.get(API.reportDownload(id), { responseType: 'blob' });
}

/** 阶段3(T1/P-CRUD-1)：手动新增报告记录（接 P1-1 POST /api/reports；status 默认 'manual'） */
export async function createReport(data: {
  title: string; format: 'md' | 'html' | 'json' | 'pdf';
  status?: string; analysis_id?: number | null; summary?: Record<string, any>;
}): Promise<any> {
  return apiClient.post(API.reports, data);
}

/** 阶段3(T1/P-CRUD-1)：编辑报告元数据（接 P1-1 PUT /api/reports/:id） */
export async function updateReport(id: number, data: {
  title?: string; format?: string; status?: string; analysis_id?: number | null; summary?: Record<string, any>;
}): Promise<any> {
  return apiClient.put(`${API.reports}/${id}`, data);
}

/** P4：删除单条报告（级联删磁盘文件，由后端处理） */
export async function deleteReport(id: number): Promise<any> {
  return apiClient.delete(`${API.reports}/${id}`);
}

/** N1：批量删除报告（共用后端 deleteReportById，文件+行一致清理） */
export async function batchDeleteReports(ids: number[]): Promise<any> {
  return apiClient.post(API.reportsBatchDelete, { ids });
}

/** 阶段3(T1/P-CRUD-1)：手动新增分析记录（接 P1-1 POST /api/analysis；matrix 必填，可为 []） */
export async function createAnalysis(data: {
  matrix: any[]; insights?: any[]; recommendations?: string; analyzedAt?: string;
}): Promise<any> {
  return apiClient.post(API.analysis, data);
}

/** P4：删除单条分析结果 */
export async function deleteAnalysis(id: number): Promise<any> {
  return apiClient.delete(`${API.analysis}/${id}`);
}

export async function getDashboardStats(region?: string | null, opts?: { silent?: boolean }): Promise<any> {
  const url = region ? `${API.dashboardStats}?region=${region}` : API.dashboardStats;
  return apiClient.get(url, (opts?.silent ? { silent: true } : undefined) as any);
}
/** S4：数据质量视图（逐字段覆盖率 + 缺陷计数）—— 旁路探测，失败时静默 */
export async function getDataQuality(region?: string | null): Promise<any> {
  const url = region ? `${API.dashboardDataQuality}?region=${region}` : API.dashboardDataQuality;
  return apiClient.get(url, { silent: true } as any);
}

export async function getDashboardSummary(): Promise<any> {
  return apiClient.get(API.dashboardSummary);
}

/** 记录当前指标为今日快照 */
export async function recordSnapshot(): Promise<any> {
  return apiClient.post(API.dashboardSnapshot);
}

/** 获取最近 N 天的快照（用于 sparkline）—— 旁路，失败时静默 */
export async function getSnapshots(days = 14): Promise<any[]> {
  return apiClient.get(`${API.dashboardSnapshots}?days=${days}`, { silent: true } as any);
}

/** 获取较昨日/较上周环比增量 */
export async function getDeltas(): Promise<any> {
  return apiClient.get(API.dashboardDeltas);
}

export async function getProductSource(id: number): Promise<any> {
  return apiClient.get(`${API.products}/${id}/source`);
}

/** S3：复核来源 URL 当前是否可达 */
export async function verifyProductSource(id: number): Promise<any> {
  return apiClient.get(`${API.products}/${id}/verify`);
}

/** M2-A：产品字段编辑（内联纠错） */
export async function updateProduct(id: number, data: {
  name?: string; category?: string; sub_category?: string;
  capacity_kwh?: number | null; type?: string;
  price?: number | null; original_price?: number | null;
  power_watt?: number | null; spec_type?: string;
  specs?: Record<string, any>;
}): Promise<any> {
  return apiClient.put(`${API.products}/${id}`, data);
}

/** 阶段3(T1/P-CRUD-1)：手动新增产品（接 P1-1 POST /api/products） */
export async function createProduct(data: {
  brandId: number; name: string; category: string; sub_category: string; type: string;
  region?: string; price?: number | null; currency?: string; url?: string;
  spec_type?: string; capacity_kwh?: number | null; original_price?: number | null;
  power_watt?: number | null; description?: string; specs?: Record<string, any>;
}): Promise<any> {
  return apiClient.post(API.products, data);
}

/** 阶段3(T1/P-CRUD-1)：手动新增产品变体（接 P1-1 POST /api/products/:id/variants） */
export async function createVariant(productId: number, data: {
  title: string; price?: number | null; sku?: string; compare_at_price?: number | null;
  currency?: string; available?: boolean; option1?: string; option2?: string; option3?: string;
  position?: number;
}): Promise<any> {
  return apiClient.post(`${API.products}/${productId}/variants`, data);
}

/** 阶段5(#430/P-CRUD-2)：编辑变体（白名单字段，对接 P1-1 PUT /api/products/:id/variants/:vid） */
export async function updateVariant(productId: number, vid: number, data: {
  title?: string; price?: number | null; compare_at_price?: number | null;
  currency?: string; available?: boolean | null;
  option1?: string | null; option2?: string | null; option3?: string | null;
}): Promise<any> {
  return apiClient.put(`${API.products}/${productId}/variants/${vid}`, data);
}

/** 阶段5(#430/P-CRUD-2)：删除变体（级联清价史，对接 P1-1 DELETE /api/products/:id/variants/:vid） */
export async function deleteVariant(productId: number, vid: number): Promise<any> {
  return apiClient.delete(`${API.products}/${productId}/variants/${vid}`);
}

/** P1：删除单条产品（级联清变体/价史/关联） */
export async function deleteProduct(id: number): Promise<any> {
  return apiClient.delete(`${API.products}/${id}`);
}

/** P1：批量删除产品（返回成功/失败明细） */
export async function batchDeleteProducts(ids: number[]): Promise<any> {
  return apiClient.post(`${API.products}/batch-delete`, { ids });
}

/** P1：产品 CSV 导出下载 URL（同筛选条件，浏览器直接下载） */
export function productsExportUrl(params?: Record<string, any>): string {
  return `${API.products}/export${toQuery(params)}`;
}

// ==================== 博客（独立 blogs 表 + product_blogs 关联） ====================

/** 构造查询串，跳过空值 */
function toQuery(params?: Record<string, any>): string {
  const sp = new URLSearchParams();
  if (params) {
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') sp.set(k, String(v));
    });
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

/** 博客列表：brand/region/language/site/q 过滤 + 分页，返回 { data, meta, facets } */
export async function getBlogs(params?: {
  brand?: number; region?: string; language?: string; site?: number;
  q?: string; page?: number; pageSize?: number;
}): Promise<any> {
  return apiClient.get(`${API.blogs}${toQuery(params)}`);
}

/** 阶段3(T1/P-CRUD-1)：手动新增博客（站点级实体；url 唯一，冲突返回 409） */
export async function createBlog(data: {
  brand_id: number; region: string; language: string; url: string;
  title?: string; excerpt?: string; published_at?: string; image_url?: string; site_id?: number | null;
}): Promise<any> {
  return apiClient.post(API.blogs, data);
}

/** 编辑博客 */
export async function updateBlog(id: number, data: {
  title?: string; excerpt?: string; url?: string; published_at?: string; language?: string;
}): Promise<any> {
  return apiClient.put(`${API.blogs}/${id}`, data);
}

/** 删除博客（连带清 product_blogs 关联） */
export async function deleteBlog(id: number): Promise<any> {
  return apiClient.delete(`${API.blogs}/${id}`);
}

/** 批量删除博客（事务内逐条，返回成功/失败明细） */
export async function batchDeleteBlogs(ids: number[]): Promise<any> {
  return apiClient.post(`${API.blogs}/batch-delete`, { ids });
}

/** CSV 导出下载 URL（同过滤条件，浏览器直接下载） */
export function blogsExportUrl(params?: {
  brand?: number; region?: string; language?: string; site?: number; q?: string;
}): string {
  return `${API.blogsExport}${toQuery(params)}`;
}

/** P0-A: 触发全品牌站点扫描发现 */
export async function discoverAllSites(): Promise<any> {
  return apiClient.post(API.discoverAll);
}

/** 断点续跑（统一走 apiClient，失败自动 toast，避免静默吞错） */
export async function resumeCrawl(): Promise<any> {
  return apiClient.post(API.crawlResume);
}

/** 取消进行中的爬取（走共享登记处精准命中正在跑的实例；保留断点供续跑） */
export async function cancelCrawl(): Promise<any> {
  return apiClient.post(API.crawlCancel);
}

/** P0-A: 获取全部已发现站点（跨品牌） */
export async function getSites(): Promise<any> {
  return apiClient.get(API.sites);
}

/** P3-A2: 编辑站点（region / locale / is_active） */
export async function updateSite(id: number, patch: { region?: string; locale?: string; is_active?: boolean }): Promise<any> {
  return apiClient.put(`${API.siteUpdate}/${id}`, patch);
}

/** P3-A2: 删除站点（含子站点的规范主站会被后端拒绝） */
export async function deleteSite(id: number): Promise<any> {
  return apiClient.delete(`${API.siteDelete}/${id}`);
}

/** P3-A3: 爬取任务详情（含各品牌产品计数） */
export async function getTaskDetail(id: string): Promise<any> {
  return apiClient.get(`${API.crawlTaskDetail}/${id}`);
}

/** P3-A3: 删除爬取任务记录 */
export async function deleteTask(id: string): Promise<any> {
  return apiClient.delete(`${API.crawlTaskDelete}/${id}`);
}

/** 批量删除爬取任务（事务内级联清理 reports + analysis_results） */
export async function batchDeleteTasks(ids: string[]): Promise<any> {
  return apiClient.post(`${API.crawlTasks}/batch-delete`, { ids });
}

/** A1: 编辑任务范围（仅限非运行中任务；编辑的是「下次重跑的范围」） */
export async function updateTask(id: string, patch: {
  regions?: string[]; types?: string[]; siteIds?: number[]; brands?: string[];
}): Promise<any> {
  return apiClient.put(`${API.crawlTaskUpdate}/${id}`, patch);
}

/** A1: 按历史任务配置重跑（创建新任务保留历史，rerunOf 溯源） */
export async function rerunTask(id: string): Promise<any> {
  return apiClient.post(API.crawlTaskRerun(id));
}

/** P0-A: 触发单品牌站点扫描发现 */
export async function discoverBrandSites(brandId: number): Promise<any> {
  return apiClient.post(`/api/brands/${brandId}/discover`);
}

/* ---------- C4：品牌管理（用户自治 CRUD） ---------- */
export interface BrandRecord {
  id: number; name: string; website: string; logo_url: string | null;
  is_competitor: number; sort_order: number; default_region: string | null;
  created_at?: string; updated_at?: string;
}
export async function getBrands(): Promise<{ data: BrandRecord[] }> {
  return apiClient.get('/api/brands');
}
export async function updateBrand(id: number, patch: Partial<{
  name: string; website: string; logo_url: string; is_competitor: boolean;
  sort_order: number; default_region: string;
}>): Promise<{ ok: boolean; brand: BrandRecord }> {
  return apiClient.put(`/api/brands/${id}`, patch);
}
export async function deleteBrand(id: number): Promise<{ ok: boolean }> {
  return apiClient.delete(`/api/brands/${id}`);
}
/** 阶段5(#439)：手动登记品牌（填补"只能经 discover 隐式建"的自主权缺口）。重名（大小写不敏感）时后端返回现有品牌 created:false。 */
export async function createBrand(data: {
  name: string; website?: string; logo_url?: string;
  is_competitor?: boolean; sort_order?: number; default_region?: string;
}): Promise<{ ok: boolean; created: boolean; brand: BrandRecord }> {
  return apiClient.post('/api/brands', data);
}

/** P2：主机验证状态——数据是否仍有效、最近取证时间与实际出口层级 */
export interface HostVerificationView {
  state: 'fresh' | 'stale' | 'cooldown';
  lastSuccessMs: number | null;
  ageMs: number | null;
  cooldownUntil: string | null;
  reason: 'rate_limited' | 'challenged' | null;
  source: 'tier1-direct' | 'tier2-proxy' | 'unknown';
}

/** P1（ShopifyAtlas）: 任意 Shopify URL 接入（非 Shopify 站点会被后端拒绝） */
export async function discoverSites(urls: string[]): Promise<{
  ok: boolean;
  results: Array<{
    url: string; ok: boolean; reason?: string;
    status?: 'ok' | 'non_shopify' | 'rate_limited' | 'challenged' | 'budget_exceeded';
    retryAfterMs?: number | null;
    cooldownUntil?: string | null;
    degraded?: boolean;
    budgetUsed?: number;
    budgetMax?: number;
    verification?: HostVerificationView;
    platform?: string; productStrategy?: string;
    brandId?: number; brandName?: string; brandCreated?: boolean;
    newAlerts?: Array<{ brandId: number; siteUrl: string; regionGuess: string }>;
  }>;
}> {
  return apiClient.post(API.sitesDiscover, { urls });
}

// ==================== G4：通用行业字段配置 ====================

/** 行业配置列表（不含大 JSON 明细，仅摘要） */
export async function listIndustryConfigs(): Promise<{ data: Array<{ industry_key: string; display_name: string; auto_generated: number; created_at?: string; updated_at?: string }>; total: number }> {
  return apiClient.get(API.industryConfigs);
}

/** 行业配置详情（含 display_columns / filter_fields / category_map / spec_schema） */
export async function getIndustryConfig(key: string): Promise<{ data: IndustryConfig }> {
  return apiClient.get(API.industryConfigKey(key));
}

/** 手动覆盖 / 确认保存（auto_generated=0） */
export async function upsertIndustryConfig(key: string, body: {
  display_name?: string;
  display_columns?: DisplayColumn[];
  filter_fields?: DisplayColumn[];
  category_map?: Record<string, string>;
  spec_schema?: Record<string, any>;
}): Promise<{ data: IndustryConfig }> {
  return apiClient.put(API.industryConfigKey(key), body);
}

/** 站点推断预览（不落库）：返回 InferredIndustry */
export async function inferSchemaForSite(siteId: number): Promise<{ data: InferredIndustry; persisted: boolean }> {
  return apiClient.post(API.industryConfigInfer(siteId));
}

/** 站点推断 + 落库（自动配置，auto_generated=1） */
export async function applySchemaForSite(siteId: number): Promise<{
  data: InferredIndustry; persisted: boolean; config?: IndustryConfig; note?: string;
}> {
  return apiClient.post(API.industryConfigApply(siteId));
}

/** S2：按项目作用域取行业适配器契约（无 p 返回 null，调用方保持 legacy UI） */
export interface IndustryAdapterContract {
  data: IndustryAdapter;
  scope: Omit<ProjectScope, 'adapter'>;
}

export async function getIndustryAdapter(p?: string | null): Promise<IndustryAdapterContract | null> {
  if (!p) return null;
  return apiClient.get(`${API.industryAdapters}?p=${encodeURIComponent(p)}`, { silent: true } as any);
}

/** S2：按行业 key 取适配器（调试 / 非项目场景；404 与 400 由调用方兜底） */
export async function getIndustryAdapterByKey(key: string): Promise<{ data: IndustryAdapter }> {
  return apiClient.get(API.industryAdapterKey(key), { silent: true } as any);
}

// ==================== S2（傻瓜式代理）：多配置 CRUD ====================

// 注：ProxyProfileView / ProxyProfileMode 已迁至 @cia/shared（跨栈单源，详见 types/proxy.ts）。

/** GET /proxy 返回结构：全部脱敏 profile + 当前生效 id。 */
export interface ProxySettingsView {
  profiles: ProxyProfileView[];
  activeId: string | null;
  active: boolean;
}

/** 读取全部代理配置（脱敏，不含明文密钥） */
export async function getProxySettings(): Promise<{ data: ProxySettingsView }> {
  return apiClient.get(API.proxySettings);
}

/** P2：实际出口状态——配置生效 ≠ 此刻真走代理（可能已降级直连 / bypass）。 */
export interface ProxyRuntimeView {
  mode: 'none' | 'proxy' | 'bypass' | 'degraded-direct';
  reason: string;
  safeLabel: string | null;
  directRemainingMs: number | null;
}

export async function getProxyRuntime(): Promise<{ data: ProxyRuntimeView }> {
  return apiClient.get(API.proxyRuntime);
}

/** 向后兼容：旧单配置 upsert（自动转为一条 profile 并生效）。前端已改用下方 CRUD。 */
export async function updateProxySettings(body: {
  mode: 'off' | 'provider' | 'custom';
  provider?: string;
  key?: string;
  customUrl?: string;
}): Promise<{ data: any; message?: string }> {
  return apiClient.put(API.proxySettings, body);
}

/** 新建代理配置。 */
export async function createProxyProfile(body: {
  name: string;
  mode: 'provider' | 'custom';
  provider?: string | null;
  key?: string | null;
  customUrl?: string | null;
}): Promise<{ data: ProxyProfileView; message?: string }> {
  return apiClient.post(API.proxySettings, body);
}

/** 更新代理配置（key/customUrl 留空则后端保留原值）。 */
export async function updateProxyProfile(
  id: string,
  patch: {
    name?: string;
    mode?: 'provider' | 'custom';
    provider?: string | null;
    key?: string | null;
    customUrl?: string | null;
    enabled?: boolean;
  },
): Promise<{ data: ProxyProfileView; message?: string }> {
  return apiClient.put(`${API.proxySettings}/${id}`, patch);
}

/** 删除代理配置（可指定 successorId 承接生效）。 */
export async function deleteProxyProfile(id: string, successorId?: string | null): Promise<{ data: any; message?: string }> {
  const q = successorId ? `?successorId=${encodeURIComponent(successorId)}` : '';
  return apiClient.delete(`${API.proxySettings}/${id}${q}`);
}

/** 设为生效配置（隐含启用）。 */
export async function activateProxyProfile(id: string): Promise<{ data: ProxyProfileView; message?: string }> {
  return apiClient.post(`${API.proxySettings}/${id}/activate`, {});
}

/** S1.1：产品级价格历史时间序列 */
export async function getProductPriceHistory(productId: number): Promise<any> {
  return apiClient.get(API.productPriceHistory(productId));
}

/** S1.1：变体级价格历史时间序列 */
export async function getVariantPriceHistory(productId: number, variantId: number): Promise<any> {
  return apiClient.get(API.productVariantPriceHistory(productId, variantId));
}

export default apiClient;
