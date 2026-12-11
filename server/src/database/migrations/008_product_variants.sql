-- =============================================
-- 008: 变体级数据落库 + 变体价格历史
-- =============================================
-- 背景：
--   此前产品只存 variants[0] 的价与 id，组合品（bundle）每个 SKU 的独立价
--   与价格趋势全部丢失在结构化层之外（仅存于 _rawSource JSON 文件，不可查询）。
--   去重键为 url，handle 一变即产生新行、旧 price_history 悬空。
-- 目标：变体成为一等公民，可逐 SKU 追踪价格趋势；产品去重以平台
--   source_product_id 为主（url 兜底），抗 URL 变更。

-- 变体表：每个产品下挂多个变体（组合品各 SKU / 单品单变体）
CREATE TABLE IF NOT EXISTS product_variants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  source_variant_id TEXT,                 -- Shopify variant_id（稳定，跨爬不变）
  source_product_id TEXT,                 -- 反范式冗余，便于按源站 SKU 关联查询
  title TEXT,                             -- 变体标题 / 选项组合（如 "AC200MAX + 2×B300"）
  sku TEXT,
  price REAL,
  compare_at_price REAL,
  currency TEXT DEFAULT 'USD',
  available INTEGER,                      -- 0/1/null（库存可售性）
  option1 TEXT, option2 TEXT, option3 TEXT,
  position INTEGER,
  source_data TEXT,                      -- JSON: 原始变体字段快照（溯源）
  is_active INTEGER DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

-- 去重键：同一产品下，以 source_variant_id 优先、缺省回落 sku/title
CREATE UNIQUE INDEX IF NOT EXISTS idx_pv_unique
  ON product_variants(product_id, COALESCE(source_variant_id, sku, title));

CREATE INDEX IF NOT EXISTS idx_pv_svid ON product_variants(source_variant_id);
CREATE INDEX IF NOT EXISTS idx_pv_product ON product_variants(product_id);
CREATE INDEX IF NOT EXISTS idx_pv_active ON product_variants(product_id, is_active);

-- 变体价格历史：与 price_history 同构，键 variant_id
CREATE TABLE IF NOT EXISTS variant_price_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  variant_id INTEGER NOT NULL REFERENCES product_variants(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  price REAL NOT NULL,
  compare_at_price REAL,
  currency TEXT DEFAULT 'USD',
  available INTEGER,
  source_url TEXT,
  crawled_at TEXT DEFAULT (datetime('now')),
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_vph_variant ON variant_price_history(variant_id);
CREATE INDEX IF NOT EXISTS idx_vph_date ON variant_price_history(crawled_at);
CREATE INDEX IF NOT EXISTS idx_vph_product ON variant_price_history(product_id);

-- 产品去重增强：以平台 source_product_id 为主键（url 变更不丢历史）
CREATE INDEX IF NOT EXISTS idx_products_brand_srcpid
  ON products(brand_id, source_product_id);
