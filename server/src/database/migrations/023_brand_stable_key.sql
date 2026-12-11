-- ============================================================
-- 品牌稳定标识符（brand_key）—— 根治品牌身份多处静态映射
-- ------------------------------------------------------------
-- 根因：brands 表只有 name（展示名，可改名），缺少稳定 key 字段。
-- 于是代码里出现 3 套静态映射模拟这个缺失的一等字段：
--   crawler/crawlService.ts CANON
--   crawler/CrawlManager.ts KNOWN_BRAND_KEYS
--   crawler/CrawlManager.ts getBrandDisplayName 内联表
-- 后果：改名/新品牌时执行键漂移（实测 'Anker SOLIX 2026'→'anker solix 2026'）。
--
-- 本迁移让 key 成为数据一等公民：name 可变、brand_key 稳定。
-- 所有归一化改为查表，静态映射降级为 fallback 种子。
-- ============================================================

ALTER TABLE brands ADD COLUMN brand_key TEXT;

-- 回填现有品牌：沿用前端 BRAND_SEED / 旧 CANON 的既有 key，保持零行为变化。
UPDATE brands SET brand_key = 'bluetti'  WHERE lower(name) = 'bluetti'  AND brand_key IS NULL;
UPDATE brands SET brand_key = 'jackery'  WHERE lower(name) = 'jackery'  AND brand_key IS NULL;
UPDATE brands SET brand_key = 'ecoflow'  WHERE lower(name) = 'ecoflow'  AND brand_key IS NULL;
UPDATE brands SET brand_key = 'anker'    WHERE lower(name) = 'anker solix' AND brand_key IS NULL;

-- 其余品牌（URL 发现等新增）按 name 小写 slug 回填；空格/特殊字符转连字符。
-- 仅处理尚未 backfill 的行，不覆盖上面 4 个既有 key。
UPDATE brands
SET brand_key = lower(trim(replace(replace(name, ' ', '-'), '/', '-')))
WHERE brand_key IS NULL;

-- 稳定 key 唯一（防重复）；允许 NULL 兼容迁移中途的旧行。
CREATE UNIQUE INDEX IF NOT EXISTS uq_brands_key ON brands(brand_key) WHERE brand_key IS NOT NULL;
