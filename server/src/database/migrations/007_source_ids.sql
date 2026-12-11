-- 007: 来源平台 ID 追踪字段（供运营交叉验证）
--
-- 爬取数据来自 Shopify / 官网等平台，原始 product_id、variant_id、handle、sku
-- 是运营在源站定位 SKU 的关键凭证。此前未采集，现补齐。

ALTER TABLE products ADD COLUMN source_product_id TEXT;
ALTER TABLE products ADD COLUMN source_variant_id TEXT;
ALTER TABLE products ADD COLUMN source_handle TEXT;
ALTER TABLE products ADD COLUMN source_sku TEXT;

CREATE INDEX IF NOT EXISTS idx_products_source_pid ON products(source_product_id);
CREATE INDEX IF NOT EXISTS idx_products_source_handle ON products(source_handle);
