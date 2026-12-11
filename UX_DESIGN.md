# ShopifyAtlas 前端与 UX/UI 设计（标准文档）

> 本文档对应综合 PRD 的「四、前端设计」+「附录 A、UX 设计审查辅助」。最高准绳为 `PRD.md` 0.4.1 设计宪法（7 条 UX/UI 用户侧硬约束）。完整 PRD 本体见 `PRD.md`；后端 / 数据库 / 架构 / 测试 / 审查 分别见对应标准文件。

---

## 4.1 页面/路由清单（自研 hash 路由，无第三方依赖）
- 入口 `App.tsx`：Layout → ErrorBoundary → RegionProvider → ToastProvider → 7 页面；`useRoute()` 经 `switch(currentPage)` 渲染；每个页面 `onNavigate` 回调；`<ErrorBoundary key={currentPage}>` 切页即重挂载。
- 侧边栏品牌名已改为 **ShopifyAtlas**（`Layout.tsx:42-44`）。
- `Page` 类型：`'dashboard'|'crawl'|'products'|'analysis'|'reports'|'brands'|'system'`；`routeState.ts` 旧 `dataviewer` 映射为 `products`、旧 `settings` 映射为 `brands`（原「行业设置」已重命名为「品牌与行业」并迁出出口代理）；`initialPage()` 优先级 hash→localStorage(`ci:lastPage`)→默认 dashboard。

| 页面 | 文件 | 标题 | 职责 |
|---|---|---|---|
| dashboard | pages/Dashboard.tsx | 仪表盘 | 指标卡/KPI、品牌&品类分布、数据质量、快捷爬取入口 |
| crawl | pages/CrawlManagement.tsx | 数据采集管理 | 站点发现+勾选、启动/续跑/取消、任务历史、多选/批量删、编辑、详情 |
| products | pages/Products.tsx | 商品与内容 | 产品分组表、内联编辑、溯源弹窗、品牌分面、博客 Tab、SEO 折叠面板、行业配置入口 |
| analysis | pages/PriceAnalysis.tsx | 价格分析 | 24 细分市场×4 品牌价格矩阵、SVG 图表、洞察、策略建议、执行/删除 |
| reports | pages/Reports.tsx | 报告中心 | 生成/列表/预览/下载/删除、按分析筛选、批量删除 |
| brands | pages/BrandsAndIndustries.tsx | 品牌与行业 | 品牌 CRUD、行业配置列表、从站点推断 schema、动态字段渲染（原「行业设置」重命名） |
| system | pages/SystemSettings.tsx | 系统设置 | 全局爬虫基建（**出口代理多配置**：CRUD + 激活切换，密钥脱敏），对所有品牌/站点统一生效，与行业配置正交 |

> 无登录页；无独立「站点发现」页（内嵌 CrawlManagement 的 SiteSelectionPanel）；原「数据查看」已并入「商品与内容」。

## 4.2 组件树（按领域）
- **布局/通用**：Layout（侧栏+顶栏+移动端抽屉）、PageHeader、Card/StatCard、Toast/toastStore、ConfirmDialog（**仅 CrawlManagement 用**）、Pagination（受控）、EmptyState/LoadingSpinner/Skeleton/ErrorBoundary/StatusBadge/ProgressBar/RegionSwitcher、SourceReviewModal（溯源复核）。
- **仪表盘**：stats/DistributionBar、stats/StatGroup/MiniStat、overview/OverviewPanel（**通用可折叠概览条，被 OverviewBar/BlogList 复用**）、PriceCharts（纯 SVG 三图）。
- **数据采集**：crawl/SiteSelectionPanel、crawl/CrawlProgress、crawl/TaskHistoryTable、crawl/CrawlModals、crawl/helpers（薄 re-export 垫片，实际来自 lib/display.ts）。
- **商品与内容**：products/OverviewBar、ProductFilters、ProductTable（品牌分组容器）、BrandTable（**虚拟滚动**+排序+内联编辑+组合品拆解）、EditableCell、FilterPill、IndustryConfigModal；content/BlogList（表/卡片双视图+月份折叠）、content/SeoTable。
- **页面级容器**：7 个 pages 均为「智能容器」，持有全部 state/handler，仅组合展示组件。

## 4.3 功能点交互设计（逐点 UX flow）
**仪表盘**：进入即 `useDashboardData(region)` 并行拉 stats/summary/dataQuality + 30s 轮询 + WS 订阅；KPI 顶栏（总产品/今日新增/本品/竞品/任务/报告）；指标卡三组（产品覆盖/价格竞争力/运营效率）带悬停口径 Tooltip+Sparkline+环比 delta；品牌分布+数据质量底部并排，**点击数据质量任一行下钻到「商品与内容」按 quality flag 筛选**（写 localStorage `ci:products:filters`）；错误有红框+重试；加载用 Skeleton。

**数据采集**：Step1 发现（SiteSelectionPanel 可折叠，扫描全部品牌/URL 接入≤10/站内搜索/品牌组-市场组折叠）；Step2 范围与类型（品牌×区域勾选 + 产品/博客类型勾选，合并模式同时传 siteIds+brands）；启动/续跑/取消；进度经 CrawlProgress（环形总进度+品牌级迷你行+终态摘要）；任务历史含多选列（全选+半选 indeterminate）+重跑/编辑/删除/详情；多选批量删走自定义 ConfirmDialog。

**商品与内容**：Tab（产品含可折叠 SEO 面板 / 博客）；概览条（OverviewBar）；筛选栏（硬编码 pill + 区域切换联动，持久化 localStorage）；品牌分面（来自区域全量，点击钻取 filters.brand）；产品表按品牌分组折叠，BrandTable 虚拟滚动+表头排序+组合品拆解子行；内联编辑（EditableCell 单击编辑，失焦/回车保存，失败回退 DB 真值+toast）；溯源弹窗（SourceReviewModal，捕获点击坐标定位，加载原始 JSON+重新验证来源+标记已复核）；多选/批量删/导出（**原生 window.confirm**）；**翻页滚动（Products 唯一做了滚动态：滚到列表区顶部而非整页顶部，v2 已修正锚点为产品表标题行）**；SEO 折叠面板；博客 Tab（BlogList 表/卡片双视图+月份折叠+语言/品牌/区域筛选+批量删+编辑弹窗）。

**价格分析**：24 细分市场×4 品牌价格矩阵表 + SVG 图表（BrandAvgChart/CategoryPriceChart/SegmentGapChart）+ 洞察 + 策略建议；执行 PriceAnalyzer / 删除分析。

**报告中心**：MD/HTML/PDF（**PDF 服务端降级为 HTML**）三按钮生成；按来源分析筛选；多选+批量删（**原生 window.confirm**）；预览/下载/删除；分页仅 total>50 显示（pageSize=50 写死）。

**品牌与行业（原「行业设置」）**：品牌 CRUD（含站点则拒删）；行业配置卡片列表（点击看 display_columns/filter_fields/spec_schema 明细）；推断 schema（选站点→预览字段名称/类型/单位/置信度条→可改名/勾选保留/低置信度可弃→自动匹配已有行业合并或新建→upsert）；动态字段渲染（Products 内 IndustryConfigModal 入口，切换行业 key→isDynamic 时表头/筛选器由 industry_configs 驱动）。**出口代理等全局爬虫基建已迁出至独立的「系统设置」页，不再属于本页。**

**系统设置（出口代理多配置）**：`ProxySettingsCard` 列表展示多套代理配置（服务商预设 ScraperAPI / 自定义 URL），支持新建/编辑/删除/激活切换；当前生效配置带徽标，密钥仅显示 `****`+末 4 位脱敏；激活即热生效（实时镜像 `CRAWL_PROXY_URL`）。遭遇 Cloudflare 拦截时，采集页给出友好引导跳本页配置代理。

**站点发现（内嵌 CrawlManagement）**：URL 接入（任意 Shopify URL 多行→校验平台，非 Shopify 拒绝，结果摘要列接入成功/拒绝+原因/新发现告警）；区域站点树（brand→market_group(region)→site 三层，市场组整组勾选，规范主站排最前，不可达站点禁用勾选）；发现告警表现为 URL 接入后的**文本摘要，无独立模态确认交互**。

## 4.4 状态管理
- **Context（仅 1 个业务 Context）**：`RegionContext`（region/setRegion/regions/loading/refresh；初始 'US'，挂载即 getRegions，失败回退 FALLBACK）。
- **Toast 总线**：`toastStore.ts` pub/sub 单例（供 axios 拦截器与任意组件）；`Toast.tsx` `<ToastProvider>` 订阅渲染（最多同屏 4 条）。
- **自定义 hooks**：`useWebSocket`（3 处实例化：Layout 顶栏指示 / useDashboardData / CrawlManagement 爬取进度；指数退避重连+StrictMode 双挂载抑制）；`useDashboardData`（Dashboard 数据层聚合：并行拉取+30s 轮询+WS 订阅+isCrawling 状态机+**进度对账自愈**）。
- **组件自带 useState/useMemo**：CrawlManagement(~30+ useState)、Products(filters 持久化/activeTab/expandedBrands/saveStatus/sourceModal/selectedIds/configList/activeConfig/dynFilter/page/pageSize + useMemo brandFacets/productsByBrand/dynamicFiltered)、BrandTable(sortKey/sortDir + 虚拟滚动 scrollTop/viewportH/heights)、BlogList(filters/page/pageSize/viewMode/collapsedMonths + useMemo groupedByMonth)、PriceAnalysis/BrandsAndIndustries 各自 state。

## 4.5 已知 UX 痛点与不一致（审查要点，均带证据）
1. **删除确认弹窗割裂**：自定义 `ConfirmDialog` **仅 CrawlManagement 使用**；其余 7 处全用原生 `window.confirm`（Products 删产品/批量删、Reports 删/批量删、BlogList 删/批量删、BrandsAndIndustries 删品牌、PriceAnalysis 删分析）→ 视觉风格割裂、移动端不可样式化。
2. **翻页滚动行为不一致**：仅 Products 翻页后 `scrollIntoView` 滚到列表区顶部（平滑）；Reports/BlogList 翻页**不滚动**，停留在原位置；CrawlManagement 任务表**不分页**（一次性 getCrawlTasks(1,50)，超 50 不可达，仅报告页有分页修复）。
3. **加载/空/错误态不一致**：Dashboard/CrawlManagement 有显式错误态（红框+重试）；**Products/Reports/PriceAnalysis/BrandsAndIndustries 加载失败仅 console.error，无错误 UI** → 用户可能误以为无数据；加载态 Dashboard 用 Skeleton、其余多用 LoadingSpinner（基本统一）；空态普遍用 EmptyState（较一致）。
4. **品牌配色/名称多处手抄**：`lib/display.ts`(BRAND_OPTIONS) 与 `constants/api.ts`(BRAND_CONFIG) 双源定义 Bluetti/Jackery/EcoFlow/Anker 的 name+color+isCompetitor；`Dashboard.tsx` 写死默认 'Bluetti'；Overview/Blog/OverviewPanel/Crawl 各有独立色板数组 → 任一品牌色调整需改多处，漂移风险高。
5. **列表视图形态不一致**：BlogList 提供表/卡片双视图；Products 产品表仅有表格（虚拟滚动），无卡片视图；PriceAnalysis 矩阵仅表格；CrawlManagement 任务表仅表格。
6. **多 WebSocket 连接并存**：`useWebSocket` 每次调用都 `new WebSocket`+autoConnect。同一时刻至少 2 个连接（Layout 顶栏 + 当前页）；两套 WS 进度订阅 + 两套 DB 对账（见 4.4/C.3）→ 同一爬取进度被三套逻辑处理，状态不同步与资源浪费隐患。
7. **发现告警无模态确认**：需求提及「发现告警确认」，但代码仅 URL 接入后以文本摘要呈现 newAlerts，无独立确认交互。
8. **移动端适配局部**：Layout 有移动端抽屉（侧栏适配），但各页面大量内联固定宽度/`grid minmax`/`white-space:nowrap` → 窄屏横向溢出/挤压，内容区非真正移动端优先。
9. **其他细微**：`StatusBadge` 的 BadgeStatus 联合未含 'persist'（CrawlProgress 用 bp.stage==='persist' 判断，偶发未枚举值回退文本 fallback）；Reports 分页 pageSize=50 写死，与 Pagination 组件 pageSizes=[20,50,100] 选择器不一致。

---

## 附录 A（UX 审查辅助，非标准 PRD 本体）

> **最高准绳**：本附录所有审查以 **`PRD.md` 0.4.1 设计宪法（7 条 UX/UI 用户侧硬约束）** 为必须服从的硬约束；下方 A.1 是 PRD 观察到的「当前 UX 基线」，A.2 是痛点，A.3 是可复用 Checklist——将 A.1/A.2 与 0.4.1 逐条对照，差异即审查发现（现状偏离宪法 = Defect）。

### A.1 现有 UX 约定（审查基线）
- **翻页滚动**：Products 翻页后平滑滚到列表区顶部（v2 锚点=产品表标题行）；其余列表翻页不滚动。
- **确认弹窗**：仅任务删除/批量删用自定义 ConfirmDialog（蓝色主操作+红色危险操作+ESC/Enter/遮罩关闭）；其余删除用原生 window.confirm。
- **加载/空/错态**：Dashboard+CrawlManagement 有显式错误态+重试；Dashboard 用 Skeleton；空态普遍 EmptyState（含步骤引导）；Products/Reports/PriceAnalysis/IndustrySettings 加载失败静默吞错（console.error）。
- **筛选持久化**：Products 筛选写 localStorage `ci:products:filters`；下钻同理。
- **溯源定位**：SourceReviewModal 捕获点击坐标定位到行附近。

### A.2 UX 痛点清单（审查输入，来自 4.5 + 历史）
| # | 痛点 | 证据 | 影响 |
|---|---|---|---|
| UX-1 | 删除确认弹窗割裂（自定义 vs 原生） | 4.5-1（7 处 window.confirm） | 视觉不一致、移动端不可样式化 |
| UX-2 | 翻页滚动行为不一致 | 4.5-2（仅 Products 滚） | 跨列表体验割裂 |
| UX-3 | 加载/错误态静默吞错 | 4.5-3（4 页面 console.error） | 用户误判无数据 |
| UX-4 | 品牌配色/名称多处手抄 | 4.5-4（lib/display vs constants/api） | 漂移风险 |
| UX-5 | 列表视图形态不一致（缺卡片视图） | 4.5-5（仅 BlogList 双视图） | 产品浏览缺替代视图 |
| UX-6 | 多 WS 连接并存 | 4.5-6（≥2 连接+两套对账） | 状态不同步/资源浪费 |
| UX-7 | 发现告警无模态确认 | 4.5-7 | 弱操作无确认 |
| UX-8 | 移动端适配局部 | 4.5-8（内联固定宽） | 窄屏溢出 |
| UX-9 | 分页 pageSize 写死不一致 | 4.5-9（Reports 50 写死） | 与 Pagination 组件脱节 |

### A.3 UX 审查 Checklist（可复用）
- [ ] 所有「破坏性操作」（删/批量删）是否统一确认 UI（而非原生 confirm）？
- [ ] 所有列表翻页滚动行为是否一致（滚到列表区顶部 / 或均不滚）？
- [ ] 加载失败是否有明确错误 UI + 重试，而非静默 console.error？
- [ ] 品牌配色/名称是否单一真相源（无手抄数组）？
- [ ] 同类列表是否视图形态一致（表格/卡片可选）？
- [ ] 实时连接是否单例（无多 WS 并存）？
- [ ] 移动端是否真响应式（无内联固定宽溢出）？
- [ ] 分页 pageSize 是否统一走 Pagination 组件（无写死）？
- [ ] 空态/加载态/Skeleton 是否跨页面一致？

### A.4 UX 优化路线图（Next Step 输入）
- **P2（推荐先做）**：UX-1 统一 ConfirmDialog 到全部删除（抽共享确认 hook）→ UX-3 补错误态 UI → UX-2 统一翻页滚动（BlogList/Reports 也滚列表区顶部，或 Products 也改不滚，二选一统一）。
- **P3**：UX-5 Products 加卡片视图（复用 BlogList 双视图模式）→ UX-8 移动端响应式收口 → UX-4 品牌配色收敛到单一常量模块。
- **长尾**：UX-6 WS 单例化 → UX-7 发现告警模态确认 → UX-9 分页 pageSize 统一。

> **状态更新（2026-08-14）**：上述痛点多数已在后续阶段收口——UX-1 统一 ConfirmDialog（`useConfirm` hook，T3 #391 替代原生 `window.confirm`）；UX-4 品牌配色收敛单源（P3-3 / R-总-5，`BRAND_CONFIG` 单源，消除 `lib/display` 双写）；UX-6 WS 单例化（P3-4 / D-6）；UX-9 分页 pageSize 统一走 `Pagination` 组件。UX-2 / UX-3 / UX-5 / UX-7 / UX-8 仍属待办。
