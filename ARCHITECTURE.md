# ShopifyAtlas 系统架构设计（标准文档）

> 本文档对应综合 PRD 的「一、系统架构总览」。权威约束见 `PRD.md` 0.4（设计约束层）与 `PROJECT_CONSTITUTION.md`。完整 PRD 本体见 `PRD.md`；数据库 / 后端接口 / 前端 / 测试 / 审查 分别见对应标准文件。

---

## 1.1 技术栈
- **Monorepo**（npm workspaces）：`root` + `shared/`（跨端共享常量/类型）+ `server/`（Express + TS + ESM NodeNext）+ `client/`（Vite5 / React18 / Vitest2.1）。
- **数据库**：SQLite + `better-sqlite3`（同步 API，开启 WAL + `PRAGMA foreign_keys=ON`）。
- **爬虫**：Puppeteer（浏览器渲染回退）+ 原生 HTTP（`/products.json` 批量）。
- **实时**：WebSocket（`/ws`）进度推送，配 REST 状态对账双信号。

## 1.2 模块边界
```
shared/src/domain-constants.ts   跨端常量：REGION_META/REGION_CODES/REGION_ZH、SPEC_TYPE_BY_REGION、KNOWN_MODEL_SPECS/KNOWN_MODEL_WATT（注：品牌配置不在 shared，前端单源 client/src/utils/brandColors.ts，后端 DEFAULT_BRAND_KEYS）
shared/src/proxy-url.ts          代理 URL 单源：ParsedProxy / parseProxyUrl（非法抛错+decode 凭据）/ stripCredentials（剥离凭据 `${protocol}//${host}`）/ maskProxyUser（#532 抽自 proxyConfig.ts + proxyProfiles.ts 的 3+2 份重复，经 domain-constants.ts export * 打通 server(dist)/client(源码 alias) 双解析）
shared/src/types/proxy.ts        ProxyProfileMode / ProxyProfileView（出口代理多配置模型，#521-#523）
shared/src/types/crawler.ts      BlogPost / ProductSpecs（服务端超集，含 capacity_kwh）跨栈 DTO 单源（#533）
server/src/
  app.ts              路由装配 + `/api` 网关式鉴权挂载（middleware/auth.ts，ENABLE_AUTH+API_AUTH_TOKEN 同时设置才启用，/api/health 豁免）
  index.ts            启动 + 定时任务（僵尸回收 N10 / 每日快照 N9 / 可选站点发现 cron）
  websocket.ts        WS 连接管理 + 进度广播 + 双信号（crawl:start 复用 routes/crawl 的 launchCrawl 单一入口）
  routes/             9 个业务路由(dashboard/products/crawl/analysis/reports/blogs/catalog/industry-configs/settings) + _shared.ts 辅助（见 API_DESIGN.md）
  crawler/            爬虫编排（CrawlManager / crawlService / SiteDiscoverer(站点树发现) / BaseCrawler / GenericShopifyCrawler + 协作类 productParser / ContentDiscovery(站内内容发现,原 siteDiscovery) / rawDataStore / siteProbe / PolitenessPolicy …）
  services/           业务服务（industryConfigService / reportService / SnapshotService / authToken.ts（前端令牌单源） …）
  analyzer/           分析引擎（PriceAnalyzer / SchemaInference）
  report/             报告生成（generateReport）
  middleware/         auth.ts（Bearer/`?token=` 网关鉴权）
  database/           db.ts(迁移追踪) + models/ + repositories/
  regions.ts          ALLOWED_REGIONS 唯一真相源
client/src/
  App.tsx + router/  自研 hash 路由（7 页面：dashboard/crawl/products/analysis/reports/brands/system）
  pages/             7 个「智能容器」页面（持有全部 state/handler，组合展示组件）
  hooks/             页面级 controller hook（useCrawlController / useProductsController / useDashboardData）+ 通用 hook（useWebSocket / useWindowing / useConfirm / useRegion）
  components/        按领域：crawl/ products/ content/ stats/ overview/ shared/
  context/           RegionContext
  store/             crawlProgressStore（WS+REST 对账单例）
  utils/             brandColors.ts（品牌配色单源）等
```

## 1.3 数据流
```
Shopify 站点 ──爬取──▶ CrawlManager → ProductRepository.bulkInsert（事务：产品 upsert + 博客 + 价史 + 变体）
                                        │
                                        ▼
                              SQLite（products / blogs / product_variants / *price_history / crawl_tasks …）
                                        │
        ┌───────────────────────────────┼───────────────────────────────┐
        ▼                               ▼                               ▼
  Dashboard(指标/质量)          PriceAnalyzer → analysis_results        reportService → reports(文件+库)
        │                               │                               │
        ▼                               ▼                               ▼
  Products(复核/编辑)          PriceAnalysis(矩阵图)              Reports(预览/下载)
```

## 1.4 分层（当前健康度，2026-08-14 核实）
- **路由层**：9 业务路由 + `_shared.ts`（2026-08-31 校准，与 `server/src/routes/` 实测一致）。**写路径已全部收口** Repository（A3/P1-2 + 2026-07-29 阶段4 变体收口后无例外）；**读路径已收口**（2026-07-29 阶段6/T4：六路由 ~67 处裸读迁入 Repository，路由层 `db.prepare` 直读归零；复杂 JOIN 亦以 verbatim 等价读方法承接）。
- ~~已知例外：products.ts 变体裸写~~ **已消除**（2026-07-29 阶段4/T2：变体 POST/PUT/DELETE 的 SQL 迁入 `VariantRepository.createManual/updateManualFields/deleteManual/findManualById/findOwnership`，校验留路由层）。
- **服务层**：`industryConfigService` / `reportService` / `SnapshotService` / `PriceAnalyzer` / `SchemaInference` / `postCrawlPipeline`（2026-07-30 阶段2：爬取完成自动串联 分析→报告，`AUTO_ANALYSIS=0` 可关）/ `brandKeys`（2026-07-30 阶段3：运行期品牌键缺省集单源，读 brands 表、空表回落 `DEFAULT_BRAND_KEYS` 种子）已抽离。
- **Repository 层**：11 个数据访问类（ProductRepository + 10 Repository：CrawlTaskRepository / BlogRepository / BrandRepository / BrandSiteRepository / SiteAlertRepository / AnalysisRepository / ReportsRepository / PriceHistoryRepository / VariantRepository / DashboardRepository）**均被实际 import 使用**（A4 后已无 0-import 孤儿 Repository；DashboardRepository 为 2026-07-29 阶段6 读收口新建；2026-07-30 阶段7 #432 将 ProductModel 由 database/models/ 迁入 repositories/ 并更名 ProductRepository，修正 models→repositories 层向反转，与变体/博客/价史同级统一数据访问层）。
- **爬虫层**：`BaseCrawler`（抽象）← `GenericShopifyCrawler`（配置驱动）+ 组合 `ProductParser` / `ContentDiscovery`(站内内容发现：产品链接/Shopify JSON 批量/博客抓取；2026-07-29 阶段2 由 siteDiscovery.ts 更名，与站点树发现器 `SiteDiscoverer.ts` 区分) / `RawDataStore`。

---

## 1.5 出口代理多配置模型（系统设置）
- `data/proxy_profiles.json` 存储 `{activeId, profiles[]}`（原子写 + 0600 权限收紧）；全局唯一 `activeId` 编译的代理 URL 实时镜像到 `.env` 的 `CRAWL_PROXY_URL` + 进程 `process.env`，下次爬取热生效。
- 端点见 `routes/settings.ts`：`GET/PUT /proxy`（旧单配置兼容）、`POST /proxy`、`PUT /proxy/:id`、`DELETE /proxy/:id`(可 `?successorId=` 指定承接者)、`POST /proxy/:id/activate`。
- 密钥安全范式：GET 仅回 `****`+末 4 位脱敏；.env/JSON 权限隔离；前端 `autoComplete="new-password"` 防缓存。前端 `ProxySettingsCard.tsx`（挂载于 `SystemSettings.tsx`）提供多配置 CRUD + 激活切换。

## 1.6 交付闸门链（CI / 本地）
`build:server` → `build:client`(tsc -b + vite) → `test:client`(vitest **48** 项) → `smoke:ui`(Puppeteer **38** 项) → `gate`(功能验证聚合 **14** 步 + 条件 E2E)。任一阶段失败即阻断交付。`verify:all` 串联前四道；`gate` 第 15 步为条件 `smoke:ui`（后端 3001 + 前端 5173 就绪才跑，未就绪需 `ALLOW_SKIP_SMOKE=1` 否则计 FAIL）。

> **架构债与审查**：模块依赖图、架构债清单、重复实现清单、缺失 CRUD 矩阵见 `DEVELOPMENT_LOG.md`。
