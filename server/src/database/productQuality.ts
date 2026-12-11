/**
 * 产品「数据质量」维度的 SQL 谓词单源（#461 / 阶段2·P3）。
 *
 * 为什么质量维度需要单独一套机制，而不能像 brand/category 那样 GROUP BY 出分面：
 *   1) quality_flags 是爬取时写入的 JSON 数组（多值，见 crawler/types.ts:126），
 *      同一行可同时命中 missing_price 与 missing_image，GROUP BY 会把它当成一个整体字符串；
 *   2) 部分判据还叠加了「列的实际空形态」——如 image_urls 的 NULL / '' / '[]' / 'null'
 *      （阶段D #457 引入，用于覆盖「标记漏打但列确实为空」的不一致）。
 * 因此分面计数必须「逐候选值套用与列表筛选完全相同的谓词」再计数，
 * 否则会出现「下拉显示 N 条，点进去筛出 M 条」的口径漂移——这正是本模块存在的理由。
 *
 * 引用方：
 *   - routes/products.ts：GET / 、GET /export 的筛选 + GET /facets 的 quality 分面计数；
 *   - 后续 P4（#462）仪表盘缺图计数对齐亦应复用此处，避免出现第三份手抄口径。
 * 放在 database/ 层而非 routes/ 下，是为了让 repositories 与其他路由都能引用而不产生层向倒置。
 */

/**
 * 质量筛选候选值：与前端 client/src/components/products/helpers.ts:43 的
 * FILTER_OPTIONS.quality 镜像（前端下拉有几项，这里就应算几项）。
 *
 * 未上收到 shared/：server 侧目前没有 shared 包的 import 接线（regions.ts:5 同样以注释镜像），
 * 为一个 5 元素常量单独打通跨包构建配置，成本高于收益；若后续 server 正式接入 shared，
 * 此常量与前端选项应一并上收为单一真相源。
 */
export const QUALITY_FACET_VALUES = [
  'clean',
  'missing_price',
  'missing_image',
  'missing_capacity',
  'missing_specs',
] as const;

/**
 * 生成质量维度的 SQL 谓词片段（自带括号、不含 AND 前缀）及其参数。
 * 表别名固定为 p（products），调用方需保证 FROM products p。
 */
export function qualityPredicate(quality: string): { sql: string; params: any[] } {
  if (quality === 'clean') {
    // 完好 = 不带任何质量标记；覆盖 NULL / 空串 / 空数组 / 字面 'null' 四种空形态
    return {
      sql: `(p.quality_flags IS NULL OR p.quality_flags = '' OR p.quality_flags = '[]' OR p.quality_flags = 'null')`,
      params: [],
    };
  }
  if (quality === 'missing_image') {
    // 阶段D(#457)：缺图判定统一——quality_flags 含 missing_image「或」image_urls 为任一空形态，
    // 覆盖「标记缺失但列非空 / 列空但标记漏打」两种不一致，避免漏判。
    return {
      sql: `(p.quality_flags LIKE ? OR p.image_urls IS NULL OR p.image_urls = '' OR p.image_urls = '[]' OR p.image_urls = 'null')`,
      params: ['%"missing_image"%'],
    };
  }
  // 其余标记：JSON 文本包含匹配（带引号避免 missing_spec 误命中 missing_specs 之类的前缀包含）
  return { sql: `(p.quality_flags LIKE ?)`, params: [`%"${quality}"%`] };
}
