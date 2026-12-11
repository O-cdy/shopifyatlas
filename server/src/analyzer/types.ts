/**
 * 分析模块 - 类型定义
 */

import { Brand, Category, SubCategory, ProductType } from '../crawler/types.js';
export { Brand, DEFAULT_BRAND_KEYS, Category, SubCategory, ProductType } from '../crawler/types.js';

/** 品牌价格统计数据 */
export interface BrandPriceData {
  avgPrice: number;
  minPrice: number;
  maxPrice: number;
  productCount: number;
  representativeProduct: string;
  priceAdvantage: 'high' | 'medium' | 'low';  // 相对Bluetti的价格优势
}

/** 价格矩阵项 */
export interface PriceMatrixItem {
  category: Category;
  subCategory: SubCategory;
  type: ProductType;
  brandPrices: Partial<Record<Brand, BrandPriceData>>;
}

/** 分析洞察类型 */
export type InsightType = 'price_gap' | 'market_position' | 'trend' | 'opportunity' | 'threat';
export type InsightSeverity = 'info' | 'warning' | 'critical';

/** 分析洞察 */
export interface AnalysisInsight {
  type: InsightType;
  title: string;
  description: string;
  severity: InsightSeverity;
  relatedBrands: Brand[];
  dataPoints: Record<string, unknown>;
}

