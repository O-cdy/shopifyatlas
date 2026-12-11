# 新工程师接手认知成本审查报告

> 审查日期：2026-11-30 | 视角：能力很强、零项目背景的工程师首次接手
> 方法：全量源码结构盘点 + 关键路径源码 grep 实证；每条结论附文件:行号
> 规模：后端 ~9,700 行 TS / 前端 ~7,750 行 TS/TSX / 22 个 DB 迁移 / 331 处 `#NNN` 历史 issue 引用

---

## 〇之三、第一性原理根治（2026-11-30 最终）

前面「〇」和「〇之二」把根因归到"多处表达/循环依赖"——那是**表象**。再往下追一层：

> **真正根因：`brands` 表缺少"稳定标识符（key/slug）"这一等字段。**

- 实证：`brands` 表只有 `name`（可改名），没有 key；前端 `BRAND_SEED.ts:19` 却早有 `key: string // 稳定 slug`——架构层承认 key 是品牌固有属性，却没落到数据模型。
- 后果：3 套静态映射（CANON / KNOWN_BRAND_KEYS / getBrandDisplayName 内联表）都是**在代码里模拟一个本该是 DB 字段的东西**。改名漂移、新品牌失效、映射重复，全是这一个缺失的下游症状。
- 早期的 A/B/C 三版方案（档案：`docs/archive/BRAND_IDENTITY_PLANS.md`）都是在模拟层打转——它们讨论"如何动态化静态映射"，而根治是**让 key 成为 DB 字段，映射直接读表**。

**已根治**（迁移 023 + 5 处代码改动）：
1. `migrations/023_brand_stable_key.sql`：brands 加 `brand_key` 列 + 回填 4 品牌 + 唯一索引。
2. `services/brandKeys.ts`：归一化改为读 `brand_key`（带缓存 + `invalidateBrandIdentity()`），静态 CANON 降级为 fallback。
3. `BrandRepository`：create 生成 key；create/update/delete 后失效缓存 → 改名即时生效。
4. `CrawlManager`：删 `KNOWN_BRAND_KEYS` + `getBrandDisplayName` 内联表，改走 brandKeys 单源。
5. `sql-verify.ts`：守卫扩展（禁止静态映射复活 + 校验迁移 023 存在）。
6. 新增 `brandIdentity.test.ts` 5 例锁死"改名后 key 稳定、展示名更新"。

**验证**：build:server/client exit 0；client 111/111；server **127/127**（后续新增可售状态 5 例 + 容量千分位 14 例 + 同币种可比价 4 例 + 产品区域归属 6 例 + 站点接入 5 例 + 代理挑战降级 1 例 + 主机熔断与请求预算 8 例 + 发现链路条件缓存 9 例 + 共享令牌桶 3 例 + 数据验证状态 4 例 + 运行时出口 5 例 + 日志 URL 脱敏 4 例）；gate 16/16（含 smoke 38/38）；迁移 023 在活库实测回填正确；audit:docs PASS。数字 53→58→63→76→80→86→87→92→93→101→113→122→126→127 已同步 BACKLOG 两处。

---

## 〇、根因修复记录（2026-11-30 · 第一阶段，后被「〇之三」深化）

对 7 个热点做第一性原理归约，共同根因是：

> **同一事实被允许多处表达，靠"注释 + 纪律"而非"结构"强制一致。**

最典型的结构性根源是**品牌身份的循环依赖**：归一化符号（`CANON`/`toExecBrandKey`/`dispName`）定义在 `crawler/crawlService.ts`，运行期真源（`brands` 表）在 `services/brandKeys.ts`，两文件互相 import——谁也不彻底拥有"品牌身份"这个概念，于是每个新场景（配色、种子、fallback）都在旁边再复制一份，注释里反复写"单一真源"却越写越多。

**已修复**：
1. 三个归一化符号移入 `services/brandKeys.ts`，成为品牌身份唯一模块；`crawlService.ts` 改为单向依赖 + re-export 垫片（外部调用方零改动）。
2. `scripts/sql-verify.ts` 新增「品牌身份单源闸门」：断言符号只在 brandKeys 定义、且无反向 import，防止复发。

**验证实证**：`build:server` exit 0；`server` 单测 127/127（当前全量）；`gate` 16/16（含 smoke:ui 38/38）；运行时 `toExecBrandKey('Anker Solix')=anker`、`dispName('anker')=Anker Solix` 行为不变；源码 grep 无反向依赖。

---

## 〇之二、二阶 / 三阶影响推演（2026-11-30 追加）

直接效果（编译与闸门全绿）只是表层。以下按影响层级推演，**含对既存问题的最新发现**——这些不是本次改动引入的，但被它改变或暴露。

### 二阶影响

| # | 维度 | 推演 | 实证 | 结论 |
|---|---|---|---|---|
| 1 | **其它模块** | 品牌归一化符号被 7 个模块消费（PriceAnalyzer / CrawlManager / crawlService / reportService / routes/crawl / types / brandKeys）。行为零变化，但一旦语义漂移会同时污染**爬取→分析→报告**三条链路 | grep 影响面 7 文件；运行时 `m.toExecBrandKey === bk.toExecBrandKey` 为 true | ✅ 本次无破坏；⚠️ 影响面大，后续改动需全套闸门 |
| 2 | **用户行为** | 品牌名可编辑（`BrandRepository.update:69` 接受 `name`），但 `CANON` 静态硬编码 4 品牌。重命名后 `toExecBrandKey` 查不到 → 执行键漂移 | 实测：`'Anker SOLIX 2026'`→`'anker solix 2026'`；`' Bluetti '`→`' bluetti '`（带空格）；新品牌→小写原名 | 🔴 **既存 bug**，本次归位把矛盾从"两模块都不拥有"变成"一模块内部自相矛盾"，更显眼但未加重 |
| 3 | **系统复杂度** | re-export 垫片让 `routes/crawl.ts` 仍从 `crawlService` 取品牌符号；追踪时要跳一次才到 `brandKeys` | 垫片是同一函数对象（`===` true），无行为差异 | ⚠️ 用"一个间接层"换"零行为变化"，是取舍不是纯收益 |
| 4 | **数字单点原则** | 新守卫给 `sql-verify.ts` 加了 2 个 check（14→16） | `audit-docs.cjs` 锁的是 91/38/29/14（test:client / smoke / check 点 / gate 步数），不含 sql-verify 内部 check 数 | ✅ 未破坏，gate 仍 15 步 |
| 5 | **长期维护** | 新守卫只断言"符号定义位置 + 无反向 import"，**不校验 CANON 与 brands 表一致性** | 守卫正则经真假样本验证有效，但只覆盖结构 | ⚠️ 可能造成"单源已达成"的**虚假安全感** |

### 三阶影响（最重要）

**发现第 4 套品牌映射 —— 守卫盲区。**

`CrawlManager.ts:29-38` 有 `KNOWN_BRAND_KEYS` + `normalizeBrandKey()`，与 `CANON`/`toExecBrandKey` 语义高度重叠（同样把 `Anker Solix`→`anker`、大小写归一）。它是**爬取执行链的核心归一化**，被 6 处调用（品牌任务构建、动态展示名映射、站点反查品牌）。

- 我的新守卫 `sql-verify.ts` 只检查 3 个符号（`CANON`/`toExecBrandKey`/`dispName`），**对 `KNOWN_BRAND_KEYS`/`normalizeBrandKey` 覆盖为 0**（grep 实证）。
- 后果：守卫通过 ≠ 品牌身份真单源。爬取执行时用的仍是另一套映射，两套若漂移（如重命名品牌），`deriveScope` 算出的执行键和 CrawlManager 实际使用的键可能不一致。
- 差异点：`normalizeBrandKey` 有 `trim()`、`toExecBrandKey` 没有——这恰好能解释二阶#2 里 `' Bluetti '` 的漂移。

**结论**：本次修复完成了"循环依赖消除"，但**没有完成"品牌身份真正单源"**。诚实的定位是：从"两个模块互相依赖、谁都不拥有概念"改善为"主模块拥有概念，但执行链仍有一套并行映射"。

### 未采取的动作及理由

我没有在这一轮继续合并第 4 套映射，因为：
1. 用户本轮要求是**推演影响**，不是继续改；
2. `CrawlManager` 是爬取核心，连续改动 + 守卫调整会放大回归风险；
3. 合并前需要先决定语义：是让 `CANON` 动态从 `brands` 表构建（解决重命名 bug），还是保留静态并禁止品牌改名（产品约束）——这是产品决策，不该由代码推导代劳。

### 建议的下一步（按优先级）

| 优先级 | 动作 | 解决 |
|---|---|---|
| P0 | 决定品牌重命名策略：动态 CANON（从 brands 表派生）vs 禁止改名 | 二阶#2 的真实 bug |
| P1 | 把 `normalizeBrandKey` 收拢到 `brandKeys.ts`，删除 `KNOWN_BRAND_KEYS`；更新守卫覆盖第 4 套符号 | 三阶守卫盲区 |
| P2 | 把 `routes/crawl.ts` 的品牌 import 改直接从 `brandKeys` 取，移除垫片 | 二阶#3 间接层（待所有调用方迁移后）|
| P3 | 修正 BACKLOG K-6「三品牌停留 08-31」的既存文档漂移（实测 10-21 已刷新）| 文档/现实漂移 |

---

## 一、总体判断

**好消息**：分层骨架是清晰的——路由（薄）→ Repository/Service → DB，前端 page → hook → component，目录按领域组织。一个强工程师 3-5 天能跑通主链路。

**坏消息**：真正的认知成本不在骨架，而在**三类隐性知识**：
1. **同一概念的多处真相源**（品牌身份 5 处定义、品牌键 4 套命名）
2. **嵌在注释里的历史决策**（331 处 issue 编号，读逻辑要先考古）
3. **默认关闭的完整子系统**（看不出哪些代码在活跃路径上）

这些不是"文档没写好"的问题，是**代码结构本身要求读者持有大量上下文**。下面按认知成本从高到低列出热点 + 简化方案。

---

## 二、认知成本热点（按严重度排序）

### 热点 1：品牌身份有 5 处真相源 —— 最高优先级 🔴

| 位置 | 内容 | 证据 |
|---|---|---|
| DB `brands` 表 | 身份真源（id/name/is_competitor） | `brandKeys.ts:29` 查询 |
| `server/crawler/types.ts:16` | `DEFAULT_BRAND_KEYS = ['bluetti','jackery','ecoflow','anker']` | fallback 种子 |
| `server/crawler/crawlService.ts:23` | `CANON` 小写键→展示名映射 | 展示用 |
| `client/constants/brandSeed.ts:26` | `BRAND_SEED`（镜像 brands 表）+ brandId 写死 1/2/3/4 | 身份种子 |
| `client/utils/brandColors.ts:24` | `BRAND_PRIMARY_ID = 1`、`BRAND_BLUE`、`BRAND_COLORS` 数组 | 本品判定+配色 |

**接手者困惑**：改一个品牌名/加一个品牌，到底改哪几处？`is_competitor` 在 DB、seed、fallback 里各有一份，改一处必漂移。前端 20 个文件硬编码品牌字面量（`grep -li bluetti\|jackery\|ecoflow\|anker client/src` = 20 文件）。

**简化方案**：
- **一步收敛**：`brands` 表为唯一身份源；服务端删除 `CANON` / `DEFAULT_BRAND_KEYS`（仅保留一个 fallback 常量并注明"仅测试库用"），统一走 `getRuntimeBrandPairs()`。
- **前端运行时化**：`GET /api/brands` 已在（`api.ts`），启动时拉取一次写进 `BrandProvider`，删除 `BRAND_SEED` 的 id/isCompetitor 字段；配色可按 key 查表独立于身份。
- **单测守卫**：加一条断言「源码中不得出现品牌字面量数组」的 CI 检查（复用现有 `verify:sql` 裸 SQL 闸门范式）。

---

### 热点 2：文件/类/概念三层命名错位 🟠

| 现象 | 证据 | 接手者代价 |
|---|---|---|
| 文件 `CrawlManager.ts` 导出类 `CrawlManager` | `CrawlManager.ts:54` `export class CrawlManager`；`crawlService.ts:187`、`routes/crawl.ts:340` 动态 import 都要写错位名字 | grep 类名找不到文件，grep 文件名找不到类 |
| `deriveScope` / `CrawlManager.execute` / `launchCrawl` 三层编排 | `crawlService.ts:65/157`、`CrawlManager.ts:54` | 想知道"范围从哪来"要在三个文件间跳 |
| `brandKeys.ts` 依赖 `crawlService.ts`（services→crawler 反向） | `brandKeys.ts:20` `import ... from '../crawler/crawlService.js'` | 层次关系与目录语义相反 |

**简化方案**：
- 重命名类为 `CrawlManager`（与文件一致），全局 grep 替换约 6 处引用——**低风险、高收益，建议立即做**。
- 把 `CANON` / `toExecBrandKey` / `dispName` 从 `crawlService.ts` 移到 `services/brandKeys.ts`，消除 services→crawler 反向依赖。

---

### 热点 3：331 处 issue 编号考古注释 🟠

`grep -rn "#[0-9]\{3\}" server/src client/src` = **331 处**。典型形态：

```
// #604：默认空数组 —— 此前默认 ['bluetti',...] 4 品牌全勾是 product bug...
// P0（#632）：产品稳定身份键，与迁移 018/020 的 dedup_key 公式一致。
// 【关键修复 #578·还原态】用 evaluateHandle 取 ... 反例（旧实现）：...
```

**接手者困惑**：每个决策都绑定一个看不到的 issue 上下文；注释解释"为什么不是旧写法"比解释"现在做什么"多。分不清哪些是活约束、哪些是历史废案。

**简化方案**：
- **不删**，但建立 `DECISIONS.md`（或复用现有宪法文档）索引：每个编号一行「问题→决策→活约束」，代码注释只留 `见 DECISIONS.md #NNN`。
- 注释规范：第一句必须是"这段代码做什么"，历史考古放第二段并折叠。

---

### 热点 4：默认关闭的完整子系统 🟠

`HTML_FALLBACK_ENABLED`（`siteStrategy.ts:20`，仅当 env 值为 `'true'` 时开启；`.env` 未配置此项 = 默认 off）背后是：迁移 017 + 缓存表 + `htmlExtract.ts` + 4 个 matcher + `BaseCrawler.ts:534/590` 三处分支 + `GenericShopifyCrawler.ts:95` 提示。

**接手者困惑**：这套代码到底跑不跑？为什么写了这么完整却默认关？和 Shopify-only 铁律什么关系？

**简化方案**：
- 在 README 增加「功能开关矩阵」表：`HTML_FALLBACK_ENABLED` / `CRAWL_PROXY_AUTO_DIRECT` / 等，每个标注「默认状态 / 作用 / 开启条件 / 负责人」。
- 长期：若 3 个月不启用，删除整套代码+迁移017 或移到 `experimental/` 目录，避免与活跃路径混淆。

---

### 热点 5：前端巨型 Controller hook 🟠

`useCrawlController.ts` **646 行、46 个 React hooks 调用（17 useState）**，一手包办：任务列表/分页/错误、站点发现、启动-恢复-取消、任务 CRUD、范围选择、进度。注释自称"从 752 行巨容器抽离"——等于把巨组件搬进 hook，视图壳是薄了，逻辑仍是单块。

同类：`useProductsController.ts` 480 行（11 useState）。

**接手者困惑**：改"取消按钮"要在这 646 行里找哪段？hook 返回值十余个，页面 props 层层透传。

**简化方案**：
- 按业务域拆 `useCrawlTasks` / `useCrawlDiscovery` / `useCrawlLifecycle`，各自管理自己的 state，hook 间通过 `crawlProgressStore` 共享活跃任务状态。
- 这不是"再抽一层"，而是按现有 `crawlProgressStore` 的模式继续领域化——已有成功范式可复用。

---

### 热点 6：dedup 命名空间隐式契约 ✅ 已证伪（2026-11-30 复核撤回）

**更正**：本条初版列为 🔴 是错误结论。实证复核显示 dedup 判定**已是单一真相源**：
`shared/src/identity.ts` 的 `computeDedupKey()` / `isShopifyNumericId()` / `handleFromUrl()` 被
`ProductRepository.ts:23`、`productParser.ts:21`、`dedupNamespace.test.ts:15` 全部 import，无重复实现。
前缀语义（`P:`/`H:`/`U:`）也集中在 `shared/src/identity.ts` 的文件头注释里。

**保留的建议**：仍值得写一份 `docs/DATA_IDENTITY.md`，把 dedup 公式 + 941 脏行来龙去脉从源码注释提升为独立文档——但这是"文档增强"，不是"代码重复"问题，优先级降为 🟡。

---

### 热点 7：配置与常量的隐性重复 🟡

| 现象 | 证据 |
|---|---|
| `CRAWL_CONCURRENCY` 优先 / `CRAWL_MAX_CONCURRENT` 兜底双键 | `BaseCrawler.ts:494-497`、`CrawlManager.ts:594-597`；`.env:21` 只有后者 |
| `CRAWL_DELAY_MS` 默认值三处不一 | `PolitenessPolicy.ts:380` 默认 3000、`BaseCrawler.ts:98` 默认 3000、`GenericShopifyCrawler.ts:66` 默认 **3500** |
| 品牌色硬编码副本 | `PriceCharts.tsx:20,28`、`PriceTrendChart.tsx:44,81`、`PriceAnalysis.tsx:23,213,254` 各写 `#00A0E9`/`#dc2626`/`#16a34a` |

**简化方案**：env 键单源（启动时归一化一次）；默认延迟常量提到 shared；颜色统一从 `BRAND_CONFIG` 与语义色变量取。

---

## 三、简化行动计划（按投入产出比排序）

| 优先级 | 动作 | 预估 | 风险 | 收益 |
|---|---|---|---|---|
| **P0** | 类重命名 `CrawlManager`→`CrawlManager` | 30min | 低（纯重命名+grep 验证）| 消除最高频的 grep 错位 |
| **P0** | 写 `docs/DATA_IDENTITY.md`（dedup/品牌/站点语义） | 1h | 无 | 直击接手者最痛的隐式知识 |
| **P1** | 功能开关矩阵文档 + 实验代码隔离/删除 | 2h | 低 | 明确活跃路径 |
| **P1** | 品牌键/色值收敛到单源 + CI 守卫 | 半天 | 中（触碰多文件，需跑全闸门）| 消除 5 处漂移面 |
| **P2** | `useCrawlController` 按域拆 3 个 hook | 1-2 天 | 中（前端回归风险，需 smoke:ui）| 降低单文件认知负荷 |
| **P2** | 注释法典化（DECISIONS.md 索引） | 1 天 | 无 | 331 处考古转为可查索引 |

---

## 四、可暂不动的部分（避免过度重构）

- **Repository 层**：`ProductRepository.ts` 641 行虽大，但职责内聚（CRUD+upsert+变体委托），拆分收益低。
- **两个价格图组件**：SVG 对比图 vs Chart.js 趋势图，职责不同，不应合并；只需收敛其中的颜色/品牌键常量。
- **22 个迁移**：历史不可改，保持原样。

---

## 五、给接手者的 30 分钟上手路径（建议写成 README 顶部）

1. 读 `PROJECT_CONSTITUTION.md`（铁律：Shopify-only、dedup 不变式、范围单一真源）
2. 读本文档热点 1/6（品牌与数据身份，最容易踩坑）
3. 跑 `npm run build:server && npm run gate` 看闸门
4. 沿 `routes/crawl.ts /start` → `crawlService.launchCrawl` → `CrawlManager.execute` 追一次完整爬取
5. 沿 `hooks/useCrawlController` → `components/crawl/*` 追一次 UI 交互

---

## 六、2026-11-30 收束后复核（当前结论）

### 6.1 规模实测

| 模块 | 文件 | 源码行（含测试） |
|---|---:|---:|
| `server/src` | 76 | 14,610 |
| `client/src` | 84 | 15,140 |
| `shared/src` | 6 | 500 |
| 合计 | **166** | **30,250** |

体量本身不是问题；认知成本集中在「同一概念有多处表达」与「文件体积超过单屏可推理范围」。

### 6.2 本轮已消除的认知热点

| 热点 | 处理 | 实证 |
|---|---|---|
| `CrawlerManager.ts` 文件名与 `CrawlManager` 类名错位 | 文件改名 `CrawlManager.ts`；3 处运行时 import + `sql-verify.ts` 路径 + 现行文档同步；旧 dist 产物清除 | 全仓（排除归档/记忆）grep `CrawlerManager` = 0；build/test/gate 全绿 |
| 哨兵价阈值在两处各写一份 | 提到 `shared/src/domain-constants.ts#MAX_REAL_PRODUCT_PRICE`，分析器与看板仓库共用 | `PriceAnalyzer` / `DashboardRepository` grep 均引用同一常量 |
| 审计文档 8 份互相引用、口径冲突 | 收敛为 `DATA_QUALITY_CANON.md` 单一真相源；旧稿移入 `docs/archive/` | 主文档索引已改为 16 份 + 归档说明 |
| 冒烟依赖历史数据，清库后必红 | smoke 自造 1 条最小产品夹具，finally 删除 | 空库状态下 `smoke:ui` 38/38、`gate` 15/15 |
| UI 出现「P4 / F2(#349) / 自动推断 vs 手工」开发术语 | 改为用户语言「系统推断 / 人工确认」；代码注释去阶段号 | `Dashboard.tsx` / `BrandsAndIndustries.tsx` / `IndustryConfigModal.tsx` / `industryConfigService.ts` |

### 6.3 仍存热点与简化方案（按 ROI 排序）

| 排序 | 热点 | 实证 | 简化方案 |
|---|---|---|---|
| 1 | 329 处 `#NNN` 考古注释 | 全仓 grep | **不做批量删除**（会丢历史因果）。新注释只写行为，issue 编号只在 `DEVELOPMENT_LOG.md` 按日期归档；随文件改动顺手清理 |
| 2 | `ContentDiscovery.ts` 836 行 / `BaseCrawler.ts` 787 行 / `CrawlManager.ts` 783 行 | 行数统计 | 三文件分别对应「发现 / 抽取 / 编排」，已是正确切分；下一步只把 `CrawlManager` 内部 `buildJobs` 与 `execute` 分拆为 `CrawlScopeBuilder` + `CrawlExecutor`，不改行为 |
| 3 | `useCrawlController.ts` 647 行 | 行数统计 | 按 start / progress / cancel 三件事拆 hook；进度权威已在 `crawlProgressStore`（DB 唯一真源），拆分零语义风险 |
| 4 | `ProductRepository.ts` 642 行 + `routes/products.ts` 624 行 | 行数统计 | facade 已收口，继续按「读列表 / 写编辑」二分为两个文件，路由只编排 |
| 5 | crawl 四层同名近似（`crawl.ts` 路由 / `crawlService.ts` 启动编排 / `CrawlManager.ts` 执行 / `CrawlProgress.tsx` 展示） | 文件清单 | 不改命名（各有清晰职责），在 `ARCHITECTURE.md` 加一页「一次爬取经过谁」调用链图即可降低理解成本 |

### 6.4 本轮验收

`build:server` exit 0 · `build:client` exit 0 · `test:client` 111/111 · `test:server` 127/127 · `smoke:ui` 38/38 · `gate` 16/16 · `audit:docs` PASS。历史业务数据仍为 0（品牌/站点/行业配置保留），备份在 `data/db/intelligence_bk_preclean_2026-11-30T11-12-26.db`。
