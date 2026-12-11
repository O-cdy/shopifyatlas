-- Phase C (2026-07-22)：product_blogs 关联表，收口博客双写（R-A1）
-- 背景：bulkInsert 此前既写 products.blogs 内嵌 JSON，又调用 persistBlogs 写独立 blogs 表 → 同一博客存两份。
-- 方案：blogs 表为语言级实体（唯一），product_blogs 记录「产品 ↔ 博客」多对多关联；
--   products.blogs JSON 停写（恒 '[]'）。同一篇博客可被同站多个产品复用，仅存一行。
-- reason：关联来源（如 'crawl' / 'blogsOnly-merge'），便于溯源。

CREATE TABLE IF NOT EXISTS product_blogs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  blog_id INTEGER NOT NULL REFERENCES blogs(id) ON DELETE CASCADE,
  reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(product_id, blog_id)
);

CREATE INDEX IF NOT EXISTS idx_product_blogs_product ON product_blogs(product_id);
CREATE INDEX IF NOT EXISTS idx_product_blogs_blog ON product_blogs(blog_id);
