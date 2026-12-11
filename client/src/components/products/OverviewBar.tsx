import type { Product } from '../../services/types';
import { CATEGORY_MAP } from '../../lib/display';
import { OverviewPanel, type DimensionConfig } from '../overview/OverviewPanel';
import { BRAND_COLORS } from '../../utils/brandColors';

const REGION_COLORS = ['#0369a1', '#0891b2', '#0d9488', '#7c3aed', '#db2777', '#ea580c', '#ca8a04', '#16a34a'];
const CAT_COLORS = ['#0369a1', '#0891b2', '#0d9488', '#7c3aed'];

// 产品页概览维度（区域 / 品类 / 品牌）——行为与原内联实现 verbatim 等价。
const PRODUCT_DIMENSIONS: DimensionConfig<Product>[] = [
  { key: 'region', title: '区域', accessor: (p) => p.region || 'US', colors: REGION_COLORS, limit: 6 },
  { key: 'category', title: '品类', accessor: (p) => CATEGORY_MAP[p.category] || p.category || '未分类', colors: CAT_COLORS },
  { key: 'brand', title: '品牌', accessor: (p) => p.brand_name || '—', colors: BRAND_COLORS, limit: 4 },
];

/**
 * 可折叠概览摘要条（产品页）：现为通用 OverviewPanel 的薄包壳（P2 #375）。
 * 维度声明式配置，统计逻辑复用 OverviewPanel.computeDistribution。
 */
export function OverviewBar({ products, open, onToggle }: { products: Product[]; open: boolean; onToggle: () => void }) {
  return (
    <OverviewPanel
      items={products}
      dimensions={PRODUCT_DIMENSIONS}
      open={open}
      onToggle={onToggle}
      heroLabel="条产品"
    />
  );
}
