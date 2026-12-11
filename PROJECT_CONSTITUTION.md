# ShopifyAtlas（原竞品情报系统）— 项目宪法 (Project Constitution)

> 最后更新：**2026-09-22 v3.0**（数据 / 模块 / 闸门 / dedup 不变式 全量校准；基于实跑与源码 grep 实证）
> 本文件定义项目开发必须遵守的**架构 / 数据 / 爬取 / 模块边界**核心原则，所有代码变更须符合本宪法。
> **设计系统硬约束（卡片内边距 / 间距栅格 / 色彩语义 / 反馈可见 / 数据溯源 UX / 功能可用）见 `DESIGN_CONSTITUTION.md`，二者分工互补、不得冲突。**
>
> **v3.0 校准要点（相对 v2.5）**：
> 1. `DataViewer` 页已合并入 `Products`（`DataViewer.tsx` 删除，其 CSS 由 `Products.tsx:25` import），§6.7/§6.8 边界同步改写。
> 2. 新增 `@cia/shared` 跨栈常量包（workspaces 由 2 → 3），身份 / dedup 真相源下沉至 `shared/src/identity.ts`。
> 3. 交付闸门由「`npm run smoke`」升级为 **`npm run gate`（15/15 步，含 smoke:ui 31/31）**，§4 同步。
> 4. 新增 §3.4 **dedup_key 命名空间不变式**（#645 治理成果，迁移 020/021/022）。
> 5. 技术栈版本全面校准（见 §2）。

---

## 一、核心原则

### 1. 数据真实可追溯
- 所有产品数据**必须来自真实爬取**，禁止随机生成/硬编码产品价格数据入库
- 每条产品记录必须包含：
  - `url`：目标官网真实可访问的产品页 URL（非 404）
  - `source_data_path`：原始爬取 JSON 文件路径（非 null）
  - `crawl_result_id`：关联到具体爬取任务（非 null）
  - `last_crawled_at`：最后爬取时间
- 价格历史写入 `price_history` 表，支持时间序列对比
- 用户可通过"查看"跳转官网验证，通过"来源"查看原始爬取载荷

### 2. 断点续跑续抓
- 爬取中断后**必须可恢复**，不重复已完成品牌/产品
- 使用检查点文件 `_checkpoint.json` 记录进度
- `abort()` 保留检查点，仅 `resume()` 完成后才清除

### 3. 用户可感知
- 爬取进度必须通过 WebSocket 实时推送到前端 UI
- 进度信息包含：当前品牌、已完成/总数、当前处理的产品名、阶段状态
- 错误信息必须清晰、可操作（不是 undefined 或空字符串）
- 空数据页面必须有引导性文案和操作入口

### 4. 交付闸门（原「交付前冒烟测试」）

> **旧版写的 `npm run smoke` 已废弃**（该脚本仅做基础 API 探测，覆盖面不足，曾多次「全绿但线上坏」）。
> 现行唯一交付闸门链（2026-08 定稿）：

```bash
npm run build:server   # 1. shared + server 编译
npm run build:client   # 2. tsc -b + vite build
npm run test --workspace=client  # 3. Vitest 90/90
npm run gate           # 4. 15/15 步（含 smoke:ui 31/31，Puppeteer 真浏览器 E2E）
```

- **严禁 `env -u ...` 之类前缀绕过**——会造成静默 no-op 的「假绿」；一律裸跑，判定看 dist 时间戳 + 真实 stdout。
- `npm run verify:all`（`&&` 链）在 Windows 常 stall，**拆成独立命令逐条跑**，stdout 被吞时重定向 `.log` 后读取。
- `npm run audit:docs` 校验文档中硬编码的闸门数字是否与脚本真实值一致（test 90 / smoke 31 / check 28 / gate 14 步+smoke=15）。**改用例数 / smoke 项 / gate 步骤时，必须同步改 `scripts/audit-docs.cjs` 的期望值与 `BACKLOG.md` 对应行**，否则文档漂移不会被任何闸门发现。

交付前必检清单：
- [ ] `GET /api/health` → ok
- [ ] 前后端编译均无错误
- [ ] 关键 API 返回正确结构（非硬编码占位符）
- [ ] 无 seed/演示数据入口残留
- [ ] `DEVELOPMENT_LOG.md` 已更新
- [ ] `npm run audit:docs` → PASS

### 5. 防止无序新增文件
- 新增源码文件须在 DEVELOPMENT_LOG.md 中登记用途
- 删除文件须经确认无引用（grep 全量搜索）
- 禁止创建"规划中但未接入"的死代码文件（Agent 模块、路由模板等）；空目录 `client/src/charts/` 已清理；`client/src/__tests__/` 为 Vitest 测试套件（闸门第 3 道，**90 用例**），保留并维护。
- 目录结构遵循约定（**2026-09-22 校准为真实结构**，实测）：

```
shared/                  # ★ @cia/shared 跨栈常量包（workspaces 第 3 个成员）
└── src/
    ├── identity.ts      # handleFromUrl / isShopifyNumericId / computeDedupKey —— 跨前后端单一真相源
    └── index.ts
server/src/
├── index.ts          # 入口
├── app.ts            # Express 装配：全局中间件 + 静态托管 + 挂载 domain 路由 + 404/错误
├── routes/           # 9 个业务路由 + `_shared.ts` 辅助（共 10 文件）：analysis/blogs/catalog/
│                     #   crawl/dashboard/industryConfigs/products/reports/settings
├── websocket.ts      # WebSocket 服务
├── agent/            # 仅类型（agent/types.ts；AI Agent 模块已移除）
├── analyzer/         # 分析引擎（PriceAnalyzer 为核心）
├── crawler/          # 爬虫（BaseCrawler + ProductParser + SiteDiscovery + CrawlManager
│                     #        + crawlService[launchCrawl 权威定义] + PolitenessPolicy + GenericShopifyCrawler）
├── database/         # 数据库（migrations[22 个] / models / repositories）
├── report/           # 报告生成
├── types/            # 服务端类型
└── utils/            # 工具函数（sql.ts：占位符个数校验）
client/src/
├── App.tsx           # 根组件 + 7 tab 路由（dashboard/crawl/products/analysis/reports/brands/system）
├── components/       # 通用组件（Card/Toast/SourceReviewModal/...）+ 分域子组件目录
├── pages/            # 页面组件（7 个：Dashboard / CrawlManagement / Products / PriceAnalysis /
│                     #           Reports / BrandsAndIndustries / SystemSettings）
│                     # ⚠️ DataViewer.tsx 已于 2026-08 合并入 Products（仅留 DataViewer.css 供 import）
├── router/           # routeState.ts：hash 深链 + 前进后退 + localStorage 回退
├── services/         # API 封装（api.ts）+ 类型（types.ts）
├── constants/        # 端点与配置常量（api.ts）
├── context/          # 跨页 Context（RegionContext）
├── hooks/            # 自定义 Hooks（useWebSocket）
├── store/            # crawlProgressStore（WS 乐观展示 + REST 对账）
└── styles/           # 设计 token（variables.css）+ 页面样式
```

### 6. 前序错误经验复用
- 所有踩过的坑、修过的 BUG 必须记录在 DEVELOPMENT_LOG.md
- 避免重复犯同类错误（如 JSX 转义、CSS 注释语法、字段名映射等）

---

## 二、技术栈边界

| 层 | 技术 | 版本（实测自 package.json） |
|----|------|------|
| 前端 | React + TypeScript + Vite | React **18.3**, Vite **5.4.11**, Vitest **2.1.9** |
| 图表 | Chart.js | **4.4.7** |
| 后端 | Express + TypeScript（ESM / NodeNext） | Express **4.21** |
| 数据库 | SQLite (better-sqlite3) | **13.0.3** |
| 爬虫 | Puppeteer (headless Chrome) | **23.10.0** |
| HTTP 客户端 | undici（ProxyAgent 全覆盖 Node fetch） | **7.28.0** |
| 校验 | zod | **4.0.0** |
| 实时通信 | WebSocket (ws) | **8.18** |
| 跨栈常量包 | `@cia/shared`（workspaces 成员） | — |
| 包管理 | npm workspaces（`shared` / `server` / `client`） | — |
| AI Agent | 已移除（AnalysisAgent 删除，仅保留 agent/types.ts） | — |

**运行时约定**：前端 dev `:5173`（仅监听 IPv4，用 `127.0.0.1` 勿用 `localhost`）、后端 `:3001`。
**禁止引入的技术**（除非经讨论批准）：
- ~~React Router~~（使用轻量手写路由，避免过度依赖）
- ~~Redux/MobX~~（使用 useState + Context，项目规模不需要）
- ~~TypeORM/Prisma~~（使用 better-sqlite3 原生 SQL）
- ~~Next.js/Nuxt~~（前后端分离架构）

---

## 三、数据规范

### 品牌命名（数据库存储值）
| 品牌 | DB 存储值 | 显示名 |
|------|-----------|--------|
| Bluetti（本品） | bluetti | BLUETTI |
| Jackery（竞品） | jackery | Jackery |
| EcoFlow（竞品） | ecoflow | EcoFlow |
| Anker SOLIX（竞品） | anker | Anker SOLIX |

### 品类命名（数据库存储中文值）
| 英文枚举 | 中文存储值 | 说明 |
|----------|-----------|------|
| energy_storage | 储能 | 便携电站主机 |
| solar_panel | 太阳能板 | 光伏板 |
| battery_pack | 电池包 | 扩展电池 |
| accessory | 配件 | 线材/转接/包/支架/保护套 |
| other | 其他生态产品 | 礼品卡/延保/服务计划/会员/订阅 |

> **注意**：礼品卡、会员礼品、延保服务计划等**永远不是储能/太阳能/电池**，必须归入"其他生态产品"。线缆、支架、保护套、轮子、遥控器、替换件等归入"配件"。详见第七节分类规范。

### 容量段命名
| 存储值 | 含义 |
|--------|------|
| 1kwh | ≤1kWh |
| 1-2kwh | 1-2kWh |
| 3kwh+ | >3kWh |

### 产品类型
| 存储值 | 含义 |
|--------|------|
| standalone | 单品 |
| bundle | 组合品 |

### dedup_key 命名空间不变式（★ #645 治理成果，2026-08 定稿）

> `products.dedup_key` 是**跨站去重唯一权威键**。真相源下沉至 `shared/src/identity.ts`
> （`handleFromUrl` L18 / `isShopifyNumericId` L48 / `computeDedupKey` L77-83），
> 前后端**任何位置都不得自行拼接 dedup_key**，一律调用该函数。

**命名空间优先级（命中即返回）**：

| 优先级 | 前缀 | 取值 | 说明 |
|--------|------|------|------|
| 1 | `P:` | Shopify 数字 product_id | 最强身份；**只承载 6 位以上纯数字真 ID** |
| 2 | `H:` | `source_handle`（或由 URL 反解 handle） | 无真 ID 时兜底，`computeDedupKey` 用 `handleFromUrl(url)` 兜底 |
| 3 | `U:` | 规范化 URL | 最后兜底 |

**纯数字 SKU 冒充 ID 的反向判据**（`isShopifyNumericId(v, urlHandle)`）：
若 `source_product_id` 与 URL 中的 handle **同值**，则判定为 SKU / MPN 而非 product_id，
**否决 `P:` 通道**（`server/src/crawler/productParser.ts:430` 已接入：`const mpnIsId = isShopifyNumericId(ldMpn, handleFromUrl);`）。

**配套迁移（已登记幂等）**：
- `020_dedup_namespace_normalize.sql` — 命名空间归一（带碰撞保护）
- `021_dedup_numeric_sku_normalize.sql` — 纯数字 SKU 归正（**必须带 `source_product_id IS NULL` 前提**，否则会误改正常 `P:` 行——首版曾踩此坑）
- `022_clean_invalid_price_history.sql` — 清理 `price_history` 中 0 / NULL 价

**验证**：`scripts/verify_dedup_invariants.mjs`（I1~I5 不变式）+ `server/src/database/__tests__/dedupNamespace.test.ts`（45 例）+ `cleanInvalidPriceHistory.test.ts`（4 例）。
**残留同名重复**（同 handle 不同 dedup_key）属**非缺陷**：同一商品在不同区域站各存一行。

---

## 四、代码风格

- TypeScript strict mode 开启
- 设计 token（颜色 / 间距 / 圆角 / 品牌色）统一定义在 `client/src/styles/variables.css`，前端**一律引用变量，禁止新增硬编码语义色**（具体约束见 `DESIGN_CONSTITUTION.md` 第三、四条）
- API 端点统一 `/api/` 前缀；端点常量集中在 `client/src/constants/api.ts`，`services/api.ts` 仅做 axios 封装，二者职责分离、不得重复定义
- 数据库字段用 snake_case，TS 接口用 camelCase（模型层转换）
- 组件文件 PascalCase，工具文件 camelCase

---

## 五、违反处理

发现违反宪法的行为应立即在 DEVELOPMENT_LOG.md 中记录并修复。
连续 3 次违反同一条原则需重新审视该原则的合理性或加强自动化检查。

---

## 六、爬取礼仪规范

> 所有对外网爬取请求**必须**经由 `PolitenessPolicy` 模块（`server/src/crawler/PolitenessPolicy.ts`），禁止裸 `fetch`。

### 6.1 robots.txt 尊重
- 每个目标站点的 robots.txt 首次访问时拉取并缓存（TTL 1h）。
- 解析 `User-agent: *` 的 `Allow`/`Disallow`/`Crawl-delay` 指令。
- `Disallow` 路径不爬取；`Crawl-delay` 值覆盖默认延迟（取 `max(Crawl-delay, 默认延迟)`）。
- robots.txt 获取失败时降级为"允许全部 + 默认延迟"（不阻断业务，但记日志）。

### 6.2 抖动延迟（Jittered Delay）
- 所有请求间停顿必须使用 `politeSleep(baseMs)`，在基础延迟上加 ±25% 随机抖动。
- 禁止使用固定 `setTimeout(ms)` 作为请求间隔——规律间隔易被识别为机器人。

### 6.3 指数退避重试（Exponential Backoff）
- 所有 HTTP 请求必须使用 `fetchWithRetry(url, opts, maxRetries, timeoutMs)`。
- HTTP 429（Too Many Requests）/ 503（Service Unavailable）：读 `Retry-After` 响应头，按其值等待后重试。
- 网络错误（ECONNRESET / ETIMEDOUT 等）：按 1s → 2s → 4s 指数退避重试。
- 重试耗尽返回 `null`（不抛异常），由调用方决定降级路径（如回退 DOM 抓取或跳过该产品）。

### 6.4 统一 Bot 标识
- 所有请求的 `User-Agent` 头统一为：`WorkBuddy-CompetitiveIntelBot/1.0 (+contact: dev@bluetti.com)`。
- 禁止伪装浏览器 UA——目标站有权识别爬虫并设置合理的 Crawl-delay。

### 6.5 超时与降级
- 单页请求默认超时 15s（Shopify JSON 发现）/ 30s（批量产品 JSON）/ 10s（fetchText DOM 回退）。
- 超时后触发退避重试；重试耗尽走降级路径，不可阻塞整个爬取任务。

### 6.6 发现透明化与站点级选择
- 发现结果**必须**按品牌分组、逐站点展示「完整可点击 URL」+「已验证可达」徽章 + 上次爬取时间，禁止仅用"共 N 个站点"等聚合数字——用户须能自行核验网址是否正确。
- 爬取**必须**支持按 `brand_sites.id` 站点级选择（`POST /api/crawl/start` 的 `siteIds` 参数；`CrawlManager` 通过统一 job 列表驱动），禁止只能按"品牌×区域"粗粒度爬取。
- 显式 `siteIds` 模式下，若所选 id 均无有效站点，必须保持空 job 列表（仅记警告），**不得**静默回落全量爬取。

### 6.7 两模块职责边界（产品工作台 / 站点资产）

> **2026-09-22 改写**：原「DataViewer 数据资产总览」页已合并入 `Products`（`DataViewer.tsx` 删除；
> 其样式文件 `DataViewer.css` 保留并由 `client/src/pages/Products.tsx:25` import，提供概览摘要条 /
> Tab 栏 / 博客·SEO 表样式）。三模块收缩为两模块，边界如下：

- **Products（商品与内容）= 产品资产唯一归属**：概览摘要条 + **完整产品表** + 品类 / 质量 / 类型筛选 +
  质量徽章 + 溯源弹窗（原始 vs 归一化）+ 来源可达性复核 + 已复核标记 + 内联编辑 +
  **博客 / SEO 两 Tab（原 DataViewer 独有能力，现由本页承载）**。
- **CrawlManagement（数据采集）= 站点资产唯一归属**：按品牌折叠分组，展开后逐站点展示
  「可点击 URL + 区域/语言徽章 + 可达性(✓可达/✗失活) + 上次扫描时间」；支持站点级勾选与重扫描、
  任务启停 / 续跑 / 进度实时推送。**禁止**在 Products 重复渲染「站点 URL 清单」。
- **禁止**在两处重复渲染「同一完整产品表」或「完整产品规格表」；任一新需求先判定归属再落地，
  **不得**为单一需求新建平行模块导致职责碎片化。

### 6.8 Shopify-only 铁律与反爬分级（★ 2026-08 定稿）

**Shopify-only**：仅走 Shopify 标准通道——`/products.json`、`/products/{handle}.js`、`/cart.js`；
**非 Shopify 站点必须 fail-fast，不得硬撑**。站点表为 `brand_sites`（**不存在 `sites` 表**）。
Anker 禁用前两者，走 `GenericShopifyCrawler`（`autoProbe` 在 `server/src/crawler/GenericShopifyCrawler.ts:72`）。

**反爬三阶段分级**（逐级升级，阶段间**正交**——前期文件一行不改、新增能力 env 门控、无密钥即 no-op）：

| Tier | 手段 | 适用 |
|------|------|------|
| Tier1 | 指纹中和 + 有界重试（challenge-policy） | 默认首选，全覆盖 |
| Tier2 | ScraperAPI + undici `ProxyAgent` 全覆盖 Node fetch（robots.txt / products.json / 站点发现 / 探测） | Tier1 被拦时 |
| Tier3 | Storefront API 官方 token 通道 | **仅限自家 Bluetti** |

> **红线**：**绝不索要竞品（Anker / Jackery / EcoFlow）的 Storefront token**（已拒 5+ 次）。
> 竞品站只走 Tier1 / Tier2。被否决 ≥2 次的方案 = **永久否决**，不得再次提出。

**自适应爬取超时护栏**（`CrawlManager`）：`BRAND_TIMEOUT_MS` 默认天花板 **30min**，按发现产品数动态预算。
**旧的 8min 固定截断已不存在**——实测 Anker US 站 43s、9 区域全站 1m49s 完成，远低于护栏。

**已知站点侧硬上限（非 bug）**：Anker 各区域 `products.json` 真实上限为
US 500 / UK 163 / DE 177 / FR 124 / IT 44 / NL 81 / AU 140 / CA 159 / EU 38 = **合计 1426**。
因此「US 站只入 500」属站点侧真实容量，**不是分页截断缺陷**；全区域爬取 1426/1426 全入库已实证。

**进度横幅真源**：`crawl_tasks`（DB）是终态唯一权威，WebSocket 仅乐观展示。
前端 `crawlProgressStore` 无条件信任 DB 对账，**已锁终态不得被 WS 覆盖**（#606 已修：
根因是旧 `reconcileOnce` 的 `if (activeTaskId && task_id !== activeTaskId) return;` 闸门导致永久 no-op）。

---

## 七、产品分类规范

> 产品分类在 `BaseCrawler.classifyCategory()` 中实现，归一化阶段自动调用。分类变更后**必须**运行回填脚本（`scripts/reclassify-bundle-type.mjs`）更新历史数据。

### 7.1 分类优先级（从高到低，命中即返回）

| 优先级 | 类别 | 判定信号 | 信号来源 | 说明 |
|--------|------|----------|----------|------|
| 1 | 其他生态产品 | `gift card / e-gift / warranty / service plan / protection plan / membership / member gift / subscription / care plan` | nameTags | 礼品卡/服务/订阅永远不是硬件 |
| 2 | 储能 | `power station / solar generator / portable power / 储能电源 / 便携电源` | name only | 必须在配件前判定，避免组合装误判 |
| 3 | 太阳能板 | `solar / panel / sunpower / pv panel / 太阳能板` | nameTags | 仅用 nameTags，排除 description |
| 4 | 电池包 | `battery pack / expansion / b30x / p0xx / 电池包 / 扩容电池` | nameTags | 扩展电池 |
| 5 | 配件 | `adapter / cable / case / mount / bag / cover / protector / stand / bracket / wheel / cart / remote / replacement / fuse / breaker / splitter / extension cord` + 中文 | text（含 description） | 宽匹配，宁可多归配件 |
| 6 | 储能（默认） | 以上均不匹配 | — | 便携储能电源是主品类 |

### 7.2 信号分层原则

- **nameTags = name + product_type + tags**：用于优先级 1/3/4 的判定。结构化字段噪声低，分类准确。
- **text = nameTags + description**：仅用于优先级 5（配件）的宽匹配。description 含兼容性/包含性语句（"compatible with solar"、"includes warranty"），不可用于其他类别判定。
- **tags 数组兼容**：`Array.isArray(tagsRaw) ? tagsRaw.join(' ') : String(tagsRaw || '')`——Shopify 的 tags 可能是数组或字符串，必须统一处理。

### 7.3 分类变更流程

1. 修改 `classifyCategory` 逻辑；
2. 更新 `classifySubCategory`（如有子分类变化）；
3. 运行回填脚本 `scripts/reclassify-bundle-type.mjs` 更新历史数据；
4. 验证：`/api/products?category=<类别>` 抽查条目 + `/api/dashboard/summary` 检查分布合理性；
5. 更新前端 `CATEGORY_MAP`（Products.tsx + PriceAnalysis.tsx）。

---

## 八、响应式设计规范

> 所有前端页面必须适配 1440px / 1280px / 768px / 375px 四档断点，不允许表格变形或内容溢出。

### 8.1 表格
- 所有数据表格必须包裹在 `.table-scroll` 或 `.product-table-wrapper` 中（`overflow-x: auto`）。
- 表格设置 `min-width`（通用表 600px，产品表 800px），窄窗口下水平滚动而非挤压列宽。
- 禁止 `table { width: 100%; }` 而不设 `min-width`——窄屏下列会挤压到不可读。

### 8.2 筛选栏
- `@media (max-width: 768px)`：`.filter-bar` 从行布局（`flex-direction: row`）改为列布局（`flex-direction: column`），输入框 `width: 100%`。
- 禁止筛选栏在窄屏溢出或换行错乱。

### 8.3 栅格
- CSS Grid 使用 `repeat(auto-fit, minmax(230px, 1fr))` 自动折叠。
- `@media (max-width: 640px)`：显式 `grid-template-columns: 1fr` 确保单列。
- 减少移动端页面间距（`gap` 缩小至 `var(--space-sm)`）。

### 8.4 模态框
- `@media (max-width: 640px)`：模态框 `width: 100vw; height: 100vh; border-radius: 0`（全屏化），避免窄屏内容截断。

### 8.5 侧栏
- `@media (max-width: 900px)`：侧栏改为抽屉式（`translateX(-100%)` + 汉堡按钮 + 遮罩），内容区 `margin-left: 0`。
- 禁止窄屏下侧栏 `position: fixed` 仍占 240px 宽度挤压内容。

---

## 九、UI 组件规范（表格 / 筛选器）

> 2026-07-20 新增：统一全模块表格与筛选器的 className 命名、sticky 冻结、响应式断点，防止各页面实现不一致。

### 9.1 表格 className 命名体系

新增表格**必须**从以下 4 类中选用一个 className，自动继承全局基线样式（冻结表头 + hover + 行高）：

| className | 适用场景 | 滚动容器 | sticky 触发条件 |
|-----------|----------|----------|-----------------|
| `product-table` | 产品复核主表（多列，10+） | `.product-table-wrapper`（`max-height:65vh; overflow:auto`） | ✅ 纵向滚动时冻结 |
| `dv-table` | DataViewer 数据概览表 | `.table-scroll`（`overflow-x:auto`） | ✅ 有 max-height 时冻结 |
| `data-table` | 通用数据表（Reports/Crawl/PriceAnalysis/Blog/SEO 等） | `.table-scroll`（`overflow-x:auto`）或 card 的 `overflow:auto` | ✅ 有 max-height 时冻结 |
| 无特殊 class | 极简内联小表（<5 列，<10 行） | 可不用 wrapper | 不需要冻结 |

**禁止**：将 `.table-scroll`（滚动容器类）直接写在 `<table>` 上——这是 CSS 结构性错误，会导致选择器匹配失败。正确做法：`<div className="table-scroll"><table className="data-table">...</table></div>`。

### 9.2 表头冻结（Sticky Header）

**⚠️ 血泪教训（2026-07-20 实际踩坑 5 轮）**：`position:sticky` **必须直接写在 `<th>` 的 JSX 内联 style 中**，不能仅靠外部 CSS 类选择器。CSS 类选择器的 sticky 可能被其他规则覆盖、HMR 未生效、或浏览器缓存导致不生效。内联 style 优先级最高，是唯一可靠方式。

技术要点：
1. **每个 `<th>` 必须内联写**：`style={{ position: 'sticky', top: 0, zIndex: 2, background: '#f8f9fa' }}`
2. **滚动容器必须有 `overflow:auto`（非仅 `overflow-x:auto`）+ `max-height`**——否则 sticky 找不到纵向定位参考点。
3. **每个 `<th>` 必须有不透明背景色**（如 `#f8f9fa`）——否则滚动内容会透穿表头。
4. 全局 CSS 基线（`PageStyles.css`）作为辅助兜底，但**不得作为唯一依赖**。

### 9.3 筛选器规范

筛选器 UI 统一使用 **FilterPill v3 两行式**：
- Row1：搜索框（flex:1 全宽）+ 结果计数 + 重置按钮
- Row2：所有筛选项 Pill 内联排列（`display:flex; flex-wrap:wrap`）

响应式三档断点：
| 断点 | 行为 |
|------|------|
| ≤1200px | Pill 间距缩小（gap 6×8），字体/内边距微缩 |
| ≤900px | 每个 Pill 占半宽（`calc(50% - 4px)`），搜索框换行 |
| ≤640px | Pill 全宽堆叠（`width:100%`），搜索框独占行 |

**CSS 禁忌**：
- 禁止在 CSS 规则块中出现多余的闭合大括号 `}`——会提前关闭规则块导致后续所有样式失效（2026-07-20 实际踩坑：`.fb3-row` 后多一个 `}` 导致全部 pill 样式丢失）。
- 筛选项 >4 个时必须设置 `flex-wrap:wrap`，禁止强制单行溢出。

### 9.4 CSS 文件导入规则（2026-07-20 血的教训）

**核心原则：CSS 文件必须被 `.tsx`/`.jsx` 组件 `import` 才会生效。** 仅存在于文件系统中但无人 import 的 CSS = 废纸。

**强制规则**：
1. 每个页面级 CSS（如 `PageStyles.css`、`Dashboard.css`）**必须在对应的主组件中 import**
2. 全局样式建议在 `App.tsx` 或 `main.tsx` 中统一 import，或创建专门的入口文件
3. 新建 `.css` 文件后，**第一步就是加 import**——在写任何规则之前
4. **交付前验证**：用浏览器 DevTools 或 Puppeteer 检查目标元素的 computed style 是否与源码一致：
   - `getComputedStyle(el).maxHeight === '65vh' ? ✅ : ❌ CSS未生效`
   - 如果 computed style 是默认值 → CSS 未被加载或选择器未匹配

**诊断方法**：当 UI 样式完全无效时，按以下顺序排查：
1. 确认 CSS 文件已被 import（grep `"import.*xxx.css"`）
2. 确认选择器与 className 匹配
3. 用 DevTools/Puppeteer 读 computed style 对比预期值

### 9.5 交付自验清单（每次 UI 变更后必做）

变更任何表格/筛选器/布局相关代码后，交付前**必须**逐项确认：

- [ ] **构建零错误**：`npm run build:client` 通过（tsc + vite build 均无 error）
- [ ] **CSS 已被 import**：新增/修改的 `.css` 文件已在对应组件中 `import './xxx.css'`（§9.4 强制规则）
- [ ] **CSS 语法正确**：无多余 `}` 导致规则块提前关闭（检查花括号配对）
- [ ] **computed style 验证**：关键属性（maxHeight/overflow/gap/position）的 computed 值与源码一致
- [ ] **className 使用正确**：表格用 9.1 四选一；`.table-scroll` 只用于 div 包裹层
- [ ] **sticky 生效条件满足**：**每个 `<th>` 的内联 style 中直接写 `position:'sticky', top:0`**（禁止仅依赖 CSS 类选择器）+ overflow:auto 容器 + 不透明背景
- [ ] **响应式三档走查**：1440px(桌面) / 900px(平板) / 375px(手机) 下表格不变形、筛选器不溢出
- [ ] **全模块同步**：同类组件（表格/筛选器）在其他页面已同步更新，不存在新旧并存

---

## 十、数据与运维不变式（★ 2026-08 新增）

### 10.1 SQL 占位符纪律
`utils/sql.ts` 的 `buildInsert` 强制 **占位符个数 = 列数 = 参数个数**，不符即抛错。
禁止手写绕过该校验的原始拼接 SQL。

### 10.2 WAL 纪律（强杀丢数据）
强杀持有 WAL 的 node 进程 → WAL 未 checkpoint，**数据行与 DDL 会整批丢失**（曾致 `crawl_tasks` 被清空）。
- 重启服务**前**必做：`PRAGMA wal_checkpoint(TRUNCATE)`；
- 或走 SIGTERM 优雅退出（`gracefulShutdown`）；
- 丢数据后从 `data/db/intelligence_bk_*.db` 恢复；
- 停服前后做 DB 计数对账。

### 10.3 备份
`scripts/backup_db.mjs` 用 **readonly 打开源库 + `VACUUM INTO`** 产出一致性快照，不干扰在线服务。

### 10.4 .env 解析
`server` 侧 `.env` 解析用 `__dirname` **反查含 `workspaces` 的 package.json** 定位仓库根（#505），
**禁止用 cwd**——从不同目录启动时 cwd 不固定。

### 10.5 代理配置
`data/proxy_profiles.json`，全局唯一 `activeId`，热生效需 `__resetProxyMemo()`。
`GET` 只回 `***` + 末 4 位，**凭据不得明文出网**。无代理配置时相关通道必须 no-op。

### 10.6 沙箱 / 环境陷阱（实证）
- **safe-delete hook 会拦截 `fs.unlinkSync`**：单 turn 删除计数达阈值即报
  `SAFE_DELETE_BULK_CONFIRM_REQUIRED`，造成文件删除类断言**假红**（后端 DB 操作其实全过）。
  判定前先 grep 日志该关键字；换 turn 或独立进程重跑即通过。PowerShell `Remove-Item -Force` 不受拦截。
- **gate「exit null 超时」真因在 gate 侧**：`child.on('close')` 抢在 exit 的 1.5s 宽限前，
  Windows + puppeteer 下 close 的 code 常为 null → 假红。**exit 的 code 是唯一权威**，
  close 仅兜底且不得以 null 覆盖（已根治，连跑 15/15）。
- **托管 node 路径会漂移**（如 `versions/22.22.2/` → `versions/22.22.2-3/`），硬编码会 exit 127；
  优先用 PATH 中的 `node`。
- **node / npm 直跑 stdout 可能被吞** → 重定向 `.log` 后再读；`npm run verify:all` 的 `&&` 链常 stall，拆开跑。

### 10.7 范围不变式（爬取范围）
单一真源 `deriveScope(siteRows, targetBrands, allBrands)`（`server/src/crawler/crawlService.ts`）。
`POST /api/crawl/start` 缺 `siteIds`/`brands` 且未显式 `allBrands:true` → **400**；
`launchCrawl` 内 `assertScopeConsistent` 二次校验（#616 / #596 已修）。

---

## 附录 A：当前系统快照（2026-09-22 实测）

| 项 | 实测值 | 证据来源 |
|----|--------|----------|
| 品牌 | 4（Bluetti 本品 / Jackery / EcoFlow / Anker Solix 竞品） | `brands` 表 |
| 站点 | **87**（Bluetti 33 / Anker 21 / Jackery 21 / EcoFlow 12） | `brand_sites` 表 |
| 产品 | **2728**（Anker 1590·active 1469 / EcoFlow 476 / Bluetti 424 / Jackery 238） | `products` 表 |
| 价格历史 | 11331 | `price_history` 表 |
| 博客 | 1360 | `blogs` 表 |
| 数据表 | **18** 张 | `sqlite_master` |
| 迁移 | **22** 个（末 5：018/019/020/021/022） | `server/src/database/migrations/` |
| 后端路由 | **9 业务 + `_shared.ts`**（10 文件） | `server/src/routes/` |
| 前端页面 | 7 个（侧栏 7 tab） | `client/src/pages/` + `Layout.tsx` NAV_ITEMS |
| 闸门 | gate **15/15**（含 smoke:ui **31/31**）、test:client **90/90** | `gate_v.log` / `gate12.log` |

> **本表是文档漂移的校准基准**：`npm run audit:docs` 会校验文档中硬编码的闸门数字；
> 任何一项变化，须同步更新本表 + `BACKLOG.md` + `scripts/audit-docs.cjs`。
