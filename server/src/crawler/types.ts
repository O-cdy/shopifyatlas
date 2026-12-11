/**
 * 爬虫模块 - 类型定义
 */

import type { BlogPost, ProductSpecs } from '@cia/shared';

/** 品牌键：运行时即小写字符串。ShopifyAtlas 全面数据驱动（brands 表 + industry_configs），
 * 不再用枚举；URL 接入的新品牌以 brands.name 小写为键（见 CrawlManager.normalizeBrandKey）。
 * P4(B2)：原 `enum Brand` 已移除，改为类型别名 + 单一配置常量，消除散落字面量。 */
export type Brand = string;

/** 品牌键 fallback 种子（阶段3 / 2026-07-30：已降级为纯回退常量）。
 * 运行期「未显式指定品牌」的缺省集一律经 `services/brandKeys.getRuntimeBrandKeys()`
 * 从 brands 表派生（新品牌入库即生效）；本常量仅在表空/DB 异常时兜底，
 * 业务代码不得再直接引用它（引用点应走 brandKeys 单源）。 */
export const DEFAULT_BRAND_KEYS: readonly string[] = ['bluetti', 'jackery', 'ecoflow', 'anker'];

/** 品类枚举 */
export enum Category {
  ENERGY_STORAGE = '储能',        // 便携储能电源（按 kWh 容量分类）
  SOLAR_PANEL = '太阳能板',       // 太阳能板/光伏板（按 W 功率分类）
  BATTERY_PACK = '电池包',        // 扩容电池包
  ACCESSORY = '配件',             // 转换器/线缆/支架等
  OTHER = '其他生态产品',         // 不属于上述的生态产品（不强行分配）
}

/** 子品类：按品类使用不同维度 */
export enum SubCategory {
  // === 储能（按 kWh 容量） ===
  KWH_1 = '1度电(≤1kWh)',
  KWH_1_2 = '1-2度电(1-2kWh)',
  KWH_3_PLUS = '3度电+(≥3kWh)',

  // === 太阳能板（按 W 功率） ===
  W_100 = '100W以下(<100W)',
  W_100_200 = '100W-200W',
  W_200_400 = '200W-400W',
  W_400_PLUS = '400W+(>400W)',

  // === 通用（电池包 / 配件 / 其他） ===
  UNSPECIFIED = '未细分',
}

/** 产品类型 */
export enum ProductType {
  BUNDLE = '组合品',
  STANDALONE = '单品'
}

// 注：BlogPost / ProductSpecs 已迁至 @cia/shared（跨栈单源，详见 types/crawler.ts）。

/**
 * 爬取的变体数据（组合品各 SKU / 单品单变体）。
 * 成为一等公民：逐变体落库 + 逐变体价格历史，使组合品每个 SKU
 * 的独立价与其趋势均可追踪（此前仅 variants[0] 被抽进产品行）。
 */
export interface CrawledVariant {
  /** 来源平台变体 ID（Shopify variant_id，跨爬稳定） */
  sourceVariantId?: string;
  /** 来源平台产品 ID（反范式冗余，便于关联查询） */
  sourceProductId?: string;
  /** 变体标题 / 选项组合（如 "AC200MAX + 2×B300"） */
  title?: string;
  sku?: string;
  price: number | null;
  compareAtPrice?: number | null;
  /** 可售性：true=有货 / false=缺货 / undefined=未知 */
  available?: boolean | null;
  option1?: string;
  option2?: string;
  option3?: string;
  position?: number | null;
  /** 原始变体 JSON 快照（数据溯源） */
  sourceData?: Record<string, any>;
}

/** 爬取的产品数据 */
export interface CrawledProduct {
  brand: Brand;
  name: string;
  url: string;
  price: number;
  originalPrice?: number;
  currency: string;
  category: Category;
  subCategory: SubCategory;
  capacityKwh: number;
  type: ProductType;
  specs: ProductSpecs;
  description: string;
  images: string[];
  seoKeywords: string[];
  blogs: BlogPost[];
  crawledAt: string;
  /** 变体列表（组合品多个 SKU / 单品 1 个）。成为一等公民，逐变体落库+价格历史 */
  variants?: CrawledVariant[];
  /** 爬取来源区域 (US/EU/DE/JP...) */
  region?: string;
  /** 原始爬取 JSON 文件路径（数据溯源，非 null） */
  sourceDataPath?: string;
  /** 关联爬取任务 ID（数据溯源，非 null） */
  crawlResultId?: number;
  /** 数据质量标记（爬取时计算）：missing_price / missing_image / missing_capacity / missing_specs */
  qualityFlags?: string[];
  /** F5：额定输出功率(W)，可选；缺省时由 ProductRepository 从名称/规格推导回填 */
  powerWatt?: number;
  /** F5：规格类型（美规/欧规…），可选；缺省时由 ProductRepository 从区域推导 */
  specType?: string;
  /** 来源平台原始 ID（Shopify product_id / 官网 SKU），供运营交叉验证 */
  sourceProductId?: string;
  /** 来源平台变体 ID（Shopify variant_id） */
  sourceVariantId?: string;
  /** 来源平台 handle（Shopify slug，用于构建 URL） */
  sourceHandle?: string;
  /** 来源平台 SKU 编码 */
  sourceSku?: string;
  /**
   * §31 原始来源快照（非归一化字段）。
   * Shopify JSON 路径写入完整官方字段（id/title/handle/vendor/tags/variants[] 等）；
   * HTML 回退路径尽力从 JSON-LD 抽取（可能为空）。
   * 此字段随 saveRawData 一同落盘，前端溯源弹窗直接展示。
   */
  _rawSource?: Record<string, any>;
}

/** 产品页面选择器配置 (各品牌子类实现) */
export interface ProductSelectors {
  productList: string;          // 产品列表容器
  productLink: string;         // 产品链接选择器
  name: string;                // 产品名选择器
  price: string;               // 价格选择器
  originalPrice: string;       // 原价选择器
  description: string;         // 描述选择器
  specs: string;               // 规格区域选择器
  images: string;              // 图片选择器
}

/** 阶段分类（发现/解析/入库）—— 由 stage 派生，供前端 stepper 展示（M1-B4）。不影响既有 stage 语义。 */
export type CrawlPhase = 'discover' | 'parse' | 'persist';

/** 将细粒度 stage 归并为高层阶段分类（discover/parse/persist）。
 *  init/crawling→发现, parsing→解析, persist→入库, 其余终态/无阶段→undefined。 */
export function stageToPhase(stage?: string): CrawlPhase | undefined {
  if (stage === 'init' || stage === 'crawling') return 'discover';
  if (stage === 'parsing') return 'parse';
  if (stage === 'persist') return 'persist';
  return undefined;
}

/** 爬取进度事件 */
export interface CrawlProgressEvent {
  brand: Brand;
  stage: 'init' | 'crawling' | 'parsing' | 'analyzing' | 'reporting' | 'persist' | 'done' | 'error';
  /** M1-B4：阶段分类（discover/parse/persist），由 stage 派生，前端 stepper 专用 */
  phase?: CrawlPhase;
  progress: number;            // 0-100
  currentProduct?: string;
  productsCompleted: number;
  productsTotal: number;
  message: string;
  /** 多区域：本次进度所属区域代码（US/EU/DE...）；单区域/缺省为 undefined */
  region?: string;
}

/** 单次爬取的可选项（多区域支持） */
export interface CrawlOptions {
  /** 是否抓取博客/SEO（F2 门控） */
  includeBlogs?: boolean;
  /** 本次爬取所属区域代码（US/EU/DE...）；缺省回落 'US' */
  region?: string;
  /** 本次爬取的目标站点 URL（来自 brand_sites）；缺省回落品牌默认站点 */
  siteUrl?: string;
  /** 内容语言（由 brand_sites.locale 透传），用于给博客标注 locale */
  locale?: string;
  /** 仅合并 locale 博客：复用 products，只从 siteUrl 补爬博客（不重复爬商品） */
  blogsOnly?: boolean;
  /** blogsOnly 模式：已爬取的商品列表（博客将按 locale 合并进这些商品） */
  products?: CrawledProduct[];
}

/** 爬取请求 */
export interface CrawlStartRequest {
  brands?: Brand[];
  categories?: Category[];
  forceRefresh?: boolean;
  /** 关联的爬取任务ID（数据溯源） */
  crawlTaskId?: number;
  /** 断点续跑：已完成的品牌（跳过，兼容旧逻辑） */
  resumeFrom?: Brand[];
  /** 断点续跑：已完成的「品牌×区域」组（如 'bluetti:CA'），粒度比品牌更细 */
  resumeFromGroups?: string[];
  /** 检查点文件标识（默认 'default'） */
  checkpointKey?: string;
  /** F2: 目标区域（白名单：US/EU/DE/JP/UK/AU）；默认 ['US'] */
  regions?: string[];
  /** F2: 数据类型（product/blog/seo）；默认 ['product'] */
  types?: string[];
  /** P0-B: 显式指定要爬取的 brand_sites.id 列表（站点级精确定制）。
   *  提供时跳过 (brand×region) 解析，直接按所选站点爬取。 */
  siteIds?: number[];
  /** 限流模式：本次任务的同 host 最小请求间隔（ms，合法区间 [200, 30000]）。
   *  用于 UI「全量爬取（限流模式）」降低请求压力；不传则沿用 CRAWL_MIN_GAP_MS 环境变量。 */
  minGapMs?: number;
}
