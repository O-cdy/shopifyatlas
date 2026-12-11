-- =============================================
-- 竞品情报系统 - 数据可追溯迁移
-- 为 products 增加 crawl_result_id（关联到具体爬取任务）
-- 每次真实爬取的产品都必须带上该字段，确保数据可追溯。
-- =============================================

-- 关联爬取任务（来源可追溯）
ALTER TABLE products ADD COLUMN crawl_result_id INTEGER REFERENCES crawl_tasks(id);

-- 索引：加速按爬取任务查询
CREATE INDEX IF NOT EXISTS idx_products_crawl_result ON products(crawl_result_id);

-- 说明：source_data_path 列已在 001_init.sql 中创建，
-- 爬虫在爬取每个产品时会将原始 JSON 写入
-- data/crawl-results/<brand>/<product>_<timestamp>.json
-- 并通过 /api/products/:id/source 接口对外提供溯源。
