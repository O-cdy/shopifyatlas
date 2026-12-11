-- 阶段E(#458)：产品筛选加速索引（区域化）
--
-- 原方案提议 (region, power_watt) / (region, capacity_kwh)，但核查既有迁移后发现：
--   1) power_watt 已有单列索引 idx_products_power（006_product_specs_enhanced.sql:8）；
--   2) capacity_kwh 已有单列索引 idx_products_capacity（001_init.sql:53）；
--   3) 产品筛选 WHERE 从不按 power_watt / capacity_kwh 等值过滤（"100~200W"走的是
--      sub_category 文本容量段），故这两组复合索引不会被查询计划采用——惰性索引，纯写放大，零收益。
-- 实际缺失且被「区域化」查询普遍命中的是 region 单列索引，及其与常用筛选维度的复合。
--
-- 下列索引均 IF NOT EXISTS，可独立回退（DROP 即还原），零 schema 破坏、零前端改动、零行为变化。
-- 在 1544 行体量下收益微小（全表扫 < 5ms），属「防御性 / 未来多区域扩容」预留，零风险。

-- 区域是几乎所有读路径（列表 / facets / 仪表盘）的通用等值过滤维度，此前无单列索引 → 全表扫 region。
CREATE INDEX IF NOT EXISTS idx_products_region ON products(region);

-- 覆盖用户原始投诉组合「区域 + 100~200W（sub_category 文本段）」，以及「区域 + 品类」等多维筛选。
CREATE INDEX IF NOT EXISTS idx_products_region_sub_category ON products(region, sub_category);
