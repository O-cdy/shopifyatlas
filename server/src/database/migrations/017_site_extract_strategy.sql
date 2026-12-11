-- =============================================
-- 017_site_extract_strategy.sql
-- 通用 HTML 抽取策略缓存（按 site 维度，非品牌维度）
--
-- 背景：#550-#562 已落地 Anker 纯 fetch 解析能力（含 __NEXT_DATA__ 兜底），
--       本方案将其泛化为「渲染框架自动识别 + 按 site 缓存 + 重探自愈」。
--       策略按 site 维度缓存（真表 brand_sites），任何禁用 /products.json
--       的站点都受益，而非 Anker 写死。
--
-- 设计要点：
--   - site_id 为 PK 且 1:1 关联 brand_sites(id)；站点删除时策略级联清除。
--   - framework 取值：next / nuxt / jsonld / html / unknown。
--   - strategy_json 存选择器/字段路径/正则/变体定位数组（按 site 定制）。
--   - miss_rate 记录最近一次抽取字段缺失率，供漂移告警与重探判定。
--   - 不影响既有 products / variants 写入链路（纯增量只读缓存表）。
--
-- 重复执行安全：CREATE TABLE IF NOT EXISTS + CREATE INDEX IF NOT EXISTS。
-- =============================================

CREATE TABLE IF NOT EXISTS site_extract_strategy (
    site_id       INTEGER PRIMARY KEY REFERENCES brand_sites(id) ON DELETE CASCADE,
    framework     TEXT    NOT NULL DEFAULT 'unknown',   -- next / nuxt / jsonld / html / unknown
    strategy_json TEXT,                                  -- 选择器/字段路径/正则/变体定位数组
    last_probed_at INTEGER,                             -- 最近探测时间戳（ms）
    ok            INTEGER NOT NULL DEFAULT 1,           -- 1=可用, 0=需重探
    miss_rate     REAL   NOT NULL DEFAULT 0.0,          -- 最近一次抽取字段缺失率[0,1]
    notes         TEXT                                   -- 探测备注（漂移/CF/版本）
);

CREATE INDEX IF NOT EXISTS idx_site_extract_strategy_framework
    ON site_extract_strategy(framework);
CREATE INDEX IF NOT EXISTS idx_site_extract_strategy_ok
    ON site_extract_strategy(ok);
