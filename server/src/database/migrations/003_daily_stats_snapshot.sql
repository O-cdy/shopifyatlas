-- Migration 003: 每日指标快照表
-- 用于支撑仪表盘同比/环比趋势（N3）
CREATE TABLE IF NOT EXISTS daily_stats_snapshot (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    snapshot_date   TEXT    NOT NULL,           -- YYYY-MM-DD
    total_products  INTEGER NOT NULL DEFAULT 0,
    today_new       INTEGER NOT NULL DEFAULT 0,
    bluetti_products INTEGER NOT NULL DEFAULT 0,
    competitor_products INTEGER NOT NULL DEFAULT 0,
    avg_bluetti_price   REAL,
    avg_competitor_price REAL,
    avg_price_gap        REAL,
    price_coverage       REAL,                  -- N4: 有价产品占比(%)
    active_tasks     INTEGER NOT NULL DEFAULT 0,
    report_count     INTEGER NOT NULL DEFAULT 0,
    created_at       TEXT    NOT NULL DEFAULT (datetime('now','localtime'))
);

-- 同一日期只保留一份（upsert 友好）
CREATE UNIQUE INDEX IF NOT EXISTS idx_snap_date ON daily_stats_snapshot(snapshot_date);

-- 查询性能：按日期倒序
CREATE INDEX IF NOT EXISTS idx_snap_created ON daily_stats_snapshot(created_at DESC);
