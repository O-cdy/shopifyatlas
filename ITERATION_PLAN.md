# ShopifyAtlas 产品迭代计划 v1.0

> 基于 2026-10-21 项目现状全量盘查，衔接 PRD 0.4.3「P4 路线图」与 BACKLOG 台账。
> 产出日期：2026-10-21 | 状态：待用户审阅确认

---

## 一、现状总览（一句话）

**数据层与 API 层已齐备（price_history 13,242 条 + variant_price_history 27,149 条，后端 2 条时序端点完整），但前端零消费，分析引擎不用时序数据，用户无法查看任何产品的价格趋势。**

---

## 二、现有能力盘点

| 模块 | 已具备 | 缺口 |
|---|---|---|
| **数据采集** | Shopify 全品牌爬取（Bluetti/Jackery/EcoFlow/Anker），站点树持久化，WS 实时进度，任务生命周期管理（CRUD/重跑/取消/批量删），代理多配置切换，反爬三级（Tier1 指纹/Tier2 ScraperAPI/Tier3 Storefront API 仅本品） | ① 无自动定时爬取调度（需手动启动）；② 数据新鲜度不均（Bluetti 10-20 刷新，其余停在 08-31）；③ 站点发现告警无模态确认；④ 爬取范围与类型横幅已修（上次会话）但待下次实跑验证 |
| **产品管理** | 分页列表、品牌分组、多维筛选（brand/category/type/region/quality）+ 分面预显、内联编辑、溯源弹窗、变体 CRUD、批量删除、CSV/JSON 导出 | ① 产品手动创建后端已有前端无 UI；② 同源 IndustryConfigModal 双份重复；③ 产品详情弹窗无价格趋势 Tab |
| **价格分析** | PriceAnalyzer.generatePriceMatrix() 维度 4×3×2=24 细分市场品牌价格对比，SVG 图表，分析结果持久化 | ① **分析引擎完全不用 price_history 时序数据**，仅取 products.price 当前快照；② 分析手动创建后端已有前端无 UI；③ 无单品趋势图/多品对比/监测告警 |
| **仪表盘** | KPI 统计、品类分布、数据质量、每日快照 + 日/周环比、WS 实时对账 | ① 无价格异常检测（$10M 异常价、零价）；② 无数据新鲜度一览（各品牌最后爬取时间可视化） |
| **报告中心** | MD/HTML/PDF 格式生成、列表/预览/下载/批量删 | ① 分页 pageSize 写死 50；② PDF 降级 HTML 无明确用户告知；③ 报告无价格趋势章节 |
| **博客管理** | 分页列表、双视图（列表/卡片）、月份折叠、筛选/编辑/批量删 | 无显著缺口 |
| **系统设置** | 代理多配置（CRUD+激活）、品牌 CRUD、行业配置推断 | ① 代理不可达自动降级已修（10-20）待持续性验证；② 无爬取调度配置 UI |

---

## 三、关键缺口诊断

### 缺口 1：价格趋势可视化（P0 — 用户核心诉求）

**症状**：已爬取 6 个月数据（最早记录 2026-04），`price_history` 13,242 条、`variant_price_history` 27,149 条，但用户**找不到任何入口**查看某个品的价格变化。

**根因**（三层）：

| 层 | 现状 | 缺失 |
|---|---|---|
| 后端 API | `GET /products/:id/price-history` 已实现（`routes/products.ts:289-312`） | 无 |
| 前端 api.ts | `services/api.ts` 无 `getPriceHistory()` 封装 | 整个调用链不存在 |
| 前端 UI | 无任何价格趋势图组件 | 用户无可见入口 |

**额外根因**：`PriceAnalyzer.generatePriceMatrix()` 仅从 `products.price` 取当前快照，完全不使用 `price_history` 表——分析引擎的核心输入是「当下价格」，而非「价格变化趋势」。

### 缺口 2：自动爬取调度（P1 — 数据新鲜度保障）

**症状**：Jackery / EcoFlow / Anker 数据停在 2026-08-31，仅 Bluetti 在 2026-10-20 手动刷新过。

**根因**：系统没有定时自动爬取能力。N9/N10 cron 只做快照写入和僵尸回收，不触发爬取。`CRAWL_AUTO_SCHEDULE` 类 env 不存在。

### 缺口 3：分析引擎不使用时间序列（P1 — 分析深度缺失）

**症状**：价格分析报告显示的「价格对比」是各品牌当前快照的静态对比，无法回答「某品 6 个月内涨了多少」「竞品调价频率」「本品 vs 竞品价格走势」。

**根因**：`PriceAnalyzer.getPriceMatrix()` → `getAllProductsWithBrand()` 只查 `products` 表，SQL 为 `SELECT p.*, b.name as brand_name FROM products p JOIN brands b ...`。分析矩阵的 `brandPrices` 完全来自 `products.price` 列。

### 缺口 4：前端不消费已有 API（P1 — 资源浪费）

| 已有后端端点 | 前端消费 |
|---|---|
| `GET /products/:id/price-history` | ❌ 无 |
| `GET /products/:id/variants/:vid/price-history` | ❌ 无 |
| `POST /api/products`（手动创建） | ❌ 无 |
| `POST /api/analysis`（手动创建分析） | ❌ 无 |
| `POST /api/reports`（手动创建报告） | ❌ 无 |
| `GET /api/dashboard/snapshots`（历史环比） | ✅ Dashboard 使用 |
| `GET /api/dashboard/deltas`（日/周环比） | ✅ Dashboard 使用 |

### 缺口 5：P4 路线图未落地（PRD 0.4.3）

原始 PRD 定义的 P4「产品化」包含：更名 + 监测 + watchlist + 导出，**至今零落地**。当前项目仍以代号「ShopifyAtlas」运行，无监测/watchlist 功能。

---

## 四、迭代路线图

### 总览

```
S1（短期·1-2 周）        S2（中期·2-4 周）         S3（长期·1-2 月）
┌─────────────────┐  ┌──────────────────────┐  ┌────────────────────────┐
│ P0 价格趋势可视  │  │ P1 分析引擎升级      │  │ P2 自动调度+监测       │
│ · 单品趋势图    │  │ · 时序数据入分析     │  │ · 定时爬取 cron        │
│ · 前端 API 接通 │  │ · 多品对比图         │  │ · 价格异动告警         │
│ · 产品详情加 Tab│  │ · 竞品调价频率       │  │ · Watchlist 关注清单   │
│                 │  │ · 分析报告含趋势     │  │ · 数据新鲜度仪表盘     │
└─────────────────┘  └──────────────────────┘  └────────────────────────┘
         │                      │                        │
         ▼                      ▼                        ▼
   修复数据新鲜度         补齐前端 CRUD UI         更名+产品化收尾
   Jackery/EcoFlow/       POST products/analysis    PRD P4 全面落地
   Anker 重新爬取         /reports 前端入口
```

---

### S1：价格趋势可视化（短期，1-2 周）

#### S1.1 前端价格趋势组件（P0·核心）

**范围**：
- 新建 `client/src/components/products/PriceTrendChart.tsx`（Chart.js 折线图，复用已有 Chart.js 4.4.7 依赖）
- 在 `VariantsModal.tsx`（产品详情弹窗）新增「价格趋势」Tab
- 图表规格：X 轴 = crawledAt 日期，Y 轴 = price（¥），单产品线+多变体线叠加，涨红跌绿（A 股惯例）

**后端改动**：无（API 已完备）

**前端改动**：
| 文件 | 改动类型 | 说明 |
|---|---|---|
| `client/src/services/api.ts` | +2 函数 | `getProductPriceHistory(id)` / `getVariantPriceHistory(productId, variantId)` |
| `client/src/components/products/PriceTrendChart.tsx` | **新建** | Chart.js Line 组件，支持产品级+变体级双模式 |
| `client/src/components/products/VariantsModal.tsx` | 修改 | 新增「价格趋势」Tab，内嵌 PriceTrendChart |
| `client/src/__tests__/priceHistory.test.ts` | 已有（需确认可跑） | 已有 priceHistory 相关测试文件 |

**复杂度**：中低。后端 0 改动，前端新建 1 个图表组件 + 弹窗加 Tab + api.ts 加 2 个函数。

#### S1.2 数据新鲜度修复（P1·运营）

**范围**：
- 手动触发 Jackery / EcoFlow / Anker 三品牌 US 区域全量爬取
- 恢复后验证数据一致性（DB 计数对账）

**改动**：无代码改动（运营操作）

**风险**：代理不可达时自动降级直连（K-8 已修），但需注意反爬拦截

#### S1.3 确认上次修复（P2·验证）

**范围**：
- 下次爬取完成后验证「爬取范围与类型」横幅显示真实产品数（上次会话修复三层数据丢失）
- 验证 EcoFlow 站点显示名为「美国站」而非「全球站」（上次会话修复 `inferSiteDisplayName`）

**改动**：无（验证性任务）

---

### S2：分析引擎升级 + CRUD UI 补齐（中期，2-4 周）

#### S2.1 分析引擎接入时序数据（P1·核心）

**范围**：
- `PriceAnalyzer` 新增 `generatePriceTrendMatrix()` 方法：取 `price_history` 计算各品类×品牌价格趋势（中位数/均值/变化率）
- 后端新增 `GET /api/analysis/trends` 端点
- 前端 `PriceAnalysis.tsx` 新增「趋势对比」视图（多品牌折线叠加）

**后端改动**：
| 文件 | 改动类型 | 说明 |
|---|---|---|
| `server/src/analyzer/PriceAnalyzer.ts` | +1 方法 | `generatePriceTrendMatrix(days?)` 读 price_history 聚合趋势 |
| `server/src/routes/analysis.ts` | +1 端点 | `GET /trends?category=&brands=&days=90` |

**前端改动**：
| 文件 | 改动类型 | 说明 |
|---|---|---|
| `client/src/services/api.ts` | +1 函数 | `getAnalysisTrends(params)` |
| `client/src/pages/PriceAnalysis.tsx` | 修改 | 新增「趋势对比」Tab |
| `client/src/components/analysis/TrendComparison.tsx` | **新建** | 多品牌价格趋势叠加折线图 |

**复杂度**：中。需理解现有 `PriceAnalyzer` 的 `groupByDimensions` 聚合逻辑，扩展为支持时间维度。

#### S2.2 多品价格对比图（P1·辅助）

**范围**：
- 在 Products 页支持「多选产品 → 价格趋势对比」（复用 S1.1 图表组件，加品牌色区分）
- 最多选 5 个产品（防图表过密）

**前端改动**：
| 文件 | 改动类型 | 说明 |
|---|---|---|
| `client/src/components/products/ProductTable.tsx` | 修改 | 行复选框 + 对比按钮 |
| `client/src/components/products/ComparePriceModal.tsx` | **新建** | 多品价格折线叠加图 |

**复杂度**：中低。核心复用 S1.1 的 PriceTrendChart，批量调用已有 API。

#### S2.3 补齐前端 CRUD UI（P2·既有资源兑现）

**范围**：
- Products 页：新增「手动创建产品」按钮 → ProductCreateModal（已有一个版本，需确认）
- Analysis 页：新增「手动创建分析」入口
- Reports 页：报告分页统一 Pagination 组件

**改动**：

| 缺口 | 后端 | 前端 |
|---|---|---|
| 产品手动创建 | `POST /api/products` **已有** | ProductCreateModal 已有 `/components/products/ProductCreateModal.tsx`，需确认入口是否暴露 |
| 分析手动创建 | `POST /api/analysis` **已有** | AnalysisCreateModal 已有 `/components/analysis/AnalysisCreateModal.tsx`，需确认入口是否暴露 |
| 报告分页 | 无改动 | Pagination 组件替换硬编码 pageSize=50 |

**复杂度**：低。所有后端端点已存在，仅补齐前端 UI 入口。需 grep 确认已有 Modal 的调用链状态。

#### S2.4 价格异常检测（P2·数据质量）

**范围**：
- `PriceAnalyzer` 新增 `detectAnomalies()`：检测 $10M 异常价、零价、价格突变（本次 vs 上次变化 >50%）
- 分析报告中新增「异常价格」章节
- Dashboard 数据质量卡片加「异常价格」计数

**复杂度**：中低。纯后端逻辑 + 分析报告模板改动。

---

### S3：自动调度 + 监测 + 产品化（长期，1-2 月）

#### S3.1 定时爬取调度（P1·自动化）

**范围**：
- 新增 `CRAWL_SCHEDULE_CRON` env（如 `0 2 * * *` = 每日凌晨 2 点）
- `server/src/index.ts` 新增 cron 调度器：按配置品牌/区域自动触发全量爬取
- 系统设置页新增「爬取调度配置」UI（频率/品牌/区域）

**后端改动**：
| 文件 | 改动类型 | 说明 |
|---|---|---|
| `server/src/index.ts` | +cron | `node-cron` 解析 `CRAWL_SCHEDULE_CRON`，触发 `launchCrawl` |
| `server/src/routes/settings.ts` | +端点 | `GET/PUT /api/settings/crawl-schedule` |

**前端改动**：
| 文件 | 改动类型 | 说明 |
|---|---|---|
| `client/src/components/settings/CrawlScheduleCard.tsx` | **新建** | 频率/品牌/区域选择 |

**复杂度**：中。需新增 `node-cron` 依赖，实现幂等保护（上一轮未完成则不启动新一轮）。

#### S3.2 价格异动监测 + Watchlist（P2·P4 路线图核心）

**范围**：
- 用户可标记产品到「Watchlist 关注清单」
- 每次爬取完成后自动对比 Watchlist 产品价格变化
- 价格变化 > 阈值（可配置，默认 10%）→ 在 Dashboard 显示告警
- DB 新增 `watchlist` 表（product_id + threshold + last_price + last_checked_at）

**后端改动**：
| 文件 | 改动类型 | 说明 |
|---|---|---|
| `server/src/database/migrations/023_watchlist.ts` | **新建** | `watchlist` 表 |
| `server/src/database/repositories/WatchlistRepository.ts` | **新建** | CRUD |
| `server/src/routes/products.ts` | +端点 | `POST /:id/watch` / `DELETE /:id/watch` |
| `server/src/routes/dashboard.ts` | +端点 | `GET /api/dashboard/price-alerts` |
| `server/src/services/postCrawlPipeline.ts` | +步骤 | 爬取完成后扫描 watchlist 价格变化 |

**前端改动**：
| 文件 | 改动类型 | 说明 |
|---|---|---|
| `client/src/components/products/WatchlistToggle.tsx` | **新建** | 收藏/取消关注按钮 |
| `client/src/pages/Dashboard.tsx` | 修改 | 价格异动告警卡片 |
| `client/src/components/dashboard/PriceAlertCard.tsx` | **新建** | 异动列表（产品名/品牌/旧价→新价/变化%/时间） |

**复杂度**：中高。涉及新表、新 Repository、爬取流水线扩展、Dashboard 新卡片。

#### S3.3 数据新鲜度仪表盘（P2·运维可见性）

**范围**：
- Dashboard 新增「数据新鲜度」卡片：四品牌最后爬取时间 + 距今天数
- 超过 7 天标黄、超过 30 天标红
- 点击可快捷启动对应品牌爬取

**后端改动**：`GET /api/dashboard/summary` **已有 `recentTasks`**，可复用。

**前端改动**：Dashboard 新增卡片组件。

**复杂度**：低。

#### S3.4 项目更名 + P4 收尾（P3·产品化）

**范围**：
- 品牌名确定（如「竞品雷达」「PwrIntel」等，待用户决定）
- 前端标题/logo/SEO 替换
- 代码包名 `@cia/*` 已就绪（`competitive-intelligence-agent`）
- 导出功能增强：CSV 含价格历史列

**复杂度**：低。主力为文案/配置替换。

---

## 五、与 BACKLOG / PRD 的对齐

| 迭代项 | BACKLOG 关联 | PRD 关联 |
|---|---|---|
| S1.1 价格趋势组件 | **新增**（此前未挂账） | 填补 5.4「价格分析」缺口③：分析引擎不使用时序数据 |
| S1.2 数据新鲜度修复 | K-6（Jackery/EcoFlow/Anker 停在 08-31） | — |
| S1.3 上次修复验证 | — | 0.3 交付闸门纪律（不可退化） |
| S2.1 分析引擎接时序 | **新增** | 5.4 缺口 + PRD 0.4.3 P4 「监测」 |
| S2.2 多品对比 | **新增** | 5.4 无此功能 |
| S2.3 补齐 CRUD UI | D-7（其余 CRUD 大铺开） | 5.3/5.4/5.5 缺口①② |
| S2.4 价格异常检测 | **新增** | — |
| S3.1 定时爬取调度 | **新增** | — |
| S3.2 Watchlist 监测 | **新增**（P4 路线图核心） | 0.4.3 P4「监测+watchlist+导出」 |
| S3.3 数据新鲜度仪表盘 | K-6 根治方案 | — |
| S3.4 更名 + 导出 | **新增** | 0.4.3 P4「更名+导出」 |

> **不予移入本轮的项目**（维持 BACKLOG defer 判断）：
> - D-1~D-9（低 ROI 解耦/单测补全/smoke 进 CI）
> - K-2~K-5/K-7~K-9（非阻塞已知挂账）
>
> **移入 S2.3 的条件**：D-7（其余前端 CRUD）的 ROI 因「后端端点已有、仅缺前端入口」而升高——工作量低、用户可见收益高，可从 defer 移入本轮。

---

## 六、交付闸门（不可退化）

每阶段完成须过：
1. `build:server` ✅
2. `build:client` ✅
3. `test:client` 90/90（用例数可增但不可减）
4. `gate` 15/15（含 smoke:ui 31/31）
5. `verify:all` 全绿

新增 UI 组件须过 PRD 0.4.1 七条准入清单（卡片内边距/间距 token/语义色/异步 toast/数据真实/三态齐/模态 ESC+遮罩）。

---

## 七、推荐启动顺序

```
Round 1: S1.1 价格趋势组件（用户当前最痛，后端零改动，最快见效果）
    ↓
Round 2: S1.2 数据新鲜度修复（运营操作，约 30min）+ S1.3 上次修复验证
    ↓
Round 3: S2.1 分析引擎接入时序（深化分析价值）
    ↓
Round 4: S2.2 多品对比 + S2.4 价格异常检测
    ↓
Round 5: S2.3 补齐前端 CRUD UI（既有资源兑现）
    ↓
Round 6: S3.1 定时爬取调度（自动化关键一步）
    ↓
Round 7: S3.2 Watchlist 监测 + S3.3 数据新鲜度仪表盘
    ↓
Round 8: S3.4 项目更名 + P4 收尾
```

---

> **本文档为 v1.0 初版**，待用户审阅确认后进入首轮实施。每轮产出独立 review 报告 + risk scan + next step，遵循项目分阶段复盘机制。