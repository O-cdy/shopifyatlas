-- 006: 产品规格增强字段的「性能索引」
--
-- ⚠️ 重要：power_watt / spec_type 两列已在 001_init.sql 的 products 基表中定义。
-- 本迁移 不再 ALTER 加列（否则在全新库上会触发「重复列」错误导致服务启动失败）。
-- 此处仅补齐查询加速索引（IF NOT EXISTS 幂等，重复执行安全）。

-- 索引加速筛选
CREATE INDEX IF NOT EXISTS idx_products_power ON products(power_watt);
CREATE INDEX IF NOT EXISTS idx_products_spec_type ON products(spec_type);
