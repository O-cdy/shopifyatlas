-- P1（#634）：站点注册表健康
-- health_status: unknown(默认) / ok / dead；配合 last_crawl_ok_at / last_health_check_at
-- 实现「健康感知选站」——死链 is_primary 站点不再被优先选中导致整品牌 0 产品。
-- 探针（siteHealthProbe）仅设置信号、不自动停用（避免 429 误判），人工停用仍保留。

ALTER TABLE brand_sites ADD COLUMN health_status TEXT NOT NULL DEFAULT 'unknown';
ALTER TABLE brand_sites ADD COLUMN last_crawl_ok_at TEXT;
ALTER TABLE brand_sites ADD COLUMN last_health_check_at TEXT;
