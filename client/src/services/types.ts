/**
 * 前端类型定义
 */

import type { BlogPost, ProductSpecs } from '@cia/shared';

/** 品牌 */
export interface BrandInfo {
  id: number;
  name: string;
  website: string;
  is_competitor: boolean;   // true=竞品, false=本品
}

/** 产品 */
export interface Product {
  id: number;
  brand_id: number;
  brand_name?: string;
  name: string;
  url: string | null;
  category: Category;
  sub_category: SubCategory;
  capacity_kwh: number | null;
  /** M2-A：功率 (W)，从名称或 specs.outputPower 提取 */
  power_watt: number | null;
  type: ProductType;
  /** F1: 所属国家 / 地区站点（如 US / EU） */
  region?: string | null;
  /** M2-A：规格类型（欧规/美规/英规/澳规/日规/未识别） */
  spec_type?: string | null;
  price: number | null;
  original_price: number | null;
  currency: string;
  specs: ProductSpecs | null;      // JSON parsed
  description: string | null;
  image_urls: string[];            // JSON parsed
  seo_keywords: string[];          // JSON parsed
  blogs: BlogPost[];               // JSON parsed
  sourceDataPath?: string | null;  // 原始爬取JSON文件路径（溯源）
  crawlResultId?: number | null;   // 关联爬取任务ID（溯源）
  /** S1: 数据质量标记（缺价/缺图/缺容量/缺规格） */
  qualityFlags?: string[];
  is_bundle: boolean;
  /** S1: 最近爬取时间（API 返回 camelCase lastCrawledAt） */
  lastCrawledAt?: string | null;
  /** 来源平台原始 ID（Shopify product_id / 官网 SKU），供运营交叉验证 */
  sourceProductId?: string | null;
  /** 来源平台变体 ID（Shopify variant_id） */
  sourceVariantId?: string | null;
  /** 来源平台 handle（Shopify slug） */
  sourceHandle?: string | null;
  /** 来源平台 SKU 编码 */
  sourceSku?: string | null;
  created_at: string;
  updated_at: string;
}

export type Category = '储能' | '太阳能板' | '电池包' | '配件' | '其他生态产品';
export type SubCategory = '1度电(1kWh)' | '1-2度电(1-2kWh)' | '3度电+(3kWh+)';
export type ProductType = '组合品' | '单品';

// 注：ProductSpecs / BlogPost 已迁至 @cia/shared（跨栈单源，详见 types/crawler.ts）。

/** 爬取任务 */
export interface CrawlTask {
  id: number;
  task_id: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
  brands: string[];
  /** S2: 爬取范围配置（区域 / 数据类型 / per-brand 计数 / 零发现品牌） */
  config?: {
    regions?: string[];
    types?: string[];
    perBrand?: Record<string, number>;
    zeroDiscovery?: string[];
  };
  total_products: number;
  completed_count: number;
  error_message: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  /** P3（#633）：本次入库数（来自任务 config.perBrand，历史事实，不随重爬变动） */
  perBrandProducts?: Record<string, number>;
  /** P3（#633）：品牌在库累计数（跨全站点实时计数），与 perBrandProducts 分离标注，杜绝 2297/500 歧义 */
  perBrandCumulative?: Record<string, number>;
}

/** 报告 */
export interface Report {
  id: number;
  task_id: number | null;
  /** N1：来源分析 id（根治 RS-E：报告可追溯具体版本，不再恒取"最新"分析） */
  analysis_id?: number | null;
  /** N1：来源分析的生成时间（LEFT JOIN analysis_results 得到，用于"报告历史"可读性） */
  analysis_analyzed_at?: string | null;
  title: string;
  /** 服务端 PDF 当前降级为 HTML，存储为 'pdf-html' */
  format: 'html' | 'pdf' | 'md' | 'pdf-html';
  file_path: string;
  file_size: number | null;
  status: 'pending' | 'generating' | 'completed' | 'failed';
  created_at: string;
}

/** 价格矩阵 */
export interface PriceMatrix {
  category: string;
  subCategory?: string;
  sub_category?: string;
  type: string;
  /** 后端实际返回：各品牌详细价格数据（BrandPriceData 含 avgPrice 等） */
  brandPrices?: Record<string, BrandPriceData | null>;
  /** 兼容旧契约（已不再由后端产出，保留以免类型破坏） */
  brandAvgPrice?: Record<string, number | null>;
  brand_prices?: Record<string, number | null>;
  cheapestBrand?: string;
  mostExpensiveBrand?: string;
  priceGap?: number;
  bluettiPosition?: number;
  sampleSize?: number;
  bluettiMinPrice?: number;
  bluettiMaxPrice?: number;
}

/** 分析洞察 */
export interface AnalysisInsight {
  id: string;
  category: string;
  sub_category: string;
  type: string;
  title: string;
  description: string;
  severity: 'positive' | 'warning' | 'neutral' | 'critical';
  impactScore: number;
  relatedProducts: string[];
}

/** 分页响应 */
export interface PaginatedResponse<T> {
  data: T[];
  total: number;
  page: number;
  pageSize: number;
}

/** WebSocket消息 */
export enum WsMessageType {
  // Client -> Server
  CRAWL_START = 'crawl:start',
  CRAWL_CANCEL = 'crawl:cancel',
  SUBSCRIBE_PROGRESS = 'subscribe:progress',

  // Server -> Client
  CONNECTED = 'connected',
  PROGRESS_UPDATE = 'progress:update',
  AGENT_MESSAGE = 'agent:message',
  AGENT_DONE = 'agent:done',
  ERROR = 'error',
  SUBSCRIBED = 'subscribed',
}

export interface ProgressPayload {
  taskId: string;
  brand: string;
  stage: string;
  /** M1-B4：阶段分类（discover/parse/persist），由 stage 派生，前端 stepper 专用 */
  phase?: string;
  progress: number;
  currentProduct?: string;
  productsCompleted: number;
  productsTotal: number;
  message: string;
  timestamp: string;
  /**
   * M1-D1：终态权威性标记。仅 agent:done 摄入与 poller DB 对账会置 true，
   * 代表「这是来自 DB / 服务端权威终态信号」。WS 实时 progress 事件不带此标记。
   * ingestProgress 守卫：若当前 store.progress 已有终态且 dbConfirmed=true，
   * 则阻断 taskId 归属的 WS 终态事件覆盖（避免 abort() 在任务完成后发出
   * 过期 cancelled 覆盖真实的 failed 终态，造成「横幅 vs 任务行 vs DB」三方不一致）。
   */
  dbConfirmed?: boolean;
}

/** 价格矩阵数据 */
export interface PriceMatrixItem {
  category: Category;
  sub_category: SubCategory;
  type: ProductType;
  brand_prices: Record<string, BrandPriceData | null>;
}

export interface BrandPriceData {
  avgPrice: number;
  minPrice: number;
  maxPrice: number;
  productCount: number;
  representativeProduct: string;
  priceAdvantage: 'high' | 'medium' | 'low';
}

/** 仪表盘统计 */
export interface DashboardStats {
  totalProducts: number;
  todayNew: number;
  activeTasks: number;
  reportCount: number;
  bluettiProducts: number;
  competitorProducts: number;
  avgBluettiPrice: number;
  avgCompetitorPrice: number;
  /** R10: 无价样本时为 null（不再显示误导性负数） */
  avgPriceGap: number | null;
  /** N4: 有价产品占比(%) — 数据质量 KPI */
  priceCoverage?: number;
  /** F1: 当前区域（后端按区域过滤后的口径说明） */
  region?: string | null;
  /** 本品名称（后端从 brands.is_competitor=0 取，供前端文案去写死） */
  primaryBrandName?: string;
}

/** S4: 数据质量视图 */
export interface DataQuality {
  total: number;
  clean: number;
  anyDefect: number;
  missing_price: number;
  missing_image: number;
  missing_capacity: number;
  missing_specs: number;
  coverage: {
    price: number; image: number; capacity: number; specs: number; overall: number;
  };
}

/** 区域（多国家维度） */
export type RegionCode = 'US' | 'EU' | 'DE' | 'JP' | 'UK' | 'AU';

/** 价格历史数据点（供趋势图消费） */
export interface PriceHistoryPoint {
  id: number;
  price: number;
  currency: string;
  sourceUrl: string;
  crawledAt: string;
}

/** 变体价格历史数据点（含 compareAtPrice / available） */
export interface VariantPriceHistoryPoint {
  id: number;
  price: number;
  compareAtPrice: number | null;
  currency: string;
  available: boolean | null;
  sourceUrl: string;
  crawledAt: string;
}

/** 价格历史 API 响应 */
export interface PriceHistoryResponse {
  productId: number;
  count: number;
  history: PriceHistoryPoint[];
}

export interface VariantPriceHistoryResponse {
  productId: number;
  variantId: number;
  count: number;
  history: VariantPriceHistoryPoint[];
}

/** 区域清单项：available=false 表示尚未采集（前端灰显） */
export interface RegionInfo {
  code: RegionCode;
  label: string;
  available: boolean;
  productCount: number;
}

/** F2: 爬取范围参数（品牌 × 区域 × 数据类型） */
export interface CrawlStartParams {
  brands?: string[];
  regions?: string[];
  types?: string[];
  /** P0-B: 显式指定要爬取的 brand_sites.id 列表（站点级精确定制） */
  siteIds?: number[];
}

/** P0-A: 已发现站点记录（brand_sites 表） */
export interface DiscoveredSite {
  id: number;
  brand_id: number;
  brand_name: string;
  region: string;
  site_url: string;
  locale: string | null;
  is_primary: boolean;
  is_active: boolean;
  /** P2: 站点树 —— 规范主站为 null，语言/区域子站指向父站 id */
  parent_site_id?: number | null;
  /** P2: 市场分组键 '<brand_id>:<region>'，迁移 012 + 发现层维护 */
  market_group?: string | null;
  discovery_source: 'auto_scan' | 'manual';
  created_at: string;
  updated_at: string;
}

/* ==================== G4：通用行业字段配置 ==================== */

export type IndustryFieldType = 'number' | 'enum' | 'text' | 'boolean';

/** 显示列 / 筛选字段定义（display_columns / filter_fields 中的元素） */
export interface DisplayColumn {
  key: string;
  label: string;
  type: IndustryFieldType;
  unit?: string;
  enumOptions?: string[];
}

/** 行业配置行（industry_configs 表，每行一个行业） */
export interface IndustryConfig {
  industry_key: string;
  display_name: string;
  display_columns: DisplayColumn[];
  filter_fields: DisplayColumn[];
  category_map: Record<string, string>;
  spec_schema: Record<string, { type: string; unit?: string; label?: string; enumOptions?: string[] }>;
  auto_generated: number;
  created_at?: string;
  updated_at?: string;
}

/** 推断出的单字段（G2 SchemaInference → 预览用） */
export interface InferredField {
  key: string;
  label: string;
  source: string;
  type: IndustryFieldType;
  unit?: string;
  enumOptions?: string[];
  frequency: number;
  confidence: number;
}

/** 整行业推断结果 */
export interface InferredIndustry {
  industryKey: string;
  displayName: string;
  fields: InferredField[];
  categories: string[];
  sampleSize: number;
}

/** P0-A: 站点发现结果（POST /api/discover/all 返回） */
export interface DiscoverResult {
  ok: boolean;
  results: Array<{
    brandId: number;
    brandName: string;
    sites: DiscoveredSite[];
    alerts: number;
  }>;
}
