-- Phase A (2026-07-22)：独立 blogs 表（语言级实体），替代 products.blogs 内嵌 JSON
-- 粒度：一行博客 = 某语言站点(brand_sites)下的一篇文章；
--   EN /blogs/x 与 FR /fr/blog/x 自然分两行（满足「勾 .ca 自动爬 EN+FR 博客」）。
-- 冗余 language 列：存 bare lang（fr/en/de），便于「跨品牌查所有法语博客」WHERE language='fr'。

CREATE TABLE IF NOT EXISTS blogs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id INTEGER REFERENCES brand_sites(id) ON DELETE CASCADE,
  brand_id INTEGER NOT NULL REFERENCES brands(id),
  region TEXT NOT NULL,
  language TEXT NOT NULL,
  title TEXT,
  url TEXT NOT NULL,
  excerpt TEXT,
  published_at TEXT,
  image_url TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- site_id 可空（反查失败时以 NULL 兜底），用 COALESCE 保证去重索引对 NULL 也生效
CREATE UNIQUE INDEX IF NOT EXISTS uq_blogs_site_url ON blogs(COALESCE(site_id, -1), url);
CREATE INDEX IF NOT EXISTS idx_blogs_brand_region ON blogs(brand_id, region);
CREATE INDEX IF NOT EXISTS idx_blogs_language ON blogs(language);

-- ① 清旧 47 条 Facebook 分享按钮垃圾（products.blogs 内嵌 JSON 全部作废，不迁移）
UPDATE products SET blogs = '[]' WHERE COALESCE(blogs, '') LIKE '%facebook.com/share%';
