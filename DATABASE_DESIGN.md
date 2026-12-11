# ShopifyAtlas 数据库设计（标准文档）

> 本文档对应综合 PRD 的「二、数据库设计（完整）」。引擎 SQLite，`foreign_keys=ON` → 外键约束真实生效；未声明 `ON DELETE` 默认 `NO ACTION`（破坏引用完整性时阻断删除）。权威约束见 `PRD.md` 0.4 与 `PROJECT_CONSTITUTION.md`。
> **2026-09-22 校准**：表清单已对齐 `sqlite_master` 实测（**17 领域表 + 1 系统表 = 18**），迁移演进至 **022**，新增 `products.dedup_key` 与 3 张此前未登记的表。

---

## 2.1 表清单（17 领域表 + 1 系统表 `_migrations`）
| # | 表 | 关键字段 | 外键 | 领域 |
|---|---|---|---|---|
| 1 | `brands` | id, name(UNIQUE), website, logo_url, **is_competitor**(0=本品/1=竞品), default_region | — | 品牌主数据 |
| 2 | `brand_sites` | id, brand_id, region, site_url(UNIQUE), locale, is_primary, **parent_site_id**(自引用), **market_group** | brand_id→brands CASCADE; parent_site_id→self(NO ACTION) | 多区域站点树 |
| 3 | `site_discovery_alerts` | id, brand_id, site_url, region_guess, status | brand_id→brands(**NO ACTION**) | 站点发现预警 |
| 4 | `products` | id, brand_id, name, url(UNIQUE), category, sub_category, capacity_kwh, type, price, original_price, currency, region, power_watt, spec_type, specs(JSON), description, image_urls(JSON), seo_keywords(JSON), **blogs(JSON, 恒 '[]' 死列)**, source_data_path, is_bundle, is_active, last_crawled_at, **crawl_result_id**(→crawl_tasks **NO ACTION**), quality_flags(JSON), source_product_id, source_variant_id, source_handle, source_sku, **dedup_key**(★跨站去重权威键，命名空间 `P:`/`H:`/`U:`) | brand_id→brands CASCADE; crawl_result_id→crawl_tasks(**NO ACTION**) | 产品主表 |
| 5 | `product_variants` | id, product_id, source_variant_id, source_product_id(冗余), title, sku, price, compare_at_price, currency, available, option1/2/3, position, source_data(JSON), is_active | product_id→products CASCADE | 变体（一等公民） |
| 6 | `variant_price_history` | id, variant_id, product_id(冗余), price, compare_at_price, currency, available, source_url, crawled_at | variant_id→product_variants CASCADE; product_id→products CASCADE | 变体级价史 |
| 7 | `price_history` | id, product_id, price, currency, source_url, crawled_at | product_id→products CASCADE | 产品级价史（旧表，见 2.4-7） |
| 8 | `blogs` | id, site_id(可空), brand_id, region, language, title, url(UNIQUE COALESCE(site_id,-1)), excerpt, published_at, image_url | site_id→brand_sites CASCADE; brand_id→brands(**NO ACTION**) | 博客（语言级实体） |
| 9 | `product_blogs` | id, product_id, blog_id, reason | product_id→products CASCADE; blog_id→blogs CASCADE | 产品↔博客 多对多 |
| 10 | `crawl_tasks` | id, task_id(UUID UNIQUE), status, brands(JSON), config(JSON), total_products, completed_count, error_message, started_at, completed_at | —（无外键） | 爬取任务 |
| 11 | `analysis_results` | id, crawl_task_id(可空), matrix(JSON), insights(JSON), recommendations, analyzed_at | crawl_task_id→crawl_tasks(**NO ACTION**) | 分析结果 |
| 12 | `reports` | id, task_id(可空), title, format, file_path, file_size, summary(JSON), status, **analysis_id**(可空) | task_id→crawl_tasks(**NO ACTION**); analysis_id→analysis_results(**NO ACTION**) | 报告 |
| 13 | `daily_stats_snapshot` | id, snapshot_date(UNIQUE), total_products, today_new, bluetti_products, competitor_products, avg_*, price_coverage, active_tasks, report_count | —（无外键，独立快照） | 每日指标快照 |
| 14 | `industry_configs` | id, industry_key(UNIQUE), display_name, display_columns(JSON), filter_fields(JSON), category_map(JSON), spec_schema(JSON), auto_generated | — | 行业配置 |
| 15 | `site_extract_strategy` | id, site_id, strategy, payload(JSON), updated_at（017 引入） | site 相关 | 站点抽取策略（HTML 回退等） |
| 16 | `server_lock` | 单例锁（防多实例并发启动） | — | 进程互斥 |
| 17 | `product_variants_bk_brand4_20260818` | `product_variants` 的一次性备份（2026-08-18 迁移 016 前置留存） | — | 备份（**非业务表**） |
| 18 | `_migrations` | name(PK), applied_at | —（系统表） | 迁移幂等追踪 |

> **`products.dedup_key` 命名空间不变式**（★ 2026-08 定稿，#645）：`P:<Shopify 数字 ID>` > `H:<source_handle>` > `U:<url>`。
> 真相源 `shared/src/identity.ts`（`computeDedupKey`）；`P:` 通道只承载 6 位以上纯数字**真 ID**——
> 若 `source_product_id` 与 URL handle 同值则判为 SKU/MPN 并否决（`isShopifyNumericId` 反向判据）。
> 配套迁移：**020**（命名空间归一）/ **021**（纯数字 SKU 归正）/ **022**（清理 `price_history` 0·NULL 价）。
> 详见 `PROJECT_CONSTITUTION.md` §3 dedup_key 命名空间不变式。

## 2.2 外键关系图（文字版）
```
brands(1) ──< brand_sites(N)            [CASCADE]
brands(1) ──< products(N)               [CASCADE]
brands(1) ──< site_discovery_alerts(N)  [NO ACTION]  ⚠️
brands(1) ──< blogs(N)                  [NO ACTION]  ⚠️
brand_sites(1) ──< blogs(N)             [CASCADE, site_id 可空]
brand_sites(self) ──< brand_sites       [NO ACTION, parent_site_id]  ⚠️
products(1) ──< price_history(N)        [CASCADE]
products(1) ──< product_variants(N)     [CASCADE]
products(1) ──< product_blogs(N)        [CASCADE]
products(1) ──< (crawl_result_id) crawl_tasks [NO ACTION]  ⚠️
product_variants(1) ──< variant_price_history(N) [CASCADE]
products(1) ──< variant_price_history(N)       [CASCADE, 冗余]
blogs(1) ──< product_blogs(N)           [CASCADE]
crawl_tasks(1) ──< reports(N)           [NO ACTION, task_id 可空]  ⚠️
crawl_tasks(1) ──< analysis_results(N)  [NO ACTION, 可空]  ⚠️
crawl_tasks(1) ──< products.crawl_result_id [NO ACTION, 可空]  ⚠️
analysis_results(1) ──< reports.analysis_id [NO ACTION, 可空]  ⚠️
```

## 2.3 领域实体划分
| 实体域 | 表 |
|---|---|
| 品牌/站点主数据 | brands, brand_sites, site_discovery_alerts, industry_configs |
| 产品域 | products, product_variants, variant_price_history, price_history |
| 博客域 | blogs, product_blogs |
| 任务/分析/报告（运营流） | crawl_tasks, analysis_results, reports |
| 指标快照 | daily_stats_snapshot |
| 系统 | _migrations |

## 2.4 设计要点与异常（审查要点）
1. **`products.blogs` 死列**：恒为 `'[]'`，博客关系已收口到 `blogs`+`product_blogs`。
2. **5 个「表」实为列/字段**：`sites`→`brand_sites`；`quality_flags`→`products.quality_flags` 列；`product_specs`→`products.specs`(JSON)+`power_watt`/`spec_type`；`source_ids`→`products.source_*` 四列；`site_tree`→`brand_sites.parent_site_id`+`market_group`。
3. **外键 ON DELETE 不一致（⚠️ 阻断风险）**：`brand_sites.brand_id` 是 CASCADE，但同语境 `site_discovery_alerts.brand_id`、`blogs.brand_id` 缺 ON DELETE → 删品牌时若有博客/告警引用会被阻断。
4. **`brand_sites.parent_site_id` 自引用缺 ON DELETE** → 删规范父站会被阻断，需手动解绑子树。
5. **`products.region` 长期被漏写**（005 迁移注释明示）→ 历史/跨区数据 region 不可靠（大量缺省 'US'）。
6. **反范式冗余字段**：`source_variant_id`(products+product_variants 双写)、`product_variants.source_product_id`、`variant_price_history.product_id` → 双写一致性风险。
7. **双价格历史表并存**：`price_history`(产品级) 与 `variant_price_history`(变体级) 并存，旧表写入维护状态存疑 → 重复/分歧价史风险。
8. **`products.url` 全局 UNIQUE 与 `source_product_id` 去重键张力** → 同 url 不同区域/变体可能冲突。
9. **`reports.task_id` / `analysis_id` 均可空** → 溯源强度取决于是否填 `analysis_id`（011 迁移引入以根治报告与分析源错位）。
10. **`products.quality_flags` 无索引** → 数据质量视图按标记筛选可能全表扫描。
11. **时间戳全 TEXT 且时区不统一**：`daily_stats_snapshot` 用 `localtime`，其余 UTC → 跨字段比较依赖字符串格式一致。
12. **schema 演进曾不稳定**：多处迁移显式「已存在则跳过」保证幂等（004/006/011）。

---

> **风险与路线图**：外键不一致 ⚠️ 已登记为高风险，需在 P0 阶段统一 CASCADE 或删前清理子表（P0-1 已部分收口 brand_sites 级联）。缺失 CRUD 矩阵见 `DEVELOPMENT_LOG.md`。

### 2.5 迁移演进（001 → 022，共 22 个，2026-09-22 实测）

| 迁移 | 主题 | 说明 |
|---|---|---|
| 001–013 | 基础建表 / 品牌 / 站点树 / 变体 / 博客 / 报告 / 索引 | 见 `server/src/database/migrations/` |
| 014 | 产品筛选索引 | `region` / `(region, sub_category)` 复合索引（阶段E #458，提速区域筛选） |
| 015 | `watchdog_heartbeat` | 爬取看门狗心跳（防假死） |
| 016 | `purge_inactive_variants` | 清理失活变体（前置备份表 `product_variants_bk_brand4_20260818`） |
| 017 | `site_extract_strategy` | 站点抽取策略（HTML 回退通道） |
| 018 | `product_dedup_key` | 引入 `products.dedup_key` 列与索引 |
| 019 | `site_health` | 站点健康列（可达性 / 上次成功时间，P1 健康列在 `brand_sites`） |
| 020 | `dedup_namespace_normalize` | 命名空间归一（带碰撞保护），幂等 |
| 021 | `dedup_numeric_sku_normalize` | 纯数字 SKU 归正（**必须带 `source_product_id IS NULL` 前提**，否则误改正常 `P:` 行） |
| 022 | `clean_invalid_price_history` | 清理 `price_history` 中 0 / NULL 价格 |

> **迁移注册机制**：由 `server/src/database/db.ts:79` 的 `readdirSync` **动态注册** →
> **按文件名 grep 源码必然 0 命中**，切勿据此误判「迁移未接入」。
