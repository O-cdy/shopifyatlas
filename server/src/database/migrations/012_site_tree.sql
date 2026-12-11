-- P2: 站点树持久化 —— brand_sites 增加自引用父子关系 + 市场分组键
-- parent_site_id: 规范主站为父（parent_site_id IS NULL），语言/区域子站指向父
-- market_group:   '<brand_id>:<region>' 文本键，与前端市场卡聚合同源

ALTER TABLE brand_sites ADD COLUMN parent_site_id INTEGER REFERENCES brand_sites(id);
ALTER TABLE brand_sites ADD COLUMN market_group TEXT;

CREATE INDEX IF NOT EXISTS idx_brand_sites_market_group ON brand_sites(market_group);
CREATE INDEX IF NOT EXISTS idx_brand_sites_parent ON brand_sites(parent_site_id);

-- 回填 market_group（幂等：仅 NULL 行）
UPDATE brand_sites SET market_group = brand_id || ':' || region WHERE market_group IS NULL;

-- 回填 parent_site_id：同 (brand_id, region) 市场内选规范站为父
-- 规范站判定与前端 SiteSelectionPanel 保持同一优先级：is_primary DESC → 英文 locale 优先 → id 最小
UPDATE brand_sites SET parent_site_id = (
  SELECT p.id FROM brand_sites p
  WHERE p.brand_id = brand_sites.brand_id AND p.region = brand_sites.region
  ORDER BY p.is_primary DESC,
           (CASE WHEN p.locale LIKE 'en%' THEN 1 ELSE 0 END) DESC,
           p.id ASC
  LIMIT 1
) WHERE parent_site_id IS NULL;

-- 规范站自身不指向自己（树根 parent 为 NULL）
UPDATE brand_sites SET parent_site_id = NULL WHERE parent_site_id = id;
