# ShopifyAtlas 后端接口设计（标准文档）

> 本文档对应综合 PRD 的「三、后端设计」。权威约束见 `PRD.md` 0.4 与 `PROJECT_CONSTITUTION.md`。完整 PRD 本体见 `PRD.md`；架构 / 数据库 / 前端 / 测试 / 审查 分别见对应标准文件。

---

## 3.1 全局事实
- **网关式鉴权中间件**：`app.ts` 经 `middleware/auth.ts` 挂载 `/api` 鉴权（`ENABLE_AUTH` + `API_AUTH_TOKEN` 同时设置才启用，`/api/health` 豁免）；未启用时端点公开（开发态）。由 `p0-2-verify.cjs` 网关测试覆盖（R-总-2 fail-closed）。
- **挂载树**：`/api/dashboard`、`/api/products`、`/api/crawl`、`/api/analysis`、`/api/reports`、`/api/blogs`、`/api/industry-configs` 分别挂载；`catalogRouter` 挂 `/api` catch-all（承载 brands/sites/discovery/regions/alerts）；`industry-configs` 必须在 catch-all 之前（`app.ts:79` 注释 G3）。
- **额外端点**：`GET /api/health`、`/reports` 静态、生产 SPA 回退。
- **定时任务**：N10 启动回收僵尸任务(running→failed)；N9 每日 23:59 写快照；可选站点发现 cron（`ENABLE_SITE_DISCOVERY_CRON=1`）。

## 3.2 API 路由清单（按文件）
**`routes/dashboard.ts` — `/api/dashboard`**
| 方法/路径 | 入参 | 出参 | 职责 |
|---|---|---|---|
| GET `/stats` | ?region | totalProducts/todayNew/activeTasks/reportCount/bluettiProducts/competitorProducts/avg*/priceCoverage/primaryBrandName | 仪表盘统计（价差一方无价时 avgPriceGap=null, R10） |
| GET `/data-quality` | ?region | total/clean/anyDefect/missing_*/coverage | 逐字段覆盖率+缺陷计数(S4) |
| POST `/snapshot` | — | {ok,date} | 手动写每日快照（**与 index.ts:55 重复实现**） |
| GET `/snapshots` | ?days(≤90) | 升序快照数组 | 历史环比 |
| GET `/deltas` | — | today/yesterday/weekAgo + delta | 日/周环比 |
| GET `/summary` | — | brandCounts/categoryDistribution/recentTasks/recentReports/priceComparison | 概览汇总 |

**`routes/products.ts` — `/api/products`**
| 方法/路径 | 入参 | 出参 | 职责 |
|---|---|---|---|
| GET `/` | page,pageSize(≤5000),sortBy,sortOrder,search,brand,category,sub_category,type,region,quality | data[],total,page,pageSize | 产品列表 |
| GET `/brands` | — | data[] | 品牌列表（**与 catalog 重复**） |
| GET `/facets` | ?region/brand | 各字段分面计数 | 筛选分面（`p3-facet-verify` 校验 quality 分面口径跨视图一致） |
| GET `/export` | 同上+format | CSV/JSON 流（含 UTF-8 BOM） | 导出 |
| GET `/:id` | :id | 产品+variants[] | 详情 |
| GET `/:id/source` | :id | rawData | 原始爬取数据（溯源） |
| GET `/:id/price-history` | :id | history[] | 产品价历 |
| GET `/:id/variants/:vid/price-history` | :id,:vid | history[] | 变体价历 |
| GET `/:id/verify` | :id | alive/status/checkedAt/note | HEAD→降级 GET 探活 |
| PUT `/:id` | body | {success,product} | 内联纠错（validateProductPatch + ProductModel.update） |
| DELETE `/:id` | :id | {data:{id,deleted}} | 硬删（FK cascade） |
| POST `/batch-delete` | ids[] | {data:{deleted,total,details}} | 批量硬删 |
| POST `/` | body(brand_id/site_id/name/url/price/...) | {success,product} | 手动新建产品（品牌/站点校验） |
| POST `/:id/variants` | :id + 变体字段 | {success,variant} | 手动新增变体（`VariantRepository.createManual`） |
| PUT `/:id/variants/:vid` | :id,:vid + 可编辑字段 | {success,variant} | 编辑变体（`updateManualFields`，校验留路由层） |
| DELETE `/:id/variants/:vid` | :id,:vid | {success} | 删变体（`deleteManual`） |

**`routes/crawl.ts` — `/api/crawl`**
| 方法/路径 | 入参 | 出参 | 职责 |
|---|---|---|---|
| GET `/tasks` | page,pageSize | data[],total | 任务列表（直写 db.prepare） |
| GET `/tasks/:id` | :id | 任务+perBrandProducts | 详情 |
| DELETE `/tasks/:id` | :id | {ok,deleted} | 删任务+级联（products 解关联、reports/analysis 删） |
| POST `/tasks/batch-delete` | ids[] | {ok,deleted,requested} | 批量删 |
| PUT `/tasks/:id` | regions,types,siteIds,brands | {ok,task} | 编辑范围（运行中拒绝） |
| POST `/tasks/:id/rerun` | :id | {taskId,status,rerunOf} | 按历史配置重跑（409 若有活跃） |
| POST `/start` | brands,regions,types,siteIds | {taskId,status} | 启动 → launchCrawl |
| POST `/resume` | — | {taskId} | 断点续跑（读 _checkpoint） |
| POST `/cancel` | taskId? | {ok} | 取消活跃爬取 |

**`routes/analysis.ts` — `/api/analysis`**
| 方法/路径 | 入参 | 出参 | 职责 |
|---|---|---|---|
| GET `/` | pageSize | data[],total | 分析列表 |
| GET `/latest` | — | data{matrix,insights,...} | 最新分析 |
| GET `/matrix` | — | matrix,analyzedAt | 价格矩阵 |
| DELETE `/:id` | :id | {data} | 删分析 |
| POST `/run` | — | {matrix,insights,recommendations} | 跑 PriceAnalyzer 存库 |
| POST `/` | body(matrix/insights/...) | {data} | 手动创建分析记录（对应 `p1-1-verify` 手动 CRUD 端点） |
| ❌ 缺失 | — | — | **无手动 edit**（只能 `/run` 或 `POST /` 生成） |

**`routes/reports.ts` — `/api/reports`**
| 方法/路径 | 入参 | 出参 | 职责 |
|---|---|---|---|
| GET `/` | page,pageSize,analysis_id | data[],total | 报告列表 |
| DELETE `/:id` | :id | {data} | 删报告（文件+行） |
| POST `/batch-delete` | ids[] | {data} | 批量删 |
| GET `/:id/download` | :id | 文件下载 | 下载 |
| GET `/:id/preview` | :id | html/下载链接 | 预览 |
| POST `/generate` | format? | {success,reports} | 由最新分析生成 |
| PUT `/:id` | title,summary | {data} | 编辑报告（CR5-1 报告编辑 UI 接通） |
| POST `/` | body | {data} | 手动创建报告记录（对应 `p1-1-verify`） |

**`routes/blogs.ts` — `/api/blogs`**
| 方法/路径 | 入参 | 出参 | 职责 |
|---|---|---|---|
| GET `/` | brand,region,language,site,q,page,pageSize | data[],meta,facets | 列表+facets |
| GET `/export` | 同上 | CSV | 导出 |
| PUT `/:id` | title,excerpt,url,published_at,language | {data} | 编辑（UNIQUE→409） |
| DELETE `/:id` | :id | {data} | 删（FK cascade product_blogs） |
| POST `/batch-delete` | ids[] | {data} | 批量删 |
| POST `/` | title,excerpt,url,published_at,language,site_id,brand_id | {data} | 手动新建博客 |

**`routes/catalog.ts` — `/api`（catch-all）**
| 方法/路径 | 入参 | 出参 | 职责 |
|---|---|---|---|
| GET `/brands` | — | data[] | 品牌列表 |
| POST `/brands` | name(必填),website?,logo_url?,is_competitor?,default_region?,sort_order? | {ok,brand}/409 | 新建品牌（#439；重名 lower 不敏感兜底） |
| GET `/brands/:id/sites` | :id | data[] | 品牌区域站点 |
| PUT `/brands/:id` | name,website,logo_url,is_competitor,sort_order,default_region | {ok,brand} | 编辑品牌（C4） |
| DELETE `/brands/:id` | :id | {ok}/409 | 删品牌（含站点则拒） |
| GET `/sites` | — | data[] | 全量活跃站点 |
| PUT `/sites/:id` | region,locale,is_active | {ok,site} | 编辑站点；region 变更触发 rebuildSiteTree |
| DELETE `/sites/:id` | :id | {ok}/409 | 删站点（含子站则拒） |
| POST `/sites/discover` | urls[](≤10) | {ok,results[]} | **Shopify 闸门 URL 接入** |
| GET `/site-alerts` | ?status | data[] | 发现告警列表 |
| POST `/brands/:id/discover` | :id | {ok,newAlerts} | 单品牌扫描 |
| POST `/discover/all` | — | {ok,results} | 全品牌扫描 |
| POST `/site-alerts/:id/ack` | status,notes | {ok} | 确认/驳回告警 |
| GET `/regions` | — | data[{code,label,available,productCount}] | 区域清单（有产品才 available, F3） |
| — | — | — | 品牌 `POST /brands`(#439) 已支持手动新建；站点经 `POST /sites/discover` 接入创建（无独立 POST create） |

**`routes/industryConfigs.ts` — `/api/industry-configs`（G3）**
| 方法/路径 | 入参 | 出参 | 职责 |
|---|---|---|---|
| GET `/` | — | data[],total | 列表（每次自动 cleanupOrphanConfigs） |
| GET `/:key` | :key | {data} | 配置详情 |
| PUT `/:key` | body | {data} | 手动覆盖/确认（auto_generated=0） |
| POST `/sites/:id/infer-schema` | :id | {data,persisted:false} | 推断预览（不落库） |
| POST `/sites/:id/apply-schema` | :id | {data,persisted,config,note} | 推断+落库（≥5 样本才播种） |

**`routes/settings.ts` — `/api/settings/proxy`（出口代理多配置，#521-#523）**
| 方法/路径 | 入参 | 出参 | 职责 |
|---|---|---|---|
| GET `/proxy` | — | {activeId,profiles[](密钥脱敏 `****`+末4位)} | 列表 + 激活态（旧单配置兼容） |
| PUT `/proxy` | body | {profile} | 旧单配置 upsert（兼容） |
| POST `/proxy` | {name,mode,provider,key?,customUrl?} | {profile} | 新建配置（首条自动激活） |
| PUT `/proxy/:id` | body(key 留空保留原值) | {profile} | 更新配置 |
| DELETE `/proxy/:id` | ?successorId | {ok} | 删除（删生效项须指定承接者，否则清空代理） |
| POST `/proxy/:id/activate` | — | {ok,activeId} | 激活（activeId 实时镜像 `CRAWL_PROXY_URL` 热生效） |

> 存储 `data/proxy_profiles.json`（原子写 + 0600）；密钥安全范式见 `ARCHITECTURE.md` 1.5。由 `proxy-config-verify.ts` 覆盖（未配置零行为变化 + 凭据脱敏不入日志）。

## 3.3 爬取任务生命周期（统一入口 `launchCrawl` @ crawlService.ts:53）
1. **创建**：`CrawlTaskRepository.create`（status=running，config 含 execBrands/execRegions/types/siteIds）→ 返回 taskId → `runCrawl()` 异步（不 await）。
2. **注册**：`CrawlManager` 懒加载 → `registerCrawl(taskId, manager)` 进 `crawlRegistry`（REST 与 WS 共享同一活跃实例集合，使取消精准命中）。
3. **执行**：`CrawlManager.execute` 按 品牌×区域 构建 `CrawlJob[]`（显式 siteIds 模式 + 传统 brand×region 补主站，v5 合并语义）→ 逐组 `crawler.crawlAll` → `ProductModel.bulkInsert`。
4. **进度推送（WS）**：`CrawlProgressEvent` → `broadcastProgress` → `{type:'progress:update', payload}`；stage ∈ init/crawling/parsing/persist/done/error/cancelled。
5. **完成双信号**：`execute` 末尾 emit `stage:'done',progress:100` 的 progress → 再 `broadcast({type:'agent:done', payload:{taskId,status,totalProducts}})`。**双信号目的**：WS 瞬时推送可能丢失，双信号 + 前端任务状态对账确保可靠进入终态（不再卡 95%）。
6. **终态落库**：`CrawlTaskRepository.complete`（写 status/total_products/errorMsg/config.perBrand/zeroDiscovery）；S2 发现 0 产品判 failed。
7. **取消**：`POST /cancel` 或 WS `crawl:cancel` → `getActiveCrawl(taskId).abort()` → 置 aborted=true、关浏览器、emit cancelled、标记 checkpoint 取消；循环在组/产品边界检查该标志。
8. **断点续跑**：`_checkpoint_*.json` 记录已完成「品牌×区域」组；`POST /resume` 读 `readCheckpoint` 后传 `resumeFromGroups` 给 `launchCrawl`。
9. **僵尸回收**：启动 N10 把 running 全部置 failed。

## 3.4 爬虫架构（类职责与关系）
**继承**：`BaseCrawler`（抽象）← `GenericShopifyCrawler`（配置驱动；原 BluettiCrawler/JackeryCrawler/EcoFlowCrawler 已删除）。
**组合**（BaseCrawler 持有）：`parser: ProductParser`、`discovery: SiteDiscovery`，纯函数模块 `classification`/`currency`/`specExtract` 委托。

| 类 | 职责 | 关键方法 |
|---|---|---|
| `BaseCrawler` | 浏览器生命周期；`crawlAll` 主编排；进度发射；取消信号；saveRawData 委托 RawDataStore | `crawlAll`(策略优先级：ShopifyJSON→浏览器内 JSON→DOM)；抽象钩子 getBaseUrl/getSelectors/getProductListUrl |
| `GenericShopifyCrawler` | **autoProbe()**：爬前 probeCapabilities，**平台识别闸门**以 `productStrategy` 为准（非 platform）开 JSON 批量 | getProductListUrl=`collections/all`；UNIVERSAL_SELECTORS |
| `SiteDiscoverer` | **discoverForUrl**：Shopify 闸门（非 Shopify 零持久化）；upsertBrandForUrl（无匹配新建品牌 is_competitor=1）；discoverForBrand；rebuildSiteTree | discoverForUrl/discoverForBrand/rebuildSiteTree |
| `siteProbe` | 平台/接口能力探测 | classifyPlatformFromHtml；probeCapabilities（/products.json→ShopifyJSON、/products/{handle}.js→ShopifyJS、/blogs.json→BlogJson、/cart.js→cartAvailable）；discoverBlogPaths |
| `SiteDiscovery` | 产品/博客发现 | fetchProductUrls/fetchProductsViaShopifyJson/fetchProductsViaShopifyJsonInBrowser；fetchBlogPages（三段式）；fetchBlogPostsOnly |
| `ProductParser` | 产品构建与归一化 | buildProductFromShopifyJson/buildProductFromHtml（JSON-LD+og 兜底）/normalizeProduct（质量标记） |
| `RawDataStore` | 每产品落地原始 JSON 文件（供溯源复核） | saveRawData |
| `CrawlManager` | 配置驱动工厂 getCrawler（按品牌缓存+autoProbe+进度转发）；execute 主循环（组/断点/取消/S2 零发现/站点级博客全量入库） | getCrawler/execute |
| `crawlRegistry` | 单例 Map<taskId, CrawlManager>，REST+WS 共享 | register/unregister/getActiveCrawl |
| `crawlService` | **launchCrawl 单一启动入口**（C3 收口，静态 import websocket+industryConfigService，懒加载 CrawlManager） | launchCrawl/runCrawl |

## 3.5 服务与 Repository 层
- **Repository 实际使用情况**：8 个 Repository 均被 import 并使用（A4 后无 0-import 孤儿）。**残留直写 `db.prepare`**：
  1. **品牌 Repository（#439 收口）**：`brands` CRUD 已由 `BrandRepository`（`create` + `POST /brands`，重名 lower 不敏感兜底）承载，前端经 `createBrand` + BrandsAndIndustries（原 IndustrySettings，已重命名）轻量手动登记表单（仅 name 必填）。catalog.ts 不再直写 brands 表。
  2. **级联清理绕道**：`crawl.ts` 删/批量删任务时直接 `UPDATE products SET crawl_result_id=NULL` + 直删 reports/analysis_results，未走 ProductModel。
- **Service 层**：`industryConfigService`（inferAndPersistForSite→SchemaInference.inferSchema 单源；findMatchingIndustryKey Jaccard 重叠归并；cleanupOrphanConfigs）、`reportService`(generateReports+generateReport 纯函数)、`PriceAnalyzer`(generatePriceMatrix+ruleBasedAnalysis)、`SchemaInference`(inferSchema 通用字段推断引擎，单源)。
- **ProductModel.bulkInsert**：按 (brand_id, source_product_id) 去重，同一事务：产品 upsert → BlogRepository.persistBlogs → PriceHistoryRepository.recordPriceHistory → VariantRepository.persistVariants。

## 3.6 WebSocket 机制（`websocket.ts`）
- 路径 `/ws`；`setupWebSocket` 在 index.ts 启动。客户端集合 `clients`；活跃任务 `activeTasks`（回退标记）。
- **Client→Server**：`crawl:start`(默认四品牌，调 launchCrawl，回 crawl:started + 初始 progress:update(init))；`crawl:cancel`(优先 getActiveCrawl 再回退 activeTasks→mgr.abort())；`subscribe:progress`；`ping`。
- **Server→Client**：`connected`/`crawl:started`/`progress:update`/`agent:done`/`subscribed`/`pong`/`error`。
- `ProgressPayload`：taskId/brand/stage/progress(0-100)/currentProduct?/productsCompleted/productsTotal/message/region?/timestamp。
- **双信号对账**：完成既发 progress:update(stage:done,progress:100) 又发 agent:done，应对 WS 丢包。

## 3.7 设计要点与异常（审查要点）
1. **孤儿类/死代码**：
   - `crawlers/shopifyJsIds.ts`(extractShopifyJsIds) **从未被任何文件 import** → 死代码（autoProbe 把 ShopifyJS 归入 DOM 路径，该模块不被调用）。
   - `agent/types.ts` 整目录 **全仓零 import**（无对应 Agent 实现，app.ts 注释描述的「Express←AI Agent」架构未完成/遗留）。
2. **缺失 CRUD 端点**（见 3.2 各表 ❌ 标记）：产品/博客/报告/分析均**无手动 Create**（品牌已由 #439 补 `POST /brands`）；报告/分析**无手动 Edit**。
3. **重复实现**：
   - 每日快照双写：`index.ts:55`(N9 cron) 与 `dashboard.ts:138`(手动 POST) 逻辑近 verbatim 重复 → 应抽共享函数。
   - 品牌展示名映射多份：`crawlService.ts`(CANNON)/`CrawlManager.ts`(names/KNOWN_BRAND_KEYS) 轻度重复常量。
   - 产品品牌列表双端点：`GET /api/products/brands` 与 `GET /api/brands` 重复。
   - **行业配置推断引擎单源**（`SchemaInference.inferSchema`），但**前端触发 UI 双份**（见 UX_DESIGN.md C.3；历史评审稿已清理）。
4. **鉴权**：`/api` 网关式 Bearer/`?token=` 鉴权（`ENABLE_AUTH`+`API_AUTH_TOKEN` 启用，fail-closed，见 `p0-2-verify.cjs`）；未启用时端点公开（开发态）。
5. **平台闸门语义**：`SiteDiscoverer.discoverForUrl` 允许 ShopifyJSON/ShopifyJS 策略（非严格 platform==='shopify'），与「Shopify 建站」铁律一致（含 JSON/JS 接口即可）。

---

> **架构债与审查**：本节 ❌ 缺失 CRUD、重复实现、孤儿类、鉴权策略 等已登记为架构债与风险，按需经 `DEVELOPMENT_LOG.md` 回溯。缺失 CRUD 矩阵见 `DEVELOPMENT_LOG.md`。
