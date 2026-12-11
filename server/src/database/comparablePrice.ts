/**
 * 跨品牌价格对标口径的 SQL 谓词（单一真相源）。
 *
 * 背景：products 同时存 USD/EUR/GBP/CAD/AUD 标价（实测竞品 5 币种并存）。
 * 均价、价差、价格矩阵若直接 AVG(price)，等于把 €669 与 $3088 当同一单位相加，
 * 结论不可比。此前读路径（DashboardRepository）、写路径（SnapshotService）、
 * 分析路径（PriceAnalyzer）各写一份 `price>0`，口径不一致且都会混算。
 *
 * 本模块把「可比价」定义收敛为一条谓词：有价 + 排除哨兵占位 + 基准币种。
 * 不引入汇率、不新增衍生字段，符合第一阶段零密钥 / 官方字段优先的设计。
 *
 * 注意：price_coverage（有价占比）衡量的是数据完整性，不是可比性，
 * 因此仍只排除 0/NULL/哨兵，不过滤币种——不要复用本谓词。
 */
import { COMPARABLE_CURRENCY, MAX_REAL_PRODUCT_PRICE } from '@cia/shared';

export function comparablePriceSql(alias = 'p'): string {
  return `${alias}.price > 0 AND ${alias}.price < ${MAX_REAL_PRODUCT_PRICE} AND ${alias}.currency = '${COMPARABLE_CURRENCY}'`;
}

/** 「有价占比」口径：排除 0/NULL/哨兵，但不限制币种（衡量完整性而非可比性）。 */
export function pricedSql(alias = 'p'): string {
  return `${alias}.price > 0 AND ${alias}.price < ${MAX_REAL_PRODUCT_PRICE}`;
}
