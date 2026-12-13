# PROJECT_IA_FINAL_DESIGN.md

> 项目信息架构最终方案 —— Scope-First Adaptive Workspace（作用域优先的自适应工作区）
> 状态：**S1 已落地** · 2026-12-13（设计定稿，落地按 S1–S5 分阶段推进）
> 前置：用户对齐 4 项偏好（混合分层 / 智能落点 / URL 寻址 / 单项目渐进隐藏）+ 3 条领域约束（品牌多对多 / 行业模板禁项目内覆盖 / 单项目主品牌唯一）

---

## 0. 为什么是这一版（过滤结论）

三版候选的分歧只有一件事：**「项目」在数据层是什么**。

| 候选 | 淘汰/吸收 | 理由 |
|---|---|---|
| A 真工作区（独立数据域） | 淘汰其强隔离，吸收其边界感 | 与「品牌跨项目多对多」根本冲突：数据行只有一份，物理隔离语义不干净；6 路由散点改造违背合理解耦 |
| C 渐进成熟（双态 UI） | 淘汰其独立终态，吸收其单项目极简 | 双态长期维护是负担；但「单项目自动极简」思路正确，降级为布局层的一个模式 |
| **B 保存的视角** | **保留为语义内核** | 与品牌多对多天然一致；作用域可收口到单一解析层；概念自洽、成本集中 |

**最终方案 = B 的语义内核 + A 的边界强度（用 scope 声明做实）+ C 的双态（作为布局层能力）。** 不再是三选一，是融合后的第四版。

### 跨领域标杆映射（借机制，不抄形态）

| 标杆 | 借用机制 | 落到本产品 |
|---|---|---|
| Figma | 共享 Library + 文件边界 | 品牌/产品全局共享，项目只定义视图 |
| Grafana | Dashboard = 保存的查询，Datasource 共享 | 项目 = scope 视图，数据底座共享 |
| Supabase | RLS 自动注入每条查询 | QueryScope 强制注入所有读接口 |
| VS Code | 扩展注册表 | IndustryAdapter 注册表，热插拔 |
| Linear | 单 workspace 默认、界面自适应 | 单项目极简态自动切换 |
| GitHub | URL 一等公民 | `?p=<slug>` 可寻址 |

---

## 1. 六层解耦架构

依赖**自上而下单向**，每层只认下一层的契约，可独立替换。

```
L6 布局自适应层   单项目极简 · 多项目完整 · 自动切换        [项目感知]
L5 维度驱动组件层  表格/图表/筛选由配置渲染，零行业硬编码      [项目感知]
L4 状态与寻址层   URL ?p=slug · Context 单例 · 持久化回退     [项目感知]
L3 作用域解析层   QueryScope 单一真相源 · 所有读接口强制经过   [项目感知]
─────────────────────────────────────────────────────────
L2 行业热插拔层   IndustryAdapter 注册表 · 新增行业零改核心   [共享]
L1 共享数据底座   品牌·产品·站点·行业模板（跨项目复用）        [共享]
```

---

## 2. 各层核心契约

### L1 共享数据底座（已有，不重构）
- `brands` / `products` / `brand_sites` / `industry_configs` 保持全局共享。
- 品牌多对多通过 `project_brands` 表达，产品通过 `brand_id ∈ 项目品牌集` 间接归属——**不新增 `products.project_id`**，避免归属语义分裂。

### L2 行业热插拔层（新增 `industry/adapterRegistry`）
把现有 `industry_configs` 的 JSON 字段升级为**适配器对象**，作为行业能力的唯一注册点。

```ts
interface IndustryAdapter {
  key: string;                    // 'portable_power' | 'keychron'
  displayName: string;
  dimensions: DimensionDef[];     // 数值/枚举维度（容量、功率、轴体、配列…）
  filterFields: FilterDef[];      // 筛选器定义
  qualityRules: QualityRule[];    // 数据质量判据（缺容量 → 缺轴体）
  chartPresets: ChartPreset[];    // 图表维度组合
  primaryMetric: string;          // 主排序指标
}
// 注册表：registerAdapter(adapter) / getAdapter(key) / listAdapters()
```

**热插拔承诺**：新增行业 = 写一个 adapter 对象 + 注册一行，`L3–L6` 零改动。首版注册 `portable_power`（从 013 迁移的配置转化）+ `keychron`（键盘），验证零改核心跑通筛选+分析。

### L3 作用域解析层（新增，核心改造）
所有读接口的**唯一**作用域入口，杜绝「6 个页面各自拼 WHERE」的漂移。

```ts
interface ProjectScope {
  projectId: number;
  brandIds: number[];             // 来自 project_brands
  industryKey: string;
  adapter: IndustryAdapter;       // 由 L2 解析
}
// resolveScope(projectId | slug): ProjectScope   —— 唯一真相源
```

- 路由层禁止直接写 `project_id = ?`，一律 `const scope = resolveScope(req.p)` 后把 `scope.brandIds` / `scope.adapter` 注入 Repository / 分析 / 报告。
- 「假层级」在此根治：切项目后所有端点拿到不同 `brandIds` 与不同 `adapter`。

### L4 状态与寻址层（改造现有 ProjectContext）
- `?p=<slug>` 为项目一等寻址；无 `p` 时读 localStorage `ci:activeProjectId` 作默认，再回退第一个项目。
- 切项目 = 一次导航（`history` 可后退、链接可分享、多标签不串），沿用 Context 单例铁律。
- 沿用已落地的 `projectScope.ts` 纯函数做 id 解析。

### L5 维度驱动组件层（改造现有筛选/表格/图表组件）
- `ProductFilters` / `ProductTable` / 图表不再硬编码「容量/功率」，改接 `scope.adapter.dimensions`。
- 组件只认 `DimensionDef`（key/label/type/unit），不知道"容量"是什么——这是组件化与解耦的关键。
- 现有 `ProductFilters` 已部分动态化（dynFilter），在其特征上收口到 adapter，而非另起炉灶。

### L6 布局自适应层（新增 `useProjectLayoutMode`）
```ts
type LayoutMode = 'minimal' | 'full';
// minimal：恰好 1 个激活项目 → 静态项目名 + 醒目新建入口 + 上下文头退化
// full：≥2 个激活项目 → 切换器 + 项目内动态导航 + 项目概览页
```
- 激活定义：项目有 ≥1 品牌绑定且 ≥1 条数据。
- 单项目态消除当前「同一信息重复 3 次」的浪费（走查实证：侧栏 eyebrow + 顶栏标题 + 上下文头）。

---

## 3. 智能落点规则（你选择的方案）

| 场景 | 落点 | 依据 |
|---|---|---|
| 目标项目 adapter.key == 当前 | 保留当前 tab | 同构，视图可复用 |
| adapter.key 不同但有数据 | 保留 tab，动态重渲染维度 | B 的视图共享优势，无需回概览 |
| 目标项目无数据（空项目） | 项目概览/引导页 | 避免展示空表误导 |

---

## 4. 自适应布局（响应式）

- **宽度自适应**：沿用现有 `useIsMobile` + `--sidebar-width` token；full 态切换器在窄屏收为图标、抽屉内展开。
- **数据自适应**：LayoutMode 由「激活项目数」驱动，与屏幕宽度正交——窄屏单项目仍极简、宽屏多项目仍完整。
- **主题自适应**：所有新组件用 `--paper-*` / `--viz-series-*` token，随明暗主题换肤（沿用 DESIGN_CONSTITUTION）。

---

## 5. 新人接手指南（一页纸）

1. 加行业 → L2 写 adapter + 注册，其余层不动。
2. 加作用域规则 → 只改 L3 `resolveScope`，路由层不改。
3. 加展示维度 → 改 L2 adapter 的 dimensions，L5 组件自动渲染。
4. 加页面 → 接 L4 Context 拿 scope，不自己解析项目。
5. 任何新读接口 → **必须**经 L3 注入 scope，CI 有裸 SQL/未注入守卫（现有 `sql-verify` 扩展）。

---

## 6. 落地路线（分阶段，每阶段独立可验收）

| 阶段 | 内容 | 验收 |
|---|---|---|
| **S1 作用域地基** ✅ 已落地 | L2 adapter 注册表 + L3 resolveScope + 5 业务路由接 scope 注入；CI 加「未注入 scope」守卫 | ✅ 实测：无 p=1952 / 储能=1219 / 键盘=733；5 端点收窄；跨项目 0 泄漏；server 164/164；gate 16/16 |
| **S2 组件动态化** ✅ 已落地 | L5 筛选/表格/图表接 adapter.dimensions；portable_power adapter 上线；`?p` 只读注入产品读接口 | ✅ 实测：真浏览器 11/11；无 p legacy 零变化；有 p 筛选/表格/图表由 adapter 驱动；client 128/128；server 169/169 |
| **S3 布局自适应** ✅ 已落地 | L6 LayoutMode 双态 + L4 URL 寻址 `?p=slug`；智能落点改为「一次切换一条历史」；localStorage 降级为显式恢复入口 | ✅ 实测：真浏览器 E2E 9/9（深链/数字 id 规范化/智能落点/后退/保留当前页/全库/非法 p/单项目渐进隐藏）；client 142/142；server 169/169；sql-verify 40/40 |
| **S4 热插拔验证** ✅ 已落地 | 注册 keychron adapter（product_type + `tags.<Prefix>` 结构化标签）；通用 `tags.` 取值能力；真键盘项目跑通契约→作用域→筛选→表格→图表→双向切换 | ✅ 实测：E2E 8/8；键盘=733（品牌9）、便携=1219（品牌1-4）、无 p=1952 零泄漏；标签筛选 733→21；client 145/145；server 171/171；sql-verify 44/44；gate 18/18 |
| **S5 收尾** | scope 声明常驻上下文头、完整引导链、文档/闸门数字同步 | 全闸门绿 + 误导率 0 |

---

## 7. 验证指标

| 指标 | 定义 | 阈值 |
|---|---|---|
| 作用域一致性 | 切换项目后 6 页面 API 是否全注入 scope | 6/6 |
| 跨项目隔离 | 用 A 的 scope 请求是否拿到 B 的品牌数据 | 0 泄漏 |
| 误导率 | 切到空/键盘项目后能否正确回答数据归属 | 100% 答对 |
| 热插拔成本 | 新增行业需改的核心文件数 | 0（仅 adapter + 注册） |
| 单项目效率 | 单项目态首屏项目标识重复次数 | ≤1（当前 3） |
| 深链可用性 | `?p=slug` 分享/后退/多标签一致性 | 全通过 |
| 引导完成率 | 新建项目 → 首次看到本项目数据转化 | >60% |

---

## 7.5 S1 落地实证修正（2026-12-13）

**第一性修正：作用域必须严格 opt-in（`?p=`）**。设计阶段假设「无 p 默认到默认项目」，落地前实证发现活库 Keychron(733 产品) 未归属任何项目、默认项目仅绑 4 品牌(1219)——若按假设实现，会隐藏未归属品牌并击穿 38 项 smoke。故修正为：

| p 参数 | 行为 | 理由 |
|---|---|---|
| 无 / 空 | legacy 全库视图 | 向后兼容，未归属品牌可见 |
| 有效 slug/id | 收窄到项目品牌集 + adapter | 真实作用域 |
| 非法 | 400（ScopeNotFound） | 绝不静默退回全库，防隔离泄漏 |

**两类作用域片段分治**：产品表经 `brand_id ∈ 项目品牌集`（品牌多对多）；任务/分析/报告表经直接 `project_id`（项目事实表）。catalog（品牌/站点）故意不注入——L1 共享底座跨项目复用。

**落地范围**：5 业务路由（products/dashboard/analysis/reports/crawl）+ 3 仓储可选参数；sql-verify 新增 8 项作用域守卫（含「路由层无内联作用域 SQL」）。S1 实证 5 端点数据随项目变化、跨项目 0 泄漏。

---

## 7.6 S2 落地实证（2026-12-13）

**核心改法：行业能力从组件里搬回 L2 adapter，组件只消费纯数据契约。**

| 层 | 新增/改造 | 职责 |
|---|---|---|
| L2 | `PORTABLE_POWER_ADAPTER` + `registerBuiltinAdapters()` | 产品级校准的维度/筛选/图表预设，显式注册优先于 `industry_configs` 派生噪声 |
| L2→L5 | `GET /api/industry-adapters?p=` + `/:key` | 前端唯一 adapter 契约入口；无 p 返回 400，非法 p 400，与数据路由共用 `resolveScope` |
| L4 | `useScopeParam()` / `useIndustryAdapter()` | 只读 `?p`，监听 `popstate` + `ci:scope-change`；无 p 不请求、不改 UI |
| L5 | `adapterView.ts` / `AdapterInsights.tsx` / `ProductFilters` | 维度→表格列、筛选字段拆分、chartPreset→图表三条纯映射；核心筛选仍走服务端，行业字段走 spec 客户端过滤 |
| CI | sql-verify 新增 7 项 S2 守卫 | 防止路由内联 SQL、组件退回行业硬编码、`?p` 漏注入读接口 |

**向后兼容**：无 `?p` 时 controller 不注入作用域、不请求 adapter，商品页沿用 legacy 全库视图与硬编码默认表，真浏览器实证零变化。有 `?p` 时产品列表/分面/全量分组/导出全部带 p，且筛选、表格、图表由 adapter 驱动。

**验收**：真浏览器探针 11/11 PASS（契约带 p / 列表带 p / 分面带 p / 上下文文案 / adapter 筛选字段 / adapter 表格列 / adapter 图表 / 无 p 不请求契约 / 无 p 不带作用域 / 无 p 无上下文与图表 / 控制台零 error）；client 128/128、server 169/169、sql-verify 32/32。临时探针脚本已清理。

---

## 8. 诚实边界

- 本方案已落地 S1（作用域地基）与 S2（组件动态化）；S3–S5 仍待落地。
- 「项目 = 视图」的语义需要在 UI 上解释清楚（scope 声明常驻），否则边界感弱于物理隔离方案。
- 品牌跨项目复用下，同一品牌在两项目的数据是**同一份**，差异在维度与筛选——这是设计意图，不是 bug。
