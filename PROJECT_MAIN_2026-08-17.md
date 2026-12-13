# ShopifyAtlas 项目主文档（Project Master Document）

> 创建日期：2026-08-17 · 最后校准：2026-12-10
> 知识库「O的知识库」内 ShopifyAtlas 项目的总索引与背景说明。
> 全部项目级设计文稿已归集于本库，按文末「设计文稿层级索引」分类，便于检索。

### 0. 当前快照（2026-11-30 实测）

| 项 | 实测值 |
|---|---|
| 品牌 / 站点 | 4 品牌 / **88** 站点（配置数据保留） |
| 产品 / 价格历史 / 博客 | **0 / 0 / 0**（11-30 按用户确认口径一次性清空全部历史爬取业务数据与报告快照；一致性备份 `data/db/intelligence_bk_preclean_2026-11-30T11-12-26.db`） |
| 数据表 / 迁移 | **18** 张业务表 / **23** 个迁移（001–023，幂等） |
| 前端页面 | 7（侧栏 tab：仪表盘 / 数据采集 / 商品与内容 / 价格分析 / 报告中心 / 品牌与行业 / 系统设置） |
| 闸门 | `gate` **18/18**（含 `smoke:ui` **38/38**、S3 URL 作用域 E2E **9/9**、S4 热插拔 E2E **8/8**）、`test:client` **145/145**、`test:server` **171/171** |
| Anker 爬取 | ✅ 已恢复：走 `GenericShopifyCrawler` 自动探测，`/products.json` 禁用→回退 HTML fetch + 浏览器 DOM |
| 代理 | ✅ 代理不可达自动降级直连（`proxyConfig.ts`，TTL 5min 复探）；Bluetti 实证 0→460 |
| 变体 + 价格趋势 | ✅ S1.1 已交付：VariantsModal 双 Tab（变体管理 + PriceTrendChart 折线图），API 端点到前端图表全链路通 |

---

## 一、项目背景

- **产品定位**：面向**便携储能电源（移动电源）**行业的竞品情报 Web 应用。对标 **Bluetti（本品）** 与 **Jackery / EcoFlow / Anker Solix（竞品）** 四大品牌，自动爬取官网产品、变体、价格历史、博客内容，并提供价格分析、报告生成、行业配置推断与数据溯源复核。
- **命名演进**：原名为「竞品情报系统」，已于 2026-08-14 文档瘦身后正式定名 **ShopifyAtlas**；代码与 UI 字面已统一。
- **核心铁律（最高权威）**：**只针对 Shopify 建站**。依赖 `/products.json`、`/products/{handle}.js`、`/cart.js`；非 Shopify 在 `probeCapabilities` / `SiteDiscoverer.discoverForUrl` 阶段 **fail-fast 零持久化**。Anker Solix 同为 Shopify 建站，仅禁用 `products.json` 与 `cart.js`，自动回退 ShopifyJS(DOM) 路径（已删除 Bluetti/Jackery/EcoFlow/Anker 四个写死子类，统一走 `GenericShopifyCrawler`）。
- **数据真实性**：每条产品须含 `url`（真实可访问）、`source_data_path`（原始爬取 JSON）、`crawl_result_id`（关联任务）、`last_crawled_at`；价格历史入 `price_history` / `variant_price_history`；**禁止 mock / 假数据 / 写死示例值**混入展示层。
- **行业维度**：Bluetti / Anker / Jackery / EcoFlow 同属「便携储能」行业，共用 `portable_power` 配置；`inferForSite()` 按 Top-N 字段重叠率（≥0.5）归并已有行业，不按品牌名派生新 key。

---

## 二、技术栈与架构概览

- **Monorepo（npm workspaces）**：`root`（编排：package.json scripts / gate.mjs / 文档）+ `shared/`（跨端共享常量与类型）+ `server/`（Express + TS + ESM NodeNext）+ `client/`（Vite5 / React18 / Vitest）+ `scripts/`（交付闸门 + 14 个 verify 子步 + 数据维护工具）。
- **数据库**：SQLite + `better-sqlite3`（同步 API，开启 WAL + `PRAGMA foreign_keys=ON`），14 领域表 + `_migrations` 系统表，外键约束真实生效。
- **爬虫**：Puppeteer（浏览器渲染回退）+ 原生 HTTP（`/products.json` 批量）；**配置驱动工厂** `CrawlManager.getCrawler` 全部品牌统一走 `GenericShopifyCrawler`；`siteProbe` 平台自动识别 + 接口能力探测（product/blog 策略自动判定，不写死品牌与路径）；sitemap 自动发现博客路径。
- **实时**：WebSocket（`/ws`）进度推送 + REST 状态对账双信号（终态 `done`/`error`/`cancelled` 仅限 CrawlManager 写入）。
- **前端**：自研 hash 路由 7 页（dashboard / crawl / products / analysis / reports / brands / system）；纯 SVG 图表，无第三方图表库；`RegionContext` 单一业务 Context。
- **出口代理（多配置）**：系统设置页维护多套出口代理配置（服务商预设 ScraperAPI / 自定义 URL），CRUD + 激活切换；密钥仅存 `****`+末 4 位脱敏，实时镜像 `CRAWL_PROXY_URL` 热生效。

---

## 三、核心铁律与交付门禁

- **两份宪法（最高约束层）**：
  - `PROJECT_CONSTITUTION.md`：架构 / 数据真实性 / 爬取礼仪 / 模块边界 9 节技术侧硬约束。
  - `DESIGN_CONSTITUTION.md`：卡片内边距 / 间距栅格 / 色彩语义 / 反馈可见 / 数据溯源 UX / 功能可用 / 提交准入 7 条 UX/UI 硬约束。
- **交付闸门（全绿方可交付，禁止单门冒进）**：
  1. `build:server` — 服务端编译 0 错误
  2. `build:client` — 含 `tsc -b` 客户端编译 0 错误
  3. `test:client` — Vitest，当前实证 **145/145**
  4. `test:server` — Vitest，当前实证 **171/171**
  5. `smoke:ui` — Puppeteer E2E，**38 项 check**（EXPECTED_CHECKS 单一真相源）
  6. `gate` — **18/18** 功能 verify 步 + 条件 smoke
- **正交原则**：改动须正交（前期文件一行不改、新增能力 env 门控、无代理即 no-op）；交付须**实跑 + 源码 grep 实证**，禁止空喊「已修复」。
- **数字单点原则**：用例数/smoke 项/gate 步数只认三处——脚本真值、`scripts/audit-docs.cjs` 期望值、`BACKLOG.md` 护栏行；改任一数字须三处同改。

---

## 四、当前进展与关键里程碑（截至 2026-10-21）

### 4.1 近期关键里程碑

| 日期 | 里程碑 | 摘要 |
|------|--------|------|
| 12-10 | 容量千分位根治 | `parseWhToKwh` 单源覆盖点/逗号/空格/NBSP 千分位 + 真小数 + 型号数字边界；备份库 104 条小容量中 101 条修复；新增 13 例回归 |
| 11-30 | 阶段性收束清洗 | 哨兵价/可售口径统一（前后端共用阈值）、`sub_category` 默认改「未细分」、Tier3 本品品牌闸门、历史爬取数据与报告快照一次性清空、文档归并到单源、认知成本复核 |
| 10-21 | S1.1 价格趋势 Tab 交付 | VariantsModal 双 Tab（变体管理 + PriceTrendChart Chart.js 折线图），API→前端全链路通 |
| 10-21 | #637 全量验收 | 五闸门全绿（gate 15/15 + smoke 31/31 + client 91/91 + server 53/53 + audit-docs 4/4） |
| 10-20 | K-8 根治（代理降级 + vitest EPERM） | 代理不可达自动降级直连（TTL 5min 复探），vitest 单线程池消 EPERM；Bluetti 0→460 |
| 09-22 | 文档全量校准 | PROJECT_CONSTITUTION v3.0，数字同步 audit-docs/BACKLOG，配置漂移修复 |
| 08-31 | Anker 爬取恢复 | #628/#629/#630：并发限流 + 超时护栏 + 自适应看门狗 |
| 08-28 | Anker 数据治理 | dedup_key 命名空间落地 + 迁移 020/021/022 + 941 脏行标记 |

### 4.2 当前数据状态

- **业务数据**：11-30 已按用户确认口径清空（含产品/变体/价格历史/博客/任务/报告/快照），等待新一轮爬取；配置（品牌/站点/行业）保留。
- **代理状态**：ScraperAPI 在本环境不可达（status 000），系统已具备自动降级直连能力（K-8 已修）。
- **Anker 特殊性**：Next.js + Shopify 混合建站，`/products.json` 禁用，走 HTML fetch + DOM 回退路径；已实证可爬取。
- **变体与价格趋势**：PriceTrendChart 组件已交付（S1.1）；清空后需重新爬取才会产生曲线数据。

### 4.3 迭代计划

见 **ITERATION_PLAN.md**（2026-10-21 产出，含 S1-S4 四阶段路线图：价格趋势→定价策略→SEO关键词→分析引擎提升）。

### 4.4 已知问题 / 挂账

详见 **BACKLOG.md**（9 项 Defer + 9 项 Known Issues + 2 项自动护栏），关键挂账：
- K-6：Jackery / EcoFlow / Anker 数据需运营触发重爬
- K-9：Bluetti 站点侧死链（302 循环，已快速失败止损，非本项目 bug）
- #464：site 108 定向爬待确认

---

## 五、设计文稿层级索引（共 16 份项目级文档）

> 分类即层级归纳。含本主文档 16 份，覆盖宪法/需求/架构/测试/日志/总览/质量全层级。
> 分阶段审计文稿已归档至 `docs/archive/`，当前质量口径只看 `DATA_QUALITY_CANON.md`。

### 5.1 宪法与治理（最高约束层）
- **PROJECT_CONSTITUTION.md** — 项目宪法：架构 / 数据真实性 / 断点续跑 / 用户可感知 / 交付前冒烟 / 防无序新增文件 / 模块边界 9 节硬约束。
- **DESIGN_CONSTITUTION.md** — 设计宪法：卡片内边距 / 间距栅格 / 色彩语义（涨红跌绿）/ 反馈可见 / 数据溯源 UX / 功能可用 / 提交准入 7 条 UX/UI 硬约束。

### 5.2 产品需求与设计约束
- **PRD.md** — 唯一活 PRD：定位 / 铁律（Shopify-only）/ 交付闸门纪律 / 设计约束层（两份宪法摘要）/ 演进脉络 / 功能点逐点交互与接口对照。
- **UX_DESIGN.md** — 前端与 UX/UI 设计：7 页路由清单 / 组件树（按领域）/ 逐点 UX flow / 状态管理（RegionContext + Toast 总线）。

### 5.3 架构设计（标准文档集）
- **ARCHITECTURE.md** — 系统架构：技术栈 / 模块边界（shared-server-client）/ 数据流 / 爬虫通用化架构。
- **API_DESIGN.md** — 后端接口：9 业务路由 + catalog catch-all 端点清单（dashboard/products/crawl/analysis/reports/blogs/catalog/industry-configs/settings）。
- **DATABASE_DESIGN.md** — 数据库：**18 张表** + 外键关系图 + 实体域划分 + 迁移 **001–022** 说明 + `dedup_key` 命名空间不变式。

### 5.4 测试与交付质量
- **TEST_STRATEGY.md** — 测试与联调：Vitest 配置（client **91** / server **87**）/ 质量闸门 `gate.mjs`（14 功能步 + 条件 E2E = **15**）/ `smoke:ui` **38** 项 / CI（ci.yml 5 闸门，smoke 不进 CI）。

### 5.5 开发日志与待办
- **DEVELOPMENT_LOG.md** — 开发日志：每次迭代改动 / 验证结果 / 踩坑经验（v2.0 起可追溯）。
- **BACKLOG.md** — Backlog 与 Defer 台账：显式 defer（低 ROI）/ known issues（非阻塞）/ 自动护栏（audit-docs.cjs、gate.mjs 三态）。

### 5.6 项目总览与迭代规划
- **README.md** — 项目 README：特性对照需求 / 系统架构 / 爬虫通用化 / 目标品牌（Bluetti 本品 + 三竞品）。
- **ITERATION_PLAN.md** — 产品迭代计划（2026-10-21）：S1-S4 四阶段路线图（价格趋势→定价策略→SEO关键词→分析引擎提升），衔接 PRD P4 路线图与 BACKLOG 台账。

### 5.7 质量与接手成本（单源）
- **DATA_QUALITY_CANON.md** — 数据质量唯一真相源：现行口径 / 老坑沉淀 / 待推进项；取代 8 份分阶段审计稿。
- **NO_KEY_ARCHITECTURE_AUDIT.md** — 第一阶段零密钥架构复核：四条公开数据路径 + Tier3 本品品牌闸门。
- **ONBOARDING_COGNITIVE_AUDIT.md** — 强工程师接手认知成本审查：命名热点 / 根因修复 / 简化方案。
- `docs/archive/` — 决策过程档案（过时审计与作废方案），只读追溯，不作口径引用。

---

## 六、版本记录

| 日期 | 版本 | 变更 |
|------|------|------|
| 2026-12-10 | v3.4 | 产品 region 根治：按产品 URL 市场信号归属（`inferRegionFromUrlStrict`），不再继承爬取种子站 region（备份库 89 条 EUR/CAD/GBP 曾被标 US）；server 测试 80→86 |
| 2026-12-10 | v3.3 | 跨品牌均价同币种可比口径根治（读/写/分析三路径统一 `comparablePriceSql`，消除 EUR/GBP/CAD/AUD 混算与快照哨兵价泄漏）、server 测试 76→80 |
| 2026-12-10 | v3.2 | 容量千分位解析根治（单源 `parseWhToKwh`）、server 测试 63→76、质量口径文档同步 |
| 2026-11-30 | v3.1 | 阶段性收束：历史业务数据清空、口径单源（哨兵价/可售/未细分）、文档归并为 16 份 + 审计归档、闸门 91/63/31/15 全绿 |
| 2026-10-21 | v3.0 | 同步全量实测数据：产品 2,820、价格历史 40,391、闸门 91/53/31/15、里程碑表替代历史叙述、新增 ITERATION_PLAN 索引 |
| 2026-09-22 | v2.0 | 全量校准：数字同步 audit-docs/BACKLOG，配置漂移修复 |
| 2026-08-17 | v1.0 | 初版：项目背景 + 层级索引 + ankersolix 实跑结论 |
