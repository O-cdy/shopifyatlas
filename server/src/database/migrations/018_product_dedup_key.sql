-- P0（#632）：产品级去重硬化 —— 根治历史「行膨胀」回归
--
-- 背景：此前 bulkInsert 仅在代码层按 (brand_id, source_product_id) 去重，无 DB 层约束。
-- 一旦某写入路径产生「身份不稳定」的行（DOM 回退路径 source_product_id 为空，或 url 每爬必变），
-- 就会静默累积重复行（历史曾出现 Anker 1448 行 / 真实 500 产品的膨胀）。
-- 本迁移在 DB 层加一道硬约束，使回归即报错而非静默累积。
--
-- 身份键 dedup_key 取值优先级（与 server 端 computeDedupKey 完全一致）：
--   P:<source_product_id>  >  H:<source_handle>  >  U:<url>
-- 保证非空且跨爬稳定。

-- 1) 新增身份列（execMigrationIdempotent 已对 ADD COLUMN 做存在性守卫，可重复跑）
ALTER TABLE products ADD COLUMN dedup_key TEXT;

-- 2) 回填存量（幂等：仅补 NULL）
UPDATE products
SET dedup_key = CASE
  WHEN source_product_id IS NOT NULL THEN 'P:' || source_product_id
  WHEN source_handle      IS NOT NULL THEN 'H:' || source_handle
  ELSE 'U:' || COALESCE(url, 'missing-' || id)
END
WHERE dedup_key IS NULL;

-- 3) 修复遗留 DOM 路径孤儿行：无 source_product_id/handle，但 URL 形如 /products/{handle}
--    抽取 handle 作为稳定身份，使其在重爬同 handle 页面时能被去重（不再累积）。
--    仅处理「无 query 串」的干净产品 URL，避免误截参数。
UPDATE products
SET source_product_id = substr(url, instr(url, '/products/') + 10),
    source_handle      = substr(url, instr(url, '/products/') + 10),
    dedup_key          = 'P:' || substr(url, instr(url, '/products/') + 10)
WHERE source_product_id IS NULL
  AND url LIKE '%/products/%'
  AND url NOT LIKE '%?%'
  AND url NOT LIKE '%#%'
  AND instr(url, '/products/') > 0;

-- 4) 硬约束：品牌内产品级唯一（强制拦截重复写入）
CREATE UNIQUE INDEX IF NOT EXISTS uq_products_brand_dedup ON products(brand_id, dedup_key);
