# ShopifyAtlas · 竞品情报系统 (Competitive Intelligence Agent)

[![GitHub](https://img.shields.io/badge/GitHub-O--cdy%2Fshopifyatlas-181717?logo=github)](https://github.com/O-cdy/shopifyatlas)

> **仓库地址**：https://github.com/O-cdy/shopifyatlas

面向**便携储能电源(移动电源)**行业的竞品情报 Web 应用。对标 **Bluetti(本品)** 与 **Jackery / EcoFlow / Anker Solix / Keychron** 品牌，自动爬取官网产品与价格，沉淀每日数据，支持多维度筛选、数据可追溯复核，并生成面向管理层的分析摘要。

## 界面与个性化（2026-12-11）

- **暖纸编辑部风原创色板**：三级 token 分层（`--palette-*` 原始色 → `--paper-*` 语义 → `--color-*` 兼容别名），明暗双主题解析态单源。
- **「更多」配置面板**（侧栏左下）：参考 AIHOT 设计，集成语言（中/英）、主题色（绛红/靛蓝/墨绿/琥珀）、字体（网站/衬线/等宽）、外观（浅色/深色/跟随系统）四类切换；GitHub 图标与「更多」按钮同一行，独立置于侧栏底部、面板外。
- **语义间距配置**：页面/卡片/顶栏/侧栏与各类 gap 统一走 `--inset-*` / `--gap-*` 语义层，改一处即可调整全站留白；桌面页面四边 32px、窄屏 16px。
- **响应式**：375 / 768 / 1440 三档验收无横向溢出；移动端抽屉恒展开态，桌面折叠偏好隔离。
- 实现细节见 [`DESIGN_CONSTITUTION.md`](./DESIGN_CONSTITUTION.md) 第二条、第三条、§6.1 与第八条。

> 项目治理见 [`PROJECT_CONSTITUTION.md`](./PROJECT_CONSTITUTION.md)(项目宪法) 与 [`DEVELOPMENT_LOG.md`](./DEVELOPMENT_LOG.md)(开发日志)。

## 核心特性(对照需求)

| 需求 | 实现 |
|------|------|
| 爬取进度可感知 | WebSocket 实时推送 `progress:update`(品牌 / 阶段 / 百分比 / 当前产品)，前端进度条 + 日志面板 |
| 数据可追溯、可复核 | 每条产品落地 `source_data_path`(原始爬取 JSON)，前端"来源"按钮打开弹窗展示原始数据并附官网链接，可跳转复核价格 |
| 去除假数据 | 已删除全部随机种子数据；数据库仅在首次启动时通过迁移脚本建表并写入 4 个真实品牌 |
| 断点续跑 | 爬取过程写入检查点 `_checkpoint_<key>.json`；异常中断后 `POST /api/crawl/resume` 可仅补爬未完成品牌 |
| 返回保持位置 | 前端采用手动路由 + `localStorage` 持久化当前页 / 筛选条件，跳转新标签页返回后恢复现场 |
| 开发日志 | `DEVELOPMENT_LOG.md` 记录每次迭代内容与踩坑经验 |
| 项目宪法 | `PROJECT_CONSTITUTION.md` 约束：数据真实可追溯、禁止无序新增文件、交付前须通过冒烟测试 |
| 出口代理(多配置) | 系统设置页可维护多套出口代理配置(服务商预设/自定义 URL)，CRUD + 激活切换；密钥仅存 `****`+末 4 位脱敏，实时镜像 `CRAWL_PROXY_URL` 热生效 |

## 系统架构

```
Browser (React + 纯 SVG 图表，无第三方图表库)
   │  WebSocket 实时进度 / 自研 hash 路由(localStorage 持久化)
   ▼
Express Server (port 3001)
   ├─ CrawlManager ──► 配置驱动工厂 getCrawler(零写死品牌)
   │     └─ GenericShopifyCrawler(全部品牌：BLUETTI/JACKERY/ECOFLOW/ANKER 皆为 Shopify 建站)
   │       └─ siteProbe: 平台自动识别 + 接口能力探测(/products.json→/products/{h}.js→/blogs.json→/cart.js→sitemap)
   │                       └─► SQLite(元数据) + data/crawl-results/*.json(原始数据)
   ├─ AnalysisAgent (@tencent-ai/agent-sdk) ──► PriceAnalyzer 价格矩阵 / 洞察 / 建议
   └─ 报告生成 (HTML / PDF 降级 HTML / MD，均含数据溯源链接)
```

## 爬虫通用化架构 (P1/P2)

为根治「每个品牌写死子类、博客恒为 0」的问题，爬虫已重构为**配置驱动 + 自动探测**，对 Shopify 建站站点通用：

- **平台自动识别** (`siteProbe.classifyPlatformFromHtml`)：检测 `cdn.shopify.com` / `myshopify.com` / `Shopify.theme` / `window.Shopify` / `/products.json` / `/products/{handle}.js` 信号，判定 `shopify | wordpress | woocommerce | unknown`。
- **接口能力探测** (`siteProbe.probeCapabilities`)：自动测试 `/products.json` → `/products/{handle}.js` → `/blogs.json` → sitemap 发现博客路径 → `/cart.js`，得出 `productStrategy`(JSON/JS/DOM) 与 `blogStrategy`(BlogJson/BlogDom/none)，不依赖任何写死的品牌/路径。
- **配置驱动工厂** (`CrawlManager.getCrawler`)：全部品牌统一走 `GenericShopifyCrawler`（构造即传 `baseUrl/region/locale`，`autoProbe()` 微调策略）。**Anker 同样为 Shopify 建站**，仅禁用 `/products.json` 与 `/cart.js`，自动回退 ShopifyJS(DOM) 路径；已删除 `BluettiCrawler/JackeryCrawler/EcoFlowCrawler/AnkerCrawler` 四个写死子类。
- **通用博客策略** (基类 `BaseCrawler.fetchBlogPages`)：优先 `/blogs.json` 批量接口，回退浏览器 DOM；博客路径一律由 **sitemap.xml 自动发现** (`discoverBlogPaths`)，不再写死 `/blogs/news` 等，根治所有 Shopify 站博客=0 的问题。

> 设计目标：针对任意 Shopify 建站网站，都能自动测试 product 接口、cart 接口、JS 渲染等方式爬取价格数据并落库；blog 数据同理通过对应接口爬取，不写死品牌与路径。

## 目标品牌

| 品牌 | 类型 | 网站 |
|------|------|------|
| Bluetti | 本品 | bluetti.com |
| Jackery | 竞品 | jackery.com |
| EcoFlow | 竞品 | ecoflow.com |
| Anker Solix | 竞品 | ankersolix.com |

## 分析维度

- **品类(4)**: 储能 / 太阳能板 / 电池包 / 配件
- **子品类(3)**: 1度电(≤1kWh) / 1-2度电(1-2kWh) / 3度电+(>3kWh)
- **类型(2)**: 组合品(Bundle) / 单品(Standalone)
- **总计**: 4×3×2 = 24 个细分市场

## 快速开始

### 前置条件
- Node.js 18+
- npm 或 yarn
- CodeBuddy CLI(用于 AnalysisAgent 的 SDK 调用，可选；缺省时分析降级为模板逻辑)

### 安装依赖
```bash
npm install
```

### 初始化数据库
数据库在后端首次启动时通过迁移脚本(`server/src/database/migrations/*.sql`)自动建表并写入 4 个品牌，**无需手动初始化**。如需重置：
```bash
rm -f data/db/intelligence.db
npm run dev:server   # 自动重建
```

### 开发模式启动
```bash
# 同时启动前后端 (端口: 后端3001, 前端5173)
npm run dev

# 单独启动后端
npm run dev:server

# 单独启动前端
npm run dev:client
```

### 访问地址
- 前端界面: http://localhost:5173
- API 服务: http://localhost:3001
- WebSocket: ws://localhost:3001/ws
- 健康检查: http://localhost:3001/api/health

## 项目结构

```
competitive-intelligence-agent/
├── server/                     # 后端 (Express + TypeScript)
│   ├── src/
│   │   ├── agent/
│   │   │   ├── AnalysisAgent.ts   # 分析Agent(SDK)
│   │   │   └── types.ts
│   │   ├── crawler/              # 爬虫引擎 (Puppeteer + 配置驱动)
│   │   │   ├── BaseCrawler.ts    # 抽象基类(进度/落库/通用博客抓取)
│   │   │   ├── GenericShopifyCrawler.ts # 配置驱动通用 Shopify 爬虫(全部品牌含 Anker，零写死)
│   │   │   ├── siteProbe.ts      # 平台自动识别 + 接口能力探测(P1 核心)
│   │   │   ├── CrawlManager.ts # 配置驱动工厂 + 检查点/续跑
│   │   │   ├── parsers/          # 解析器
│   │   │   └── types.ts
│   │   ├── analyzer/             # 分析引擎
│   │   │   ├── PriceAnalyzer.ts
│   │   │   └── types.ts
│   │   ├── database/             # SQLite 数据层
│   │   │   ├── repositories/     # 单源数据访问(ProductRepository/VariantRepository/...；models 已并入)
│   │   │   └── migrations/       # DDL 脚本(001-022，幂等；末 5：018 dedup_key / 019 站点健康 /
│   │   │                         #   020 命名空间归一 / 021 纯数字 SKU 归正 / 022 清理 0·NULL 价)
│   │   ├── report/               # 报告生成
│   │   │   └── templates/        # HTML/PDF/MD 模板
│   │   ├── websocket.ts          # WebSocket 服务器(进度推送)
│   │   └── app.ts                # Express 应用配置
│   └── package.json
│
├── client/                     # 前端 (React + Vite)
│   ├── src/
│   │   ├── pages/               # 页面组件
│   │   ├── components/          # UI 组件(含 PriceCharts 图表 / "来源"弹窗)
│   │   ├── hooks/               # React Hooks (WebSocket 等)
│   │   └── services/           # API/WebSocket 封装
│   └── package.json
│
├── data/                       # 运行时数据 (gitignore)
│   ├── db/                     # SQLite 数据库
│   ├── crawl-results/          # 爬取原始 JSON + 检查点文件
│   └── reports/                # 生成的报告
│
├── scripts/                    # 辅助脚本
│   ├── init-db.ts
│   └── smoke.ts                # 冒烟测试
├── PROJECT_CONSTITUTION.md     # 项目宪法
├── DEVELOPMENT_LOG.md          # 开发日志
├── package.json                # 工作区配置
└── README.md
```

## API 端点

### 爬取管理
- `POST /api/crawl/start` - 启动爬取任务
- `POST /api/crawl/resume` - 断点续跑(仅补爬未完成品牌)
- `GET /api/crawl/tasks` - 任务列表

### 产品数据
- `GET /api/products?brand=Bluetti&category=储能&sub_category=1-2度电(1-2kWh)` - 产品列表(支持搜索 / 多维度筛选)
- `GET /api/products/brands` - 产品维度下的品牌聚合
- `GET /api/brands` - 品牌列表(4 个)
- `GET /api/products/:id` - 产品详情
- `GET /api/products/:id/source` - **数据溯源**：返回该产品的原始爬取 JSON 与官网链接(可追溯复核)

### 仪表盘与分析
- `GET /api/dashboard/stats` - 仪表盘统计
- `GET /api/dashboard/summary` - 管理层摘要
- `POST /api/analysis/run` - 执行分析
- `GET /api/analysis/matrix` - 价格矩阵
- `GET /api/analysis/latest` - 最新分析结果

### 报告
- `POST /api/reports/generate?format=html|pdf|md` - 生成报告
- `GET /api/reports` - 报告列表(支持按 analysis_id 筛选)
- `GET /api/reports/:id/download` - 下载报告
- `GET /api/reports/:id/preview` - 预览报告
- `PUT /api/reports/:id` - 编辑报告(title/summary)
- `DELETE /api/reports/:id` - 删除报告(文件+行)
- `POST /api/reports/batch-delete` - 批量删除

### 产品(增删改 + 溯源)
- `GET /api/products?brand=&category=&sub_category=&type=&region=&quality=&search=&page=&pageSize=` - 产品列表(服务端分页)
- `GET /api/products/:id` - 详情(含 variants)
- `GET /api/products/:id/source` - **数据溯源**：原始爬取 JSON + 官网链接
- `GET /api/products/:id/price-history` - 产品价历
- `POST /api/products` - 手动新建产品
- `PUT /api/products/:id` - 内联纠错
- `DELETE /api/products/:id` / `POST /api/products/batch-delete` - 删除/批量删
- `GET /api/products/export` - 导出 CSV/JSON

### 出口代理(多配置)
- `GET /api/settings/proxy` - 列表(含激活态；密钥脱敏)
- `POST /api/settings/proxy` - 新建配置
- `PUT /api/settings/proxy/:id` - 更新配置(密钥留空保留原值)
- `DELETE /api/settings/proxy/:id?successorId=` - 删除(可指定承接者)
- `POST /api/settings/proxy/:id/activate` - 激活(实时镜像 `CRAWL_PROXY_URL`)

### 品牌 / 站点 / 行业
- `POST /api/brands` - 手动新建品牌
- `GET /api/brands/:id/sites` / `POST /api/sites/discover` - 站点树与 Shopify 闸门接入
- `GET /api/regions` - 区域清单(有产品才 available)
- `GET/POST /api/industry-configs` 与 `POST /api/industry-configs/sites/:id/infer-schema|apply-schema` - 行业字段自动推断

### WebSocket 协议
连接: `ws://host:3001/ws`

**客户端 → 服务端**:
- `{ type: "crawl:start", payload: { brands?: string[] } }`
- `{ type: "crawl:cancel", payload: { taskId } }`

**服务端 → 客户端**:
- `{ type: "progress:update", payload: { taskId, brand, stage, progress, currentProduct, message } }`
- `{ type: "agent:done", payload: { taskId, status, totalProducts } }`

## 数据可追溯设计

1. 爬虫抓取每个产品后，将**原始响应**写入 `data/crawl-results/<品牌>_<时间戳>/<产品>.json`，并把文件路径记入 `products.source_data_path`。
2. 前端产品列表"操作"列提供 **查看**(跳转官网 `url` 复核价格) 与 **来源**(仅当 `source_data_path` 非空时出现) 两个入口。
3. 点击"来源"调用 `GET /api/products/:id/source`，后端校验文件存在后返回原始 JSON，前端弹窗展示并附官网链接。
4. 所有报告均内嵌产品溯源链接，可点击跳回官网复核。

## 断点续跑设计

- 爬取进行中，`CrawlManager` 每完成一个品牌即更新 `data/crawl-results/_checkpoint_<key>.json`(记录已完成品牌列表与状态)。
- 正常完成则删除检查点；被取消 / 异常中断则保留。
- 调用 `POST /api/crawl/resume`：后端读取最近一次 `running/cancelled` 任务与其检查点，计算剩余品牌，新建任务仅补爬剩余部分，已入库数据通过 `INSERT OR REPLACE` 去重。

## 报告格式

支持三种输出格式:
1. **HTML** - 可交互网页报告，支持打印，含完整样式
2. **PDF** - 通过 Puppeteer 从 HTML 渲染生成，A4 格式
3. **MD** - Markdown 纯文本，适合版本控制和二次编辑

所有报告均包含数据溯源信息，每条产品可点击跳转到原始 URL。

## 安全设计

- **请求延迟**: 默认品牌间限速，避免被封禁
- **路径校验**: 文件操作白名单限制在 `data/` 目录内
- **超时保护**: 单页面超时保护，爬取任务可取消

## 质量门禁

交付前须通过五道闸门（项目宪法要求；建议**逐条独立跑**，勿用 `npm run verify:all` 的 `&&` 链——Windows 下常 stall）：
1. `npm run build:server` — shared + 后端 tsc 编译 + 迁移拷贝
2. `npm run build:client` — 前端 tsc -b + vite 生产构建
3. `npm run test --workspace=client` — 前端 vitest **90** 项单测（9 文件）
   `npm run test --workspace=server` — 后端 vitest **49** 项（5 文件：dedup 命名空间 / locale / price_history 清洗 / productParser / proxy）
4. `scripts/smoke-ui.mjs` — Puppeteer 端到端冒烟 **38** 项（仪表盘/采集/商品与内容/价格分析/报告/品牌与行业/系统设置）
5. `node scripts/gate.mjs` — 功能验证聚合 **14 步 + 条件 E2E `smoke:ui` = 15 步**（产品 CRUD、博客入库、报告删除、鉴权中间件、代理解析与凭据脱敏、Storefront 门控、质量分面一致性等）

> 运行 `npm run dev` 启动双服务（后端 3001 / 前端 5173）后再跑 `npm run gate` 可触发真实 `smoke:ui` 38/38。
> **执行纪律**：**严禁 `env -u CODEBUDDY_SESSION_ID -u CLAUDE_SESSION_ID` 前缀**（会造成静默 no-op 假绿）；一律裸跑，判定看 `dist` 时间戳 + 真实 stdout。
> `npm run audit:docs` 校验文档中硬编码闸门数字与脚本真实值一致（防文档漂移）。

## License

Internal use only.
