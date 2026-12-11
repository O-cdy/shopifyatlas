-- ============================================================
-- 回填 brand_key 缺失的存量品牌（根治 scope mismatch 复发）
-- ------------------------------------------------------------
-- 根因：迁移 023 加 brand_key 后，SiteDiscoverer.upsertBrandForUrl 在建新品牌
--       时漏写该列（列清单仅 name/website/is_competitor/sort_order/ts）。
--       实测 Keychron(#9, 2026-12-11 由 URL 接入隐式建行) brand_key=NULL，
--       被 brandKeys.identity() 过滤 → dispName 回落原样 →
--       展示名「Keychron」与执行键「keychron」大小写不等 → scope mismatch 阻断爬取。
--
-- 本迁移只回填 NULL 行；key 公式与 brandKeys.brandSlug 单源一致
-- （小写 + 空格/斜杠转连字符）。源头写入已在 SiteDiscoverer 补齐，
-- 防御兜底已在 brandKeys.identity() 加 name-slug fallback。
-- ============================================================

UPDATE brands
SET brand_key = lower(trim(replace(replace(name, ' ', '-'), '/', '-')))
WHERE brand_key IS NULL OR trim(brand_key) = '';
