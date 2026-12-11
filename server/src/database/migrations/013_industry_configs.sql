-- G3：行业配置表（通用化字段自动推断的落库载体）
-- 每行一个行业；display_columns/filter_fields/category_map/spec_schema 均为 JSON。
CREATE TABLE IF NOT EXISTS industry_configs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  industry_key TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  display_columns TEXT NOT NULL DEFAULT '[]',   -- JSON: InferredField[]（表头列）
  filter_fields TEXT NOT NULL DEFAULT '[]',     -- JSON: 筛选器定义（enum/number/boolean）
  category_map TEXT NOT NULL DEFAULT '{}',       -- JSON: 品类映射
  spec_schema TEXT NOT NULL DEFAULT '{}',         -- JSON: specs 字段渲染 schema（type/unit/label）
  auto_generated BOOLEAN DEFAULT 1,                -- 1=推断自动播种 0=用户手动覆盖
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_industry_configs_key ON industry_configs(industry_key);

-- 默认种子：便携储能（当前硬编码列的等价手工配置，保证 G4 前端未接时 UI 不变）
INSERT OR IGNORE INTO industry_configs (industry_key, display_name, display_columns, filter_fields, category_map, spec_schema, auto_generated)
VALUES (
  'portable_power',
  '便携储能',
  '[{"key":"capacity_kwh","label":"容量(kWh)","type":"number","unit":"kwh"},{"key":"power_watt","label":"功率(W)","type":"number","unit":"w"},{"key":"spec_type","label":"规格","type":"enum","enumOptions":["美规","欧规","英规","澳规","日规"]}]',
  '[{"key":"capacity_kwh","label":"容量(kWh)","type":"number","unit":"kwh"},{"key":"power_watt","label":"功率(W)","type":"number","unit":"w"},{"key":"spec_type","label":"规格","type":"enum","enumOptions":["美规","欧规","英规","澳规","日规"]}]',
  '{"储能":"储能","太阳能板":"太阳能板","电池包":"电池包","配件":"配件","其他生态产品":"其他生态产品"}',
  '{"capacity_kwh":{"type":"number","unit":"kwh","label":"容量(kWh)"},"power_watt":{"type":"number","unit":"w","label":"功率(W)"},"spec_type":{"type":"enum","label":"规格"}}',
  0
);
