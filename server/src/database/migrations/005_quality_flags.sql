-- =============================================
-- 005: 数据质量字段体系
-- 为每个爬取产品记录"质量标记"（缺价/缺图/缺容量/缺规格），
-- 供前端「数据质量」视图与复核渠道使用。
-- 注：products.region 列已存在（schema 001），但 bulkInsert/upsert
-- 长期漏写该列，导致多区域点亮后区域会丢失；本迁移一并补齐
-- 写入逻辑（见 ProductModel），并以 DEFAULT 'US' 兜底。
-- =============================================

-- 质量标记（JSON 数组，如 ["missing_price","missing_image"]）
ALTER TABLE products ADD COLUMN quality_flags TEXT;

-- 若将来需要按质量标记建索引可在此添加：
-- CREATE INDEX IF NOT EXISTS idx_products_quality ON products(quality_flags);
