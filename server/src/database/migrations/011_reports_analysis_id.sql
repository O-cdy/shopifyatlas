-- N1：报告追溯来源分析（根治 RS-E / P4 R3）
-- 原 reports 表不记录来源 analysis_results.id，生成报告恒取「最新」分析；
-- 删除某分析后，报告内容与分析源错位。新增 analysis_id 外键使报告可追溯到具体版本。
-- execMigrationIdempotent 已对 ALTER ADD COLUMN 做存在性检查，列已存在则跳过（幂等）。

ALTER TABLE reports ADD COLUMN analysis_id INTEGER REFERENCES analysis_results(id);
CREATE INDEX IF NOT EXISTS idx_reports_analysis_id ON reports(analysis_id);
