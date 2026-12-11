/**
 * 路由共享模块：常量与格式化/解析辅助函数
 * 从 app.ts 抽出，供各 domain 路由复用，消除重复定义、降低 app.ts 体积。
 */

// 区域常量已统一至单一真相源 server/src/regions.ts（消除 _shared / CrawlManager / SiteDiscoverer 三处副本漂移）。
// 此处 re-export，保持 catalog/dashboard/crawl 现有 import 不变。
export { REGION_LABELS, ALLOWED_REGIONS } from '../regions.js';

/** 安全解析 JSON */
export function safeParseJSON(str: string | null, fallback: any): any {
  if (!str) return fallback;
  try { return JSON.parse(str); } catch { return fallback; }
}

/** 格式化产品行（JSON 字段解析） */
export function formatProductRow(row: any) {
  return {
    ...row,
    image_urls: safeParseJSON(row.image_urls, []),
    seo_keywords: safeParseJSON(row.seo_keywords, []),
    blogs: safeParseJSON(row.blogs, []),
    specs: safeParseJSON(row.specs, {}),
    sourceDataPath: row.source_data_path || null,
    crawlResultId: row.crawl_result_id || null,
    qualityFlags: safeParseJSON(row.quality_flags, []),
    lastCrawledAt: row.last_crawled_at || null,
    region: row.region || 'US',
    // 来源平台 ID（运营交叉验证用）
    sourceProductId: row.source_product_id || null,
    sourceVariantId: row.source_variant_id || null,
    sourceHandle: row.source_handle || null,
    sourceSku: row.source_sku || null,
    variantCount: row.variant_count || 0,
  };
}

/** 格式化报告 */
export function formatReport(report: any) {
  return {
    ...report,
    summary: safeParseJSON(report.summary, {}),
  };
}
