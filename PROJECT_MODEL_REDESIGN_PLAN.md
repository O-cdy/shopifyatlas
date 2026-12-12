# PROJECT_MODEL_REDESIGN_PLAN.md

> 项目级领域模型重构方案 —— 引入「项目（Project）」作为数据与体验的第一组织层
> 状态：**方案评审（未落地）** · 2026-12-11 产出
> 目标：长期产品不歪、不返工；新行业（如键盘）热插拔进同一套框架

---

## 1. 问题定性（第一性）

当前系统的组织模型是**「品牌平铺 + 单一行业假设」**：

```
现状： brands(全局) → brand_sites → products
        industry_configs（全局行业字典，推断自动播种，无人认领）
        前端筛选 / 分组 / 分析 = 硬编码「便携储能」维度
```

这导致三个结构性问题：

| # | 病症 | 根因 | 证据 |
|---|---|---|---|
| 1 | Keychron（键盘）与 Bluetti（储能）出现在同一商品池、同一筛选器 | 没有「项目」层把不同对标课题隔开 | `001_init.sql:24-26` products 表 `category/sub_category/capacity_kwh` 是储能专用列；`ProductFilters.tsx:85-95` 硬编码「默认便携储能」筛选行 |
| 2 | 行业字段（度电/功率 vs 轴体/配列）没有归属，靠推断自动播种、自动删除 | `industry_configs` 是全局孤儿配置，与产品无外键绑定 | `industryConfigService.ts:62` `deriveNewIndustryKey` 用品牌名造行业键（Keychron → 孤立「keychron」行业行）；`:246` `cleanupOrphanConfigs` 自动删行 |
| 3 | 存储方式绑死储能：其他行业字段无容器可查询 | 筛选/分组/排序只认物化储能列，specs JSON 只用于渲染 | `routes/products.ts:24,108,154` 维度硬编码 `brand/category/sub_category/type/region`；`PriceAnalyzer.ts:184-195` 三维分组硬编码；`classification.ts:176-179` kWh 桶边界硬编码；`dashboard.ts:59-70` `missing_capacity` 质量口径储能专用；`generateReport.ts:71,124` 报告硬编码三列 |

**结论**：病根不是"Keychron 数据脏"，而是领域缺了「项目」这一层——行业字段、品牌角色（本品/竞品）、筛选器、分析维度都应挂在项目下，而非全局硬编码。

---

## 2. 目标领域模型

```
Project（对标课题，用户自主创建，如「便携储能」「机械键盘」）
 ├── industry_key ──► IndustryConfig（行业字段模板：字段/单位/枚举/分组维度/质量口径）
 ├── 1:N ProjectBrand（brand_id + role: primary | competitor，同一项目内品牌唯一）
 └── 通过 ProjectBrand 间接拥有产品（产品真实来源仍是 brand → site，无需改爬取链路）
```

五个核心设计决策（推荐口径 + 理由）：

| 决策 | 推荐口径 | 理由（第一性） |
|---|---|---|
| D1 产品如何归属项目 | **间接归属**：查询时 `products.brand_id IN (project品牌)`，products 表不动 | 产品的第一事实是「哪个品牌哪个站点爬来的」，不是「属于哪个对标课题」；同一品牌/产品可同时参与多个课题；零数据回填、爬取链路零改动 |
| D2 行业配置共享方式 | **全局行业模板 + 项目引用**（project.industry_key 指向 industry_configs） | 两个储能课题共享同一套字段定义，避免模板漂移；新行业 = 新增一行模板；模板可被多项目复用 |
| D3 行业字段的存储容器 | **specs JSON 为原始快照 + 行业模板驱动的「物化映射」**（储能行业声明其物化列，新行业零物化列） | 每行业加列 = 返工；EAV = 过度设计。行业扩展只加配置行，schema 驱动的投影层做筛选/分组 |
| D4 储能专用列的语义 | 保留列但**降级语义**为「portable_power 行业的物化高频字段」，由行业模板声明 | 不破坏历史数据/现有分析；新行业不产生新列 |
| D5 行业推断的入口 | 从「按站点猜」改为**「项目内采样品牌 → 推断 → 写入该项目行业模板」**；停用孤儿自动删除 | 推断必须有归属，`cleanupOrphanConfigs` 的自动删行在项目绑定后失去存在意义 |

---

## 3. 数据模型落地（迁移 025）

```sql
-- 025_projects_scoping.sql（规划，未写）
CREATE TABLE projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  industry_key TEXT NOT NULL REFERENCES industry_configs(industry_key),
  description TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE project_brands (
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  brand_id INTEGER NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'competitor',   -- primary | competitor
  sort_order INTEGER DEFAULT 0,
  PRIMARY KEY (project_id, brand_id)
);

-- 任务/分析/快照/报告挂项目（可空 = 默认项目，向后兼容）
ALTER TABLE crawl_tasks ADD COLUMN project_id INTEGER;
ALTER TABLE analysis_results ADD COLUMN project_id INTEGER;
ALTER TABLE daily_stats_snapshot ADD COLUMN project_id INTEGER;
ALTER TABLE reports ADD COLUMN project_id INTEGER;
```

**种子回填**（迁移内一次性）：
1. 建默认项目 `portable-power-benchmark / 便携储能对标`，industry = `portable_power`；
2. 绑定现有品牌：`is_competitor=0`（Bluetti）→ `primary`，其余（Jackery/EcoFlow/Anker）→ `competitor`；
3. **Keychron 不自动绑**——留在「未归属品牌」池，前端项目页提示新建「键盘」项目；
4. 已有任务/快照/报告 `project_id` 回填默认项目 id。

**关键约束（写入 PROJECT_CONSTITUTION）**：
- 品牌可跨项目复用，但**同一项目内 role=primary 的品牌最多 1 个**；
- 爬取 `/start` 必须带 `projectId`，校验目标品牌 ⊆ 项目品牌（沿用现有 `deriveScope` + `assertScopeConsistent`，加项目维度）；
- 行业模板的删除必须校验「无项目引用 + 无人工确认」双条件。

---

## 4. API 设计

| 端点 | 说明 |
|---|---|
| `GET/POST /api/projects` · `GET/PUT/DELETE /api/projects/:id` | 项目 CRUD |
| `GET/PUT /api/projects/:id/brands` | 项目内品牌角色绑定（增删/调 role） |
| `GET /api/projects/:id/industry` · `POST /api/projects/:id/industry/infer` | 行业模板读/推断（项目内采样品牌） |
| `GET /api/projects/:id/candidates` | 未归属品牌池（建项目候选） |
| 既有资源加 `project_id` 查询参数 | products / crawl / analysis / reports / dashboard / brands 全链路 |

**向后兼容**：所有读端点不带 `project_id` 时默认 = 默认项目（`portable-power-benchmark`），行为与今天完全一致 → 现有测试/冒烟零破坏，灰度无忧。

---

## 5. 前端设计

| 模块 | 改动 |
|---|---|
| `ProjectContext` | 沿 RegionContext 同款 `globalThis` 单例铁律（DESIGN_CONSTITUTION §6.1-7）；状态 = 当前项目 id + 项目列表 |
| 顶栏 `ProjectSwitcher` | 全局项目下拉 + 「新建项目」入口 |
| 商品页 | 品牌下拉只列项目内品牌；筛选器行完全由「当前项目行业模板 filter_fields」驱动（现有动态筛选分支扩展为第一路径，储能硬编码行降级为兜底） |
| 项目页（新 tab 或品牌页重构） | 主/对比品牌管理、行业字段推测与管理、未归属品牌迁移 |
| 仪表盘/分析/报告 | 默认项目作用域过滤 + 项目切换联动 |
| `BrandsAndIndustries` | 重构为「品牌归属视图」：每品牌显示所属项目 |

---

## 6. 行业字段容器（SchemaRegistry 热插拔）

`server/src/industry/SchemaRegistry.ts`（规划）：按 `industry_key` 注册行业适配器，一切行业差异收敛在此：

| 适配器职责 | portable_power 实现 | keyboards（未来）实现 |
|---|---|---|
| `groupingFields()` 分析分组维度 | `[category, sub_category, type]`（物化列） | `[layout_size, switch_type]`（specs JSON 投影） |
| `fieldExtractor()` 物化列 ↔ specs 投影 | 直读列 | `json_extract(specs, '$.switch_type')` |
| `qualityChecks()` 质量口径 | missing_capacity 等（现 `dashboard.ts`） | 轴体缺失/配列缺失 |
| `categoryRules()` 分类桶 | `classification.ts` kWh 桶 | 开关类型/配列归一 |

改动路径：
- `PriceAnalyzer.groupByDimensions`（`:184`）→ 动态注入分组维度；
- `classification.ts` → 按行业分派（储能保留现有逻辑，新行业注册新规则）；
- `dashboard.ts` 质量口径、`generateReport.ts` 列 → 从行业模板读取；
- `industryConfigService.findMatchingIndustryKey/cleanupOrphanConfigs` → 推断改为项目内，孤儿清理停用。

---

## 7. 分阶段落地路线（每阶段独立验收，非退化）

| 阶段 | 内容 | 验收闸门 |
|---|---|---|
| **P1 骨架** | 迁移 025 + 默认项目回填 + `projects`/`project_brands` 仓储与 CRUD API | 既有 111/127/38/16 全绿；新项目 CRUD 单测；数据对账（products 不变） |
| **P2 项目交互** | ProjectContext 单例 + ProjectSwitcher + 项目品牌管理页 + 未归属品牌池 | 项目切换实拍；Keychron 在 unassigned 池可见 |
| **P3 行业容器化** | SchemaRegistry + 筛选器由项目行业模板驱动 + 推断项目化 + 停孤儿清理 | 储能项目筛选/分组行为与今天逐一等值；新增键盘模板后筛选器自动变字段 |
| **P4 分析/报告项目化** | 分组维度配置化、快照/报告 project_id、仪表盘作用域 | 储能分析结果与重构前一致；两项目结果互不污染 |
| **P5 行业热插拔验证** | 建「机械键盘」项目、绑 Keychron、推断轴体/配列字段、跑通筛选+分析 | 键盘项目全链路：爬取 → 字段推断 → 筛选 → 分析 → 报告 |

**每个阶段**坚持：正交改动、env 门控（`PROJECT_SCOPE_*`）、数字单点三处同改（gate/audit-docs/BACKLOG）、smoke + puppeteer 实拍。

---

## 8. 风险与消解

| 风险 | 消解 |
|---|---|
| 现有 111/127 测试绑定无项目世界 | 读端点默认项目 = 行为等价，测试零改动即通过；新增测试独立文件 |
| 项目切换改变筛选/分析结果 | P3 验收含「储能项目行为逐项等值」回归清单 |
| 快照 `daily_stats_snapshot` 跨项目串数 | 迁移回填默认项目 + 新快照强制 project_id 字段 |
| Keychron 历史数据归属 | 不自动归默认项目；留池等用户建键盘项目时一键绑定（可覆盖 733 条无数据改动） |
| 品牌多项目复用导致对账复杂 | `project_brands` 复合主键保唯一；对账 SQL 全部走 project 维度 |

---

## 9. 新人可理解性（文档更新清单）

- `DATABASE_DESIGN.md`：新增 projects/project_brands ER 段 + 归属口径
- `ARCHITECTURE.md`：领域模型章节（Project → Industry → Brand → Product 四层）
- `PROJECT_CONSTITUTION.md`：§数据不变式加「项目作用域」条款
- `README.md`：产品概念段（项目/行业/品牌/产品）
- 新增 `src/industry/README` 或模块头注释：新行业接入 = 注册一行适配器

---

## 10. 待确认决策点（有推荐，不阻塞主案）

| # | 决策点 | 推荐 | 影响面 |
|---|---|---|---|
| Q1 | 品牌跨项目复用（Bluetti 同时出现在储能/阳台光伏项目） | **允许**（project_brands 多对多） | 若禁，改为 UNIQUE(brand_id)，主案不变 |
| Q2 | 行业模板是否允许项目内二次覆盖（如项目 A 对储能字段集微调） | **首版禁止**，共享全局模板 | 若允许，需 project_industry_override 表，P3 复杂度 +30% |
| Q3 | 单项目内 primary 数 | **最多 1**（本品唯一） | 若允许多主品，分析对账口径需重定义 |

---

*方案证据全部可溯源到本仓库源码行；P1/P2/P3/P3.1 已逐阶段落地，见 DEVELOPMENT_LOG.md 与 memory。*

---

## 11. 开放式 IA 重构（2026-12-12）——项目作为顶级容器的可见化

> 状态：**已落地** · 触发：新建项目流程产品级验收截图反馈「项目才是最大的一级分类，侧边栏层级需更新」

### 11.1 市面标杆调研（通用 SaaS 导航模式）

| 产品 | 顶层上下文表达 | 可借鉴点 |
|---|---|---|
| **Linear** | 侧栏顶部 workspace 切换器 + 上下文头 | 顶层容器钉在侧栏第一落点；全局/项目导航物理分离 |
| **Notion** | 侧栏 workspace + teamspace/private 分区 | 容器切换器下方即分区标签 |
| **Supabase** | Organization picker + 独立 org/project 侧栏 | 切组织保留视图，不做路由跳转 |
| **Vercel** | Projects as filters | 切项目不丢当前页面（projects-as-filters） |
| **Jira / Atlassian** | global sidebar + contextual sidebar | 项目内导航与全局设置分离 |
| **GitHub** | 面包屑作定位器 + 可切 repository | 面包屑末级不可点（NN/g 准则） |

**共识提炼**：① 顶层上下文固定在侧栏顶部；② 全局导航与项目导航物理分离；③ 内容区必须有上下文头/面包屑做定位；④ 切上下文保留当前视图；⑤ 组件收敛 + token 化 + 渐进迁移。

### 11.2 落地的设计

- **侧栏**：`SidebarProjectSelector` 上方新增 eyebrow「当前项目」（`nav.currentProject` 中英 i18n），把切换器明确定义为「一级容器」而非普通下拉。
- **内容区**：新增 `ProjectContextHeader`（上下文头）——顶部常驻「当前项目 / 当前页面」，项目名可点切项目，当前页面名为面包屑末级（不可点）；空项目/缺主品牌时显示「待配置 · 去绑定品牌」直达引导。
- **状态保持**（`projectScope.ts` 纯函数 + `ProjectContext`）：切项目只换上下文，不触碰路由（`Vercel projects-as-filters`）；`ci:activeProjectId` 持久化，刷新恢复上次项目，项目被删优雅回退第一个。
- **可测性**：`projectScope.ts` 零 React/DOM 依赖，9 个单测锁死解析/回退/空态判定。

### 11.3 诚实边界（真实数据作用域，非本次范围）

实证发现：**当前切换项目只换上下文名，业务数据未按 `project_id` 过滤**——这是规划中 P3/P4/P5 的范围：

| 阶段 | 真实作用域工作 | 现状 |
|---|---|---|
| P3 | SchemaRegistry + 筛选器由项目行业模板驱动 + 采集任务 project 化 | 未落地 |
| P4 | 分析/报告 project_id + 仪表盘作用域 | 未落地（业务路由仅 `projects.ts` 认识 `project_id`） |
| P5 | 键盘项目热插拔验证（绑 Keychron → 推断轴体/配列 → 跑通筛选+分析） | 未落地 |

即：IA 层已经让项目层级「可见、可切、可保持、可引导」，但数据层隔离仍需 P3–P5 才能真正兑现「商品/品牌/行业都在项目层级下」的完整语义。本次不把大规模数据过滤塞进 IA 增量，以免破坏 151 server + 120 client + 38 smoke 回归基线。

### 11.4 验收实证

真浏览器 Puppeteer 探针 10/10 PASS：侧栏 eyebrow 渲染 · 上下文头渲染 · 项目名显示 · 下拉列项目 · 切项目 URL 不变 · 侧栏项目名同步 · localStorage 写入 · 刷新恢复 · 无 Network Error · 无 console error。闸门：build server/client exit 0 · client 120/120 · server 151/151 · smoke 38/38 · gate 16/16 · audit:docs PASS。
