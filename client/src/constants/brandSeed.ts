/* ========================================
 * 品牌种子（阶段6-T4 / P-ARCH-3 外置）
 * ----------------------------------------------------
 * 此前 BRAND_CONFIG 在 utils/brandColors.ts 内联硬编码 4 品牌
 * （身份 + 颜色耦合于一处字面量），新增品牌需改结构。
 *
 * 外置策略：
 *  - BRAND_SEED：品牌「身份」种子，镜像 server brands 表
 *    （id / name / is_competitor），单一可维护入口。
 *  - BRAND_COLOR_SEED：品牌「呈现色」种子，属 UI 主题关切，
 *    刻意不进 DB（DB 管身份、客户端管主题，职责正交）。
 *  - BRAND_CONFIG 由 buildBrandConfig(BRAND_SEED, BRAND_COLOR_SEED)
 *    派生，杜绝手抄字面量；消费方（display.ts / api.ts / PriceCharts）
 *    零改动。
 * ======================================== */

/** 品牌身份种子（与 server brands 表保持镜像） */
export interface BrandSeed {
  key: string;        // 稳定 slug，供 PriceCharts / 数据管线对齐
  name: string;
  isCompetitor: boolean;
  brandId: number;
}

export const BRAND_SEED: BrandSeed[] = [
  { key: 'bluetti', name: 'Bluetti', isCompetitor: false, brandId: 1 },
  { key: 'jackery', name: 'Jackery', isCompetitor: true, brandId: 2 },
  { key: 'ecoflow', name: 'EcoFlow', isCompetitor: true, brandId: 3 },
  { key: 'anker', name: 'Anker Solix', isCompetitor: true, brandId: 4 },
];

/** 品牌呈现色种子（key = BrandSeed.key） */
export const BRAND_COLOR_SEED: Record<string, string> = {
  bluetti: '#00A0E9',
  jackery: '#FFD700',
  ecoflow: '#FF6B35',
  anker: '#4ECDC4',
};
