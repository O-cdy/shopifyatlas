-- =============================================
-- 竞品情报系统 - 数据库初始化脚本
-- SQLite 数据库 Schema
-- =============================================

-- 品牌表
CREATE TABLE IF NOT EXISTS brands (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    website TEXT NOT NULL,
    logo_url TEXT,
    is_competitor BOOLEAN DEFAULT 0,  -- 0=本品Bluetti, 1=竞品
    sort_order INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
);

-- 产品表
CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    brand_id INTEGER NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    url TEXT UNIQUE,
    category TEXT NOT NULL,              -- 储能/太阳能板/电池包/配件/其他生态产品
    sub_category TEXT NOT NULL,          -- 储能: 1度电(≤1kWh)/1-2度电/3度电+ | 太阳能板: <100W/100-200W/200-400W/400W+
    capacity_kwh REAL,                   -- 容量(kWh)，仅储能产品有意义
    type TEXT NOT NULL,                  -- 组合品/单品
    price REAL,
    original_price REAL,
    currency TEXT DEFAULT 'USD',
    region TEXT DEFAULT 'US',            -- 爬取来源区域 (US/EU/DE/JP...)
    power_watt REAL,                     -- F5: 额定输出功率(W)，由名称/规格推导回填
    spec_type TEXT,                     -- F5: 规格类型（美规/欧规/英规…），由区域推断
    specs TEXT,                          -- JSON: 详细规格参数
    description TEXT,
    image_urls TEXT,                     -- JSON: 图片URL数组
    seo_keywords TEXT,                   -- JSON: SEO关键词数组
    blogs TEXT,                          -- JSON: 相关博客文章
    source_data_path TEXT,               -- 爬取原始数据路径
    is_bundle BOOLEAN DEFAULT 0,
    is_active BOOLEAN DEFAULT 1,
    last_crawled_at TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
);

-- 产品索引 - 加速查询
CREATE INDEX IF NOT EXISTS idx_products_brand ON products(brand_id);
CREATE INDEX IF NOT EXISTS idx_products_category ON products(category);
CREATE INDEX IF NOT EXISTS idx_products_sub_category ON products(sub_category);
CREATE INDEX IF NOT EXISTS idx_products_type ON products(type);
CREATE INDEX IF NOT EXISTS idx_products_price ON products(price);
CREATE INDEX IF NOT EXISTS idx_products_capacity ON products(capacity_kwh);
CREATE INDEX IF NOT EXISTS idx_products_active ON products(is_active);
CREATE INDEX IF NOT EXISTS idx_products_url ON products(url);

-- 价格历史表
CREATE TABLE IF NOT EXISTS price_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    price REAL NOT NULL,
    currency TEXT DEFAULT 'USD',
    source_url TEXT,
    crawled_at TEXT DEFAULT (datetime('now')),
    created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_price_history_product ON price_history(product_id);
CREATE INDEX IF NOT EXISTS idx_price_history_date ON price_history(crawled_at);

-- 爬取任务表
CREATE TABLE IF NOT EXISTS crawl_tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id TEXT UNIQUE NOT NULL,          -- UUID
    status TEXT DEFAULT 'pending',         -- pending/running/completed/failed/cancelled
    brands TEXT NOT NULL,                  -- JSON: 目标品牌列表
    config TEXT,                           -- JSON: 爬取配置
    total_products INTEGER DEFAULT 0,
    completed_count INTEGER DEFAULT 0,
    error_message TEXT,
    started_at TEXT,
    completed_at TEXT,
    created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_crawl_tasks_status ON crawl_tasks(status);
CREATE INDEX IF NOT EXISTS idx_crawl_tasks_task_id ON crawl_tasks(task_id);

-- 报告表
CREATE TABLE IF NOT EXISTS reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id INTEGER REFERENCES crawl_tasks(id),
    title TEXT NOT NULL,
    format TEXT NOT NULL,                 -- html/pdf/md
    file_path TEXT NOT NULL,
    file_size INTEGER,
    summary TEXT,                         -- JSON: 报告摘要数据
    status TEXT DEFAULT 'pending',        -- pending/generating/completed/failed
    created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_reports_task_id ON reports(task_id);
CREATE INDEX IF NOT EXISTS idx_reports_format ON reports(format);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status);

-- 分析结果表
CREATE TABLE IF NOT EXISTS analysis_results (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    crawl_task_id INTEGER REFERENCES crawl_tasks(id),
    matrix TEXT NOT NULL,                 -- JSON: 价格矩阵数据
    insights TEXT,                        -- JSON: 洞察数组
    recommendations TEXT,
    analyzed_at TEXT DEFAULT (datetime('now')),
    created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_analysis_results_task ON analysis_results(crawl_task_id);

-- 初始化品牌数据
-- ⚠️ Bluetti 必须用 bluettipower.com（C端消费者站），非 bluetti.com（B站）
-- ⚠️ EcoFlow 用 us.ecoflow.com（US区域站），非 ecoflow.com（全球站）
INSERT OR IGNORE INTO brands (name, website, is_competitor, sort_order) VALUES
    ('Bluetti', 'https://www.bluettipower.com', 0, 1),
    ('Jackery', 'https://www.jackery.com', 1, 2),
    ('EcoFlow', 'https://us.ecoflow.com', 1, 3),
    ('Anker Solix', 'https://www.ankersolix.com', 1, 4);
