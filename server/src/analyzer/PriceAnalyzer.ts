/**
 * 价格分析引擎 - 核心分析逻辑
 *
 * 生成价格矩阵：品类 x 容量 x 类型 → 各品牌价格对比
 */

import { getDb } from '../database/db.js';
import {
  Brand, Category, SubCategory, ProductType,
  AnalysisInsight, InsightType, InsightSeverity, BrandPriceData,
  PriceMatrixItem,
} from './types.js';
import { getRuntimeBrandKeys } from '../services/brandKeys.js';
import { comparablePriceSql } from '../database/comparablePrice.js';

export class PriceAnalyzer {
  /**
   * 解析「本品」品牌：运行时从 brands 表 is_competitor=0 读取，
   * 避免写死 'Bluetti'（P0 解耦）。fallback 到 'bluetti' 保证旧数据不崩。
   */
  private getPrimaryKey(): Brand {
    try {
      const db = getDb();
      const row = db.prepare('SELECT name FROM brands WHERE is_competitor = 0 ORDER BY sort_order LIMIT 1').get() as { name: string } | undefined;
      return (row?.name || 'Bluetti').toLowerCase() as Brand;
    } catch {
      return 'bluetti' as Brand;
    }
  }

  private getPrimaryName(): string {
    try {
      const db = getDb();
      const row = db.prepare('SELECT name FROM brands WHERE is_competitor = 0 ORDER BY sort_order LIMIT 1').get() as { name: string } | undefined;
      return row?.name || 'Bluetti';
    } catch {
      return 'Bluetti';
    }
  }

  /**
   * 生成价格矩阵 - 核心分析方法
   *
   * 维度: Category(4) x SubCategory(3) x ProductType(2) = 24个细分市场
   * 每个细分市场计算4品牌的价格统计
   */
  async generatePriceMatrix(): Promise<PriceMatrixItem[]> {
    const allProducts = this.getAllProductsWithBrand();
    const groups = this.groupByDimensions(allProducts);

    return Object.entries(groups).map(([key, products]) => {
      const [category, subCategory, type] = key.split('|');

      return {
        category: category as Category,
        subCategory: subCategory as SubCategory,
        type: type as ProductType,
        brandPrices: this.calculateBrandPrices(products),
      };
    });
  }

  /**
   * 计算各品牌在某细分市场的价格统计数据
   */
  private calculateBrandPrices(
    products: Array<{ brand_name?: string; price: number | null; name: string }>
  ): Partial<Record<Brand, BrandPriceData>> {
    const result: Record<string, BrandPriceData> = {};

    // 阶段3：品牌集改读 brands 表（新品牌入库即纳入矩阵，空表回落种子）
    for (const brand of getRuntimeBrandKeys()) {
      const brandProducts = products.filter(p => {
        const name = p.brand_name?.toLowerCase() || '';
        return name.includes(brand.toLowerCase());
      });

      if (brandProducts.length === 0) continue;

      const validPrices = brandProducts.filter(p => p.price != null && p.price > 0);
      if (validPrices.length === 0) continue;

      const prices = validPrices.map(p => p.price!);
      const primaryData = result[this.getPrimaryKey()];

      result[brand] = {
        avgPrice: this.average(prices),
        minPrice: Math.min(...prices),
        maxPrice: Math.max(...prices),
        productCount: validPrices.length,
        representativeProduct: this.findRepresentative(validPrices as any[]),
        priceAdvantage: this.evaluateAdvantage(brand, prices, primaryData?.avgPrice || 0),
      };
    }

    return result;
  }

  /**
   * 基于规则的分析洞察（AI不可用时的回退方案）
   */
  ruleBasedAnalysis(matrix: PriceMatrixItem[]): AnalysisInsight[] {
    const insights: AnalysisInsight[] = [];

    for (const item of matrix) {
      const primary = item.brandPrices[this.getPrimaryKey()];

      for (const [brand, data] of Object.entries(item.brandPrices)) {
        if (!data || brand === this.getPrimaryKey()) continue;
        if (!primary) continue;

        const gap = data.avgPrice - primary.avgPrice;
        const gapPercent = (gap / primary.avgPrice) * 100;

        // 价格差距洞察
        if (Math.abs(gapPercent) > 20) {
          insights.push({
            type: 'price_gap' as InsightType,
            title: `${item.category}/${item.subCategory}(${item.type}) ${brand} vs ${this.getPrimaryName()}价差${gapPercent.toFixed(1)}%`,
            description: `${this.getPrimaryName()}均价$${primary.avgPrice}，${brand}均价$${data.avgPrice}，价差$${gap.toFixed(2)}（${gapPercent > 0 ? `${this.getPrimaryName()}便宜` : `${brand}便宜`}）`,
            severity: Math.abs(gapPercent) > 35 ? 'critical' : 'warning' as InsightSeverity,
            relatedBrands: [brand as Brand],
            dataPoints: {
              category: item.category,
              subCategory: item.subCategory,
              type: item.type,
              bluettiAvg: primary.avgPrice,
              competitorAvg: data.avgPrice,
              gapPercent: gapPercent,
              competitorProducts: data.productCount,
            },
          });
        }
      }
    }

    // 竞争威胁洞察
    const threatSegments = matrix.filter(item => {
      const primary = item.brandPrices[this.getPrimaryKey()];
      if (!primary) return false;
      for (const [brand, data] of Object.entries(item.brandPrices)) {
        if (!data || brand === this.getPrimaryKey()) continue;
        if (data.avgPrice < primary.avgPrice * 0.9 && data.productCount >= 3) return true;
      }
      return false;
    });

    if (threatSegments.length > 0) {
      insights.push({
        type: 'threat' as InsightType,
        title: `${threatSegments.length}个细分市场面临低价竞争威胁`,
        description: threatSegments.map(s =>
          `${s.category}/${s.subCategory}(${s.type})`
        ).join(', '),
        severity: 'warning' as InsightSeverity,
        relatedBrands: getRuntimeBrandKeys().filter(b => b !== this.getPrimaryKey()) as Brand[],
        dataPoints: { threatenedSegments: threatSegments.length },
      });
    }

    return insights.slice(0, 15); // 最多返回15条洞察
  }

  /* ========== 私有方法 ========== */

  /** 哨兵价上限：品牌运营把不展示的占位品价格设为 999999/9999999.99 等整数哨兵值。
   *  这是正常运营行为而非脏数据，但代表的是"标价占位"而非真实售价，必须从价格对标中排除。
   *  用官方 price 字段判定，不造衍生 flag。 */

  /** 获取所有在售产品及品牌名（排除标价占位品） */
  private getAllProductsWithBrand(): any[] {
    try {
      return getDb().prepare(`
        SELECT p.*, b.name as brand_name FROM products p
        JOIN brands b ON p.brand_id = b.id
        WHERE p.is_active = 1 AND ${comparablePriceSql('p')}
      `).all();
    } catch {
      return [];
    }
  }

  /** 按三维分组 */
  private groupByDimensions(products: any[]): Record<string, any[]> {
    return products.reduce((groups, product) => {
      const cat = product.category || Category.ENERGY_STORAGE;
      const subCat = product.sub_category || SubCategory.UNSPECIFIED;
      const typ = product.type || ProductType.STANDALONE;
      const key = `${cat}|${subCat}|${typ}`;

      if (!groups[key]) groups[key] = [];
      groups[key].push(product);
      return groups;
    }, {} as Record<string, any[]>);
  }

  private average(arr: number[]): number {
    return arr.reduce((sum, v) => sum + v, 0) / arr.length;
  }

  /** 选择代表性产品（最接近均价的） */
  private findRepresentative(
    products: Array<{ price: number; name: string }>
  ): string {
    if (products.length === 0) return '';
    const avg = this.average(products.map(p => p.price));
    let closest = products[0];
    let minDiff = Math.abs(closest.price - avg);

    for (const p of products) {
      const diff = Math.abs(p.price - avg);
      if (diff < minDiff) {
        minDiff = diff;
        closest = p;
      }
    }
    return closest.name;
  }

  /**
   * 评估价格优势等级
   *
   * 相对Bluetti:
   * - high: Bluetti有明显价格优势或持平(竞品贵>10%)
   * - medium: 价格相近(差异在10%内)
   * - low: 竞品有价格优势(竞品便宜>10%)
   */
  private evaluateAdvantage(
    brand: string, competitorPrices: number[], bluettiAvg: number
  ): 'high' | 'medium' | 'low' {
    if (brand === this.getPrimaryKey()) return 'high';

    const compAvg = competitorPrices.length > 0
      ? competitorPrices.reduce((a, b) => a + b, 0) / competitorPrices.length
      : 0;

    if (compAvg === 0 || bluettiAvg === 0) return 'medium';

    const ratio = compAvg / bluettiAvg;
    if (ratio > 1.10) return 'high';       // 竞品比Bluetti贵10%以上 -> Bluetti优势
    if (ratio < 0.90) return 'low';        // 竞品比Bluetti便宜10%以上 -> 竞品优势
    return 'medium';                       // 持平
  }
}
