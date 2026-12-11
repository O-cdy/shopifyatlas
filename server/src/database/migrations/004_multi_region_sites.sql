-- =============================================
-- 004_multi_region_sites.sql
-- 多国家站点支持 + 品牌URL修正
--
-- 背景：各品牌有多个区域站点（us/de/eu/jp等），
--       需要支持按区域爬取、自动发现新站点。
--       同时修正 Bluetti/EcoFlow 的错误 URL。
-- =============================================

-- 品牌站点表（一对多：一个品牌可有多个区域站点）
CREATE TABLE IF NOT EXISTS brand_sites (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    brand_id INTEGER NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
    region TEXT NOT NULL DEFAULT 'US',          -- 区域代码: US/EU/DE/JP/AU 等
    site_url TEXT NOT NULL UNIQUE,               -- 该区域的完整站 URL
    locale TEXT DEFAULT 'en-US',                 -- 语言环境
    is_primary BOOLEAN DEFAULT 0,                -- 是否为该品牌主站
    is_active BOOLEAN DEFAULT 1,                 -- 是否启用爬取
    last_crawled_at TEXT,                        -- 最后爬取时间
    discovered_at TEXT DEFAULT (datetime('now')), -- 发现时间（自动发现时写入）
    discovery_source TEXT DEFAULT 'manual',      -- 来源: manual / auto_scan / alert
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_brand_sites_brand ON brand_sites(brand_id);
CREATE INDEX IF NOT EXISTS idx_brand_sites_region ON brand_sites(region);
CREATE INDEX IF NOT EXISTS idx_brand_sites_url ON brand_sites(site_url);

-- 给 brands 表加 region 默认字段（兼容旧逻辑）
ALTER TABLE brands ADD COLUMN default_region TEXT DEFAULT 'US';
-- 注意：products.region 已在 001_init.sql 建表时创建；
--       daily_stats_snapshot.price_coverage 已在 003 创建。
--       此处不再重复 ADD，否则全新库初始化会因"重复列"而崩溃（N3）。

-- 修正种子数据中的错误 URL，并插入正确的 US 站点到 brand_sites

-- 修正 Bluetti URL: bluetti.com 是 B 站 → bluettipower.com 是 C 端消费者站
UPDATE brands SET website = 'https://www.bluettipower.com' WHERE name = 'Bluetti';
-- 修正 EcoFlow URL: ecoflow.com 是全球站 → us.ecoflow.com 是 US 站
UPDATE brands SET website = 'https://us.ecoflow.com' WHERE name = 'EcoFlow';

-- 插入四个品牌的 US 主站点
INSERT OR IGNORE INTO brand_sites (brand_id, region, site_url, locale, is_primary)
SELECT id, 'US', website, 'en-US', 1 FROM brands WHERE name IN ('Bluetti','Jackery','EcoFlow','Anker Solix');

-- 站点发现预警表（当扫描到新域名时记录）
CREATE TABLE IF NOT EXISTS site_discovery_alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    brand_id INTEGER NOT NULL REFERENCES brands(id),
    site_url TEXT NOT NULL,
    region_guess TEXT,                           -- 推测的区域（从子域/TLD推断）
    status TEXT DEFAULT 'pending',               -- pending / confirmed / dismissed / false_positive
    checked_at TEXT,
    notes TEXT,
    created_at TEXT DEFAULT (datetime('now'))
);
