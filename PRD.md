# ShopifyAtlas 产品需求文档（标准 PRD）

> **文档性质**：本文档是 ShopifyAtlas 项目的**唯一活 PRD**——定义产品的定位、铁律、设计约束层、功能点逐点交互与接口。本文档与 `ARCHITECTURE.md` / `DATABASE_DESIGN.md` / `API_DESIGN.md` / `UX_DESIGN.md` / `TEST_STRATEGY.md` 构成标准产品文档集；历史阶段文档与综合版 `PRD_SHOPIFYATLAS_2026-07-26.md` 已随 2026-08-14 文档瘦身归档清理，其审查结论已并入本文档与各标准文档，按需经 `DEVELOPMENT_LOG.md` 回溯。
>
> **最高准绳**：本文档 0.4 设计约束层来自权威宪法文件，任何设计/审查须先服从它：
> - `DESIGN_CONSTITUTION.md`（设计宪法，7 条 UX/UI 用户侧硬约束）
> - `PROJECT_CONSTITUTION.md`（项目宪法，9 节技术侧 / 架构 / 数据 / 爬取 / 模块硬约束）
> - 演进解耦原则 D1–D7（源自早期产品演进计划，存活摘要见 0.4.3；P0–P4 路线图已全部交付）
>
> **数据来源**：全部事实来自对 `server/src`（migrations **001–022**、routes、crawlers、services、repositories、websocket）、`client/src`（pages、components、hooks、context、router）与 `shared/src` 的逐文件代码探查，引用均带 `文件:行号`；文档于 **2026-09-22** 复核校准（闸门数字 / 技术栈版本 / dedup 不变式 / 模块边界）。
>
> **读法**：0.1–0.3 为定位/铁律/闸门纪律；0.4 为设计约束层（最高准绳，摘要自三份宪法，完整条款以源文件为准）；第五章为功能点逐点设计（交互 + 接口对照），作为后续 UX/耦合审查的逐点基线。架构/数据库/后端接口/前端/测试联调分别见对应标准文件。

---

## 〇、产品概述与铁律

### 0.1 定位与核心价值
ShopifyAtlas 是一个**竞品情报系统**，面向「在 Shopify 上建站的品牌方」（本品 Bluetti + 竞品 Jackery / EcoFlow / Anker），自动爬取竞品的产品、变体、价格历史、博客内容，并提供价格分析、报告生成与行业配置推断。

- **铁律（最高权威）**：**只针对 Shopify 建站**。依赖 `/products.json`、`/products/{handle}.js`、`/cart.js`；非 Shopify 在 `probeCapabilities` / `SiteDiscoverer.discoverForUrl` 阶段 **fail-fast 零持久化**。命名固定为 ShopifyAtlas。
- **行业维度**：Bluetti / Anker / Jackery / EcoFlow 同属「便携储能」行业，共用 `portable_power` 配置。`inferForSite()` 先做 Top-N 字段重叠率匹配（≥0.5 归入已有行业），不再按品牌名派生新 key。

### 0.2 演进脉络（时间线）
| 阶段 | 主题 | 交付状态 |
|---|---|---|
| P0–P3 | 解耦 + 通用化 + 模块化落地 | ✅ 已交付（四闸门 + 总体汇总） |
| F1–F4 | 博客列表 UX（分页 / 双视图 / 月份分组） | ✅ 已交付，复用于 Products(G1–G2) |
| A1–A5 | 任务可编辑/重跑/取消 + DAO 收口 + 孤儿类清除 + BaseCrawler 瘦身 + WS 单一入口 | ✅ 已交付 |
| B1–B4 | 冒烟确定性重构 / 去 Brand 枚举 / 站点树读取 / 巨组件拆分 | ✅ 已交付 |
| T1–T4 | 任务历史删除级联 + 多选批量删 + ConfirmDialog 替代原生弹窗 | ✅ 已交付 |
| UX 收尾 | 翻页滚动行为（Products 滚到列表区顶部） | ✅ 已交付 |
| P3-1~P3-8 | 卡片视图 / 响应式 grid / 品牌配色单源 / WS 单例 / 死代码清理 / CrawlScopePanel / 仓库卫生 / 文档收口 | ✅ 已交付（2026-07-28/29） |

### 0.3 交付闸门纪律（不可退化的红线）
> **2026-09-22 校准**：数字已对齐实测；旧版「34/34 · 22/22 · 9/9」与 `env -u` 前缀均已废弃。

四道构建/测试闸门 + 功能闸门全绿方可交付：
1. `build:server`（含 `build:shared`） 2. `build:client`（`tsc -b` + vite build） 3. `test:client`（Vitest **90/90**，随用例增减浮动，全过为准） 4. `gate`（**15/15** 步，内含 `smoke:ui` **31/31** 真浏览器 E2E）。

执行纪律：
- **严禁 `env -u CODEBUDDY_SESSION_ID -u CLAUDE_SESSION_ID` 之类前缀**——实测会造成静默 no-op 的「假绿」；一律裸跑，判定看 `dist` 时间戳 + 真实 stdout。
- `npm run verify:all`（`&&` 链）在 Windows 常 stall → **拆成独立命令逐条跑**；node/npm 直跑 stdout 可能被吞 → 重定向 `.log` 后读取。
- `npm run audit:docs` 校验文档中硬编码闸门数字与脚本真实值一致；**改用例数 / smoke 项 / gate 步骤须同步改 `scripts/audit-docs.cjs` 与 `BACKLOG.md` 对应行**。

### 0.4 设计约束层（最高准绳：两份宪法 + 演进解耦原则）

> 本章是**所有设计与审查的最高约束层**，来自三个权威源文件；任何新增 / 重构 / 审查都须先服从本章，违反即视为 Defect。完整条款与验收标准以三个源文件为准；下文为关键条款摘要。

#### 0.4.1 设计宪法（UX/UI 用户侧硬约束，8 条）
- **① 卡片内边距**：`.card` 基类自带 `padding:var(--card-padding)`（现由 `--inset-card` 派生为 24px）；边缘对齐内容须显式 `.card.no-padding`，禁止内联 `padding:0` 抹基类；内边距一律用语义层 token（`--card-padding`/`--card-padding-sm`），禁硬编码。验收：标准卡四周 ≥24px（紧凑卡 ≥16px）。
- **② 间距与栅格**：原始阶仅 `--space-xs~2xl`；全站内外边距配置唯一入口是语义层 `--inset-page` / `--inset-page-sm` / `--inset-card` / `--inset-card-sm` / `--inset-header` / `--inset-rail` / `--gap-section` / `--gap-card` / `--gap-control`，组件只消费语义层；纵向排列二选一（`gap` 或子元素 `marginBottom`），禁两者叠加；`.layout-content` 已提供 `padding:var(--inset-page)`（桌面 32px / 窄屏 16px）+ `max-width:1760px`，页面级禁再贴边/加超大外边距；窄屏间距由 `PageStyles.css` media query 统一收窄，新增页禁覆盖。
- **③ 色彩与语义**：语义色一律 CSS 变量（新代码只用第 2 层 `--paper-*`，`--color-*` 为兼容别名），禁 JSX 硬编码语义 hex（既有内联 hex 为 legacy，新增禁增）；状态色走成对 token `--paper-ok/warn/danger/info`（自动适配明暗），品牌色 `--brand-*`（本品/竞品分布条）；**涨跌约定：价格涨=红、跌=绿**（A 股惯例，默认遵守），价差优势/劣势另走 `--advantage-*`。
- **④ 用户反馈与错误可见性**：异步写操作必须 `toast.success`/`toast.error`（全局 axios 拦截器自动 error 4s 去重）；主面板加载失败**禁止伪装成「暂无数据」**——必须区分 `error` 态与 `empty` 态；`{silent:true}` 避免重复 toast 但内联须显式告知失败原因；按钮 disabled 须有可理解原因。
- **⑤ 数据准确性与可追溯**：前端每一条数据必须来自真实库/接口，**禁止 mock/假数据/写死示例值**混入展示层；价格聚合仅计 `price>0`，价差阈值 20%/35% 为产品语义不可篡改；每个产品行必须可溯源（SourceReviewModal 展示来源 URL/sourceDataPath/关联任务 #id/最近爬取时间），**以归一化字段为主视图、原始 JSON 仅作可折叠证据**；来源可达性验证须醒目（可达绿/异常红 + HTTP 状态 + 原因）。
- **⑥ 功能可用与交互**：筛选器必须真能 filter（改动后重新请求并按契约精确命中，上线前接口实证）；每数据页须具备 加载中 / 空（引导+入口）/ 错误（alert+原因）三态；图片 `onError` 必回退灰色占位块（禁黑块/裂图）；模态须支持 点击遮罩关闭 + ESC 关闭 + 关闭按钮；浮层防溢出视口；无浏览器自动化时视觉结论须标「未经像素级视觉验证」。
- **⑦ 新增页面/组件准入清单（提交前逐条自检）**：卡片内边距✓ / 间距 token 无叠加✓ / 语义色用变量无新增硬编码✓ / 异步有 toast 且错误可区分✓ / 数据真实无 mock✓ / 筛选实证可 filter 且三态齐✓ / 模态 ESC+遮罩关闭且图片回退灰块✓。

#### 0.4.2 项目宪法（技术侧 / 架构 / 数据 / 爬取 / 模块硬约束，9 节核心）
- **一、核心原则**：① 数据真实可追溯（每条产品须含 `url`/`source_data_path`/`crawl_result_id`/`last_crawled_at` 非 null，价格历史入 `price_history`，可跳转官网 + 看原始载荷）；② 断点续跑续抓（检查点 `_checkpoint.json`，abort 保留、resume 完成才清）；③ 用户可感知（WS 实时推送进度 + 清晰可操作错误 + 空页引导）；④ **交付闸门**（`npm run gate` 15/15，含 smoke:ui 31/31；旧 `npm run smoke` 六查已废弃并并入 gate）；⑤ 防无序新增文件（新增须 DEVELOPMENT_LOG 登记、删除须 grep 确认无引用、禁死代码）；⑥ 前序错误经验复用（踩坑入 DEVELOPMENT_LOG）。
- **二、技术栈边界（禁止引入，除非讨论批准）**：~~React Router~~（手写轻量路由）/ ~~Redux/MobX~~（useState+Context）/ ~~TypeORM/Prisma~~（better-sqlite3 原生 SQL）/ ~~Next.js/Nuxt~~（前后端分离）。前端 React 18.3 + Vite 5.4.11 + Vitest 2.1.9 + Chart.js 4.4.7；后端 Express 4.21 + TS(ESM/NodeNext)；SQLite better-sqlite3 13.0.3；爬虫 Puppeteer 23.10.0；HTTP undici 7.28.0（ProxyAgent 全覆盖）；校验 zod 4.0.0；WS ws 8.18；**跨栈常量包 `@cia/shared`（workspaces 第 3 成员）**；AI Agent 已移除。
- **三、数据规范字典（数据库存储值）**：
  - 品牌：`bluetti`(BLUETTI 本品) / `jackery`(Jackery) / `ecoflow`(EcoFlow) / `anker`(Anker SOLIX)。
  - 品类：`energy_storage`(储能) / `solar_panel`(太阳能板) / `battery_pack`(电池包) / `accessory`(配件：线材/转接/包/支架/套) / `other`(其他生态：礼品卡/延保/服务/会员/订阅)。**礼品卡/会员/延保永远不是硬件，必归 other；线缆/支架/套/轮/遥控/替换件归 accessory。**
  - 容量段：`1kwh`(≤1kWh) / `1-2kwh` / `3kwh+`(>3kWh)。
  - 产品类型：`standalone`(单品) / `bundle`(组合品)。
- **四、代码风格**：TS strict；设计 token 统一定义 `client/src/styles/variables.css` 前端一律引变量禁硬编码语义色；API 端点统一 `/api/` 前缀且常量集中 `client/src/constants/api.ts`，`services/api.ts` 仅 axios 封装（职责分离禁重复定义）；DB 字段 snake_case、TS 接口 camelCase（模型层转换）；组件 PascalCase、工具 camelCase。
- **五、违反处理**：发现即记 DEVELOPMENT_LOG 并修复；连续 3 次违同条须重新审视该原则。
- **六、爬取礼仪规范（所有外网请求必经 `PolitenessPolicy`，禁裸 fetch）**：① robots.txt 尊重（首访拉取缓存 TTL1h，Disallow 不爬、Crawl-delay 覆盖默认）；② 抖动延迟 `politeSleep(baseMs)` 基础延迟 ±25%（禁固定 setTimeout）；③ 指数退避重试 `fetchWithRetry`（429/503 读 Retry-After，网络错 1s→2s→4s，耗尽返 null 不抛）；④ 统一 Bot 标识 `WorkBuddy-CompetitiveIntelBot/1.0`；⑤ 超时（JSON 发现 15s/批量 30s/DOM 10s）耗尽走降级不阻塞；⑥ 发现透明化（按品牌分组逐站点展示可点击 URL + 可达徽章 + 上次爬取时间，禁仅聚合数字；爬取须支持按 `brand_sites.id` 站点级选择，显式 `siteIds` 无有效站点须保持空 job 列表禁静默回落全量）；⑦ 模块职责划分（DataViewer=只读总览中枢禁重复渲染完整产品表；Products=唯一深度产品工作台；CrawlManagement=站点资产唯一归属禁在别处重复站点清单）。
- **七、产品分类规范（`BaseCrawler.classifyCategory()` 实现）**：优先级 1 其他生态(礼品卡/服务/订阅) → 2 储能(power station/便携电源) → 3 太阳能板(nameTags) → 4 电池包(expansion/bxxx) → 5 配件(宽匹配 nameTags+description) → 6 储能(默认)。`nameTags=name+product_type+tags` 用于 1/3/4；`text=nameTags+description` 仅用于 5。变更后须跑回填脚本 `scripts/reclassify-bundle-type.mjs`。
- **八、响应式设计规范（四档断点 1440/1280/768/375）**：① 表格须包 `.table-scroll`/`.product-table-wrapper`(`overflow-x:auto`)+`min-width`(通用 600/产品 800)，禁 `width:100%` 不设 min-width；② 筛选栏 ≤768px 改列布局禁溢出；③ 栅格 `repeat(auto-fit,minmax(230px,1fr))`，≤640px 单列；④ 模态 ≤640px 全屏化(100vw/100vh/radius:0)；⑤ 侧栏 ≤900px 改抽屉式(translateX+汉堡+遮罩)禁 fixed 占 240px。
- **九、UI 组件规范（表格 / 筛选器）**：① 表格 className 四选一（`product-table`/`dv-table`/`data-table`/极简小表），**禁止把 `.table-scroll` 直接写在 `<table>` 上**（须 div 包裹）；② **sticky 表头必须内联写在每个 `<th>` 的 style 中**（`position:'sticky',top:0,zIndex:2,background` 不透明），CSS 类选择器的 sticky 不可靠；③ 筛选器统一 `FilterPill v3` 两行式（Row1 搜索+计数+重置，Row2 Pill 内联 `flex-wrap:wrap`），Pill>4 须 wrap 禁单行溢出，CSS 禁多余 `}`；④ **CSS 文件必须被 `.tsx` import 才生效**（交付前用 computed style 验证 maxHeight/overflow 等）。

#### 0.4.3 演进解耦原则（D1–D7）+ 路线图（P0–P4，源自 `docs/archive/PRODUCT_EVOLUTION_PLAN.md`，路线图已全部交付）
- **D1** Store 身份=数据库行，绝不写进枚举/分支（`Brand.BLUETTI` 这类比较零容忍）。
- **D2** 单一 Shopify 适配器；抓取策略来自 `siteProbe` 输出而非品牌（`getCrawler(site)` 只返 `ShopifyCrawler`）。
- **D3** Anker（Shopify 但禁用 `/products.json`+`/cart.js`）并入单一 Shopify 适配器作策略回退（`GenericShopifyCrawler` 的 ShopifyJS→DomRender），**删除 `AnkerCrawler` 独立类与 `if(brand)` 分支**（经用户确认 Anker 确为 Shopify 建站，初版「隔离 legacy」判断错误）。
- **D4** 平台探测=Shopify-only 闸门（`siteProbe` 非 Shopify 直接 fail-fast 返回「仅支持 Shopify 建站」，不进抓取）；砍掉 WooCommerce/BigCommerce 多平台抽象（范围蔓延）。
- **D5** 「本品」=可选 `is_primary` 标志（用户设定，不写死 `'Bluetti'`）；无本品降级纯竞品横向对比。
- **D6** 发现（URL→站点树）与抓取执行解耦（`discoverForUrl` 纯函数写库，抓取阶段只读树）；不依赖「先 seed 4 品牌」。
- **D7** 配置驱动 enrichment（型号→功率、品牌色）降级为「通用解析 + 可选每域覆盖表」，禁按品牌写死表。
- **路线图 P0–P4**：P0 解耦「本品」(零行为变化去最深耦合) → P1 URL 驱动发现(核心新能力) → P2 站点树持久化&树形 UX → P3 任意站点健壮性(礼貌/反爬/降级) → P4 产品化(更名+监测+watchlist+导出)。**明确不做**：多平台 Adapter、Anker 融合隔离（已改为并入）。

#### 0.4.4 三份文档与本文档的权威关系
- **宪法 > 演进规划 > PRD 现状描述**：任何冲突以宪法为准；演进规划 D1–D7 是落地的防返工准绳；PRD 仅记录现状。
- 完整条款以三份源文件为准；本文档 0.4 为审查时的随身摘要，不替代源文件。

---

## 五、功能点逐点设计（交互 + 接口 对照）

> 每点给出：用户流程 → 前端交互 → 后端接口 → 已知缺口。作为后续 UX/耦合审查的逐点基线。

### 5.1 仪表盘
- **用户流程**：进入 → 看 KPI/分布/质量 → 点质量行下钻 → 切区域 → （无数据）走快捷爬取。
- **前端**：Dashboard.tsx + useDashboardData（并行+轮询+WS+对账）；StatCard/DistributionBar/OverviewPanel/PriceCharts。
- **接口**：`GET /api/dashboard/stats`、`/summary`、`/data-quality`、`/snapshots`、`/deltas`；`POST /snapshot`（重复实现，见 API_DESIGN 3.7-3）。
- **缺口**：错误态已完善；`/snapshot` 与 N9 cron 重复。

### 5.2 数据采集（站点发现 + 任务生命周期）
- **用户流程**：发现（扫描/URL 接入）→ 勾选范围/类型 → 启动 → 看进度 → （完成）查产品/（失败）看错误 → 续跑/重跑/取消/编辑/删除/批量删。
- **前端**：CrawlManagement + SiteSelectionPanel/CrawlProgress/TaskHistoryTable/CrawlModals/ConfirmDialog。
- **接口**：`POST /api/sites/discover`、`GET /brands/:id/sites`、`POST /discover/all`、`GET /site-alerts`、`POST /site-alerts/:id/ack`、`POST /api/crawl/start`、`/resume`、`/cancel`、`GET /tasks`、`DELETE /tasks/:id`、`POST /tasks/batch-delete`、`PUT /tasks/:id`、`POST /tasks/:id/rerun`、`WS /ws`(crawl:start/cancel + progress:update/agent:done)。
- **缺口**：① 站点发现告警无模态确认（仅文本摘要）；② 任务表不分页（>50 不可达）；③ 删除确认已全站统一 ConfirmDialog（P2-1）✅。

### 5.3 商品与内容（产品 + 博客 + SEO）
- **用户流程**：产品 Tab（筛选/品牌分面钻取/分组折叠/内联编辑/溯源/多选批量删/导出/翻页）→ 博客 Tab（视图切换/月份折叠/筛选/编辑/批量删）。
- **前端**：Products + ProductFilters/ProductTable/BrandTable/EditableCell/SourceReviewModal/OverviewBar/IndustryConfigModal + BlogList/SeoTable。
- **接口**：`GET /api/products`(分页)、`/brands`、`/export`、`/:id`、`/:id/source`、`/:id/price-history`、`/:id/variants/:vid/price-history`、`/:id/verify`、`PUT /:id`、`DELETE /:id`、`POST /batch-delete`；`GET /api/blogs`(分页)、`/export`、`PUT /:id`、`DELETE /:id`、`POST /batch-delete`。
- **缺口**：① 产品/博客手动 Create **后端端点已有**（P1-1：POST /api/products、/api/blogs），但**前端无任何 UI 入口与 api.ts 封装**（当期阶段3/T1 待补）；② 翻页滚动一致性、卡片视图、加载错误态已在 P2/P3 轨道收口 ✅。

### 5.4 价格分析
- **用户流程**：进入 → 看矩阵/图表/洞察 → 执行分析 / 删除分析。
- **前端**：PriceAnalysis + PriceCharts(SVG)。
- **接口**：`GET /api/analysis`、`/latest`、`/matrix`、`DELETE /:id`、`POST /run`。
- **缺口**：① 分析手动 create 后端端点已有（P1-1：POST /api/analysis），前端无 UI 入口（当期阶段3/T1 待补）；② window.confirm 已统一 ConfirmDialog ✅；③ 表格 minWidth 溢出已由 grid.css/table-scroll 收口 ✅。

### 5.5 报告中心
- **用户流程**：生成（MD/HTML/PDF 降级）→ 列表（按分析筛选）→ 预览/下载/删除/批量删。
- **前端**：Reports + 分页(pageSize=50 写死)。
- **接口**：`GET /api/reports`、`DELETE /:id`、`POST /batch-delete`、`/:id/download`、`/:id/preview`、`POST /generate`。
- **缺口**：① 报告手动新建/编辑**后端端点已有**（P1-1：POST /api/reports、PUT /:id），前端无 UI 入口（当期阶段3/T1 待补）；② window.confirm 已统一 ConfirmDialog ✅；③ 分页 pageSize 写死、未用统一 Pagination 组件（当期阶段5/T6 待收口）；④ PDF 降级 HTML 未明确告知用户（仅徽标）。

### 5.6 行业设置
- **用户流程**：品牌 CRUD → 行业配置列表 → 选站点推断 schema（预览/勾选/合并或新建）→ 动态字段渲染（Products 内切换）。
- **前端**：IndustrySettings + IndustryConfigModal（推断 UI 双份之一）。
- **接口**：`GET /api/brands`、`PUT /brands/:id`、`DELETE /brands/:id`、`GET /api/industry-configs`、`/:key`、`PUT /:key`、`POST /sites/:id/infer-schema`、`POST /sites/:id/apply-schema`。
- **缺口**：① 品牌无 POST create（仅 URL 发现创建）；② 推断 schema UI 与 Products 内 IndustryConfigModal **近乎 verbatim 重复**（后端引擎单源，前端 UI 双份）；③ window.confirm 已统一 ConfirmDialog ✅。

### 5.7 数据质量
- **用户流程**：仪表盘点质量行 → 下钻到 Products 按 quality flag 筛选。
- **前端**：Dashboard 下钻写 `ci:products:filters` → Products 读筛选渲染。
- **接口**：`GET /api/dashboard/data-quality`（逐字段覆盖率）。
- **缺口**：`products.quality_flags` 无索引（见 DATABASE_DESIGN 2.4-10）→ 按标记筛选可能全表扫描。

---

> **标准 PRD 本体结束**：以上 0.1–0.4 + 第五章为 ShopifyAtlas **标准产品 PRD 内容**（定位/铁律/设计宪法/功能点逐点）。架构设计见 `ARCHITECTURE.md`；数据库设计见 `DATABASE_DESIGN.md`；后端接口设计见 `API_DESIGN.md`；前端与 UX/UI 设计见 `UX_DESIGN.md`；测试与联调见 `TEST_STRATEGY.md`；审查与复盘辅助及历史阶段文档已随 2026-08-14 文档瘦身归档清理，按需经 `DEVELOPMENT_LOG.md` 回溯。
