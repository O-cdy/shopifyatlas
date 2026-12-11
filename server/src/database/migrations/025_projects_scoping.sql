-- ============================================================
-- 迁移 025：项目骨架（P1）
-- ------------------------------------------------------------
-- 引入「项目」作为数据与体验的第一组织层。
-- 产品不再全局平铺，而是归属到用户自主创建的「对标课题」下。
-- 每个项目绑定一个行业模板 + 若干主品牌/对比品牌。
--
-- 概念术语：
--   - 主品牌（role='primary'）= 本品，每项目最多 1 个
--   - 对比品牌（role='competitor'）= 竞品
--   - brands.is_competitor 列为历史遗留，保留但不再作为主判据
--     （后续阶段由 project_brands.role 驱动所有消费者）
-- ============================================================

-- 项目表
CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  industry_key TEXT NOT NULL REFERENCES industry_configs(industry_key),
  description TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime')),
  updated_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE INDEX IF NOT EXISTS idx_projects_slug ON projects(slug);
CREATE INDEX IF NOT EXISTS idx_projects_industry ON projects(industry_key);

-- 项目-品牌绑定（多对多：品牌可跨项目复用）
-- 同一项目内 brand_id 唯一（复合主键），同一项目内 primary 品牌至多 1 个（Repository 层守卫）
CREATE TABLE IF NOT EXISTS project_brands (
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  brand_id INTEGER NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'competitor',   -- 'primary' | 'competitor'
  sort_order INTEGER DEFAULT 0,
  PRIMARY KEY (project_id, brand_id)
);

CREATE INDEX IF NOT EXISTS idx_project_brands_brand ON project_brands(brand_id);

-- 已有关联表挂 project_id（可空=默认项目，向后兼容）
ALTER TABLE crawl_tasks ADD COLUMN project_id INTEGER REFERENCES projects(id);
ALTER TABLE analysis_results ADD COLUMN project_id INTEGER REFERENCES projects(id);
ALTER TABLE reports ADD COLUMN project_id INTEGER REFERENCES projects(id);
ALTER TABLE daily_stats_snapshot ADD COLUMN project_id INTEGER REFERENCES projects(id);

-- 种子：默认项目「便携储能对标」
INSERT OR IGNORE INTO projects (name, slug, industry_key, description)
VALUES (
  '便携储能对标',
  'portable-power-benchmark',
  'portable_power',
  'Bluetti（主品牌）vs Jackery / EcoFlow / Anker Solix（对比品牌）便携储能竞品对标'
);

-- 绑定现有 4 个品牌到默认项目
INSERT OR IGNORE INTO project_brands (project_id, brand_id, role, sort_order)
SELECT p.id, b.id,
  CASE WHEN b.is_competitor = 0 THEN 'primary' ELSE 'competitor' END,
  b.sort_order
FROM projects p, brands b
WHERE p.slug = 'portable-power-benchmark'
  AND b.name IN ('Bluetti', 'Jackery', 'EcoFlow', 'Anker Solix');

-- Keychron(#9) 不自动绑 —— 留在「未归属品牌」池（project_brands 无该行），
-- 前端项目页提示新建「机械键盘」项目后可一键绑定。

-- 存量数据回填默认项目（确保现有查询/分析/仪表盘无感知）
UPDATE crawl_tasks SET project_id = (SELECT id FROM projects WHERE slug = 'portable-power-benchmark') WHERE project_id IS NULL;
UPDATE analysis_results SET project_id = (SELECT id FROM projects WHERE slug = 'portable-power-benchmark') WHERE project_id IS NULL;
UPDATE reports SET project_id = (SELECT id FROM projects WHERE slug = 'portable-power-benchmark') WHERE project_id IS NULL;
UPDATE daily_stats_snapshot SET project_id = (SELECT id FROM projects WHERE slug = 'portable-power-benchmark') WHERE project_id IS NULL;
