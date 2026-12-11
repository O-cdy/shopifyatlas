/* ========================================
 * 品牌配色单一真相源（P3-3 / R-总-5）
 * ----------------------------------------------------
 * 收敛此前散落于多处的品牌色手抄副本：
 *   - ProductCards / ProductTable 中的 `bid===1 ? '#00A0E9' : '#64748b'` 双份分支
 *   - OverviewBar 的 BRAND_COLORS 调色板数组
 *   - constants/api.ts 的 BRAND_CONFIG（含各品牌色）
 *   - lib/display.ts 的 BRAND_OPTIONS（含 Bluetti 蓝）
 * 全部改从此处取色，杜绝长期漂移。
 * 注意：通用 UI 主题色仍由 styles/variables.css 的
 *   --color-primary / --color-primary-dark 单源承担（#00A0E9 / #007AB8），
 *   本模块只管「品牌维度」配色，职责正交。
 *
 * 阶段6-T4（P-ARCH-3 外置）：BRAND_CONFIG 不再内联硬编码 4 品牌，
 * 改由 constants/brandSeed 的 BRAND_SEED（身份，镜像 brands 表）+ BRAND_COLOR_SEED
 * （呈现色）经 buildBrandConfig 派生，新增品牌仅改种子一处。
 * ======================================== */

import { BRAND_SEED, BRAND_COLOR_SEED, BrandSeed } from '../constants/brandSeed';

/** 本品 Bluetti 的品牌 id（is_competitor = 0） */
export const BRAND_PRIMARY_ID = 1;

/** 本品蓝（= 主题 --color-primary） */
export const BRAND_BLUE = '#00A0E9';
/** 本品蓝·深色（= 主题 --color-primary-dark） */
export const BRAND_BLUE_DARK = '#007AB8';
/** 竞品灰（产品品牌色兜底） */
export const BRAND_GRAY = '#64748b';

/**
 * 品牌产品色：本品(Bluetti, brandId===1) 蓝，竞品灰。
 * 替换原 ProductCards / ProductTable 中的手抄分支。
 */
export function getBrandColor(brandId: number | null | undefined): string {
  return brandId === BRAND_PRIMARY_ID ? BRAND_BLUE : BRAND_GRAY;
}

/** 多品牌调色板（图表 / 概览维度），按品牌顺序稳定。 */
export const BRAND_COLORS: string[] = ['#00A0E9', '#f59e0b', '#10b981', '#8b5cf6'];

/** 统一品牌配置（收敛 api.ts BRAND_CONFIG / display.ts BRAND_OPTIONS 的散落品牌色） */
export interface BrandMeta {
  name: string;
  color: string;
  isCompetitor: boolean;
  brandId: number;
}

/**
 * 阶段6-T4：从「品牌身份种子 + 颜色种子」派生 BRAND_CONFIG。
 * brands 表的身份（id/name/is_competitor）经 BRAND_SEED 镜像进客户端，
 * 颜色属 UI 主题保留在 BRAND_COLOR_SEED；二者在 buildBrandConfig 内组合，
 * 消费方（display.ts / api.ts / PriceCharts）契约不变。
 */
export function buildBrandConfig(
  seeds: BrandSeed[] = BRAND_SEED,
  colorSeed: Record<string, string> = BRAND_COLOR_SEED,
): Record<string, BrandMeta> {
  const cfg: Record<string, BrandMeta> = {};
  for (const s of seeds) {
    cfg[s.key] = {
      name: s.name,
      color: colorSeed[s.key] ?? BRAND_GRAY,
      isCompetitor: s.isCompetitor,
      brandId: s.brandId,
    };
  }
  return cfg;
}

/** 由 server brands 表行（id/name/is_competitor）运行时派生，供未来 API 驱动接入 */
export function buildBrandConfigFromRows(
  rows: { id: number; name: string; is_competitor: number | boolean }[],
  colorSeed: Record<string, string> = BRAND_COLOR_SEED,
): Record<string, BrandMeta> {
  const cfg: Record<string, BrandMeta> = {};
  for (const r of rows) {
    const seed = BRAND_SEED.find((s) => s.name === r.name);
    const key = seed?.key ?? r.name.toLowerCase().replace(/\s+/g, '');
    cfg[key] = {
      name: r.name,
      color: colorSeed[key] ?? BRAND_GRAY,
      isCompetitor: !!r.is_competitor,
      brandId: r.id,
    };
  }
  return cfg;
}

export const BRAND_CONFIG: Record<string, BrandMeta> = buildBrandConfig();
