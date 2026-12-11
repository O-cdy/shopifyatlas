# 设计宪法（DESIGN CONSTITUTION）

> **分工**：本文件只管「设计系统硬约束」（卡片内边距 / 间距栅格 / 色彩语义 / 反馈可见 / 数据溯源 UX / 功能可用 / 提交准入）；架构、数据真实性、爬取礼仪、模块边界等**项目级**原则见 `PROJECT_CONSTITUTION.md`，二者互补、不得冲突。
> 本文件为竞品情报系统的**硬约束集**，由五轮 Review（数据准确性 / UI 与页边距 / 产品模块与溯源 / 用户体验与功能可用 / 整合）沉淀而来。
> 任何后续开发、重构、新增页面/组件，**必须**符合以下条款。违反即视为缺陷（Defect），不得上线。
> 生效日期：2026-07-18。维护：每次发现新的「反复出现的结构性错误」即补充条款。

---

## 第一条 · 卡片内边距（CARD PADDING）— 最高频复发项

**背景**：曾出现「价格矩阵」等裸 `<div className="card">` 直接渲染 `<h3>` 与表格，因 `.card` 基类无 `padding`，标题与内容**贴边无页边距**，被用户点名。

**条款**：
1. `.card` 基类**自带** `padding: var(--card-padding)`（现由 `--inset-card` 派生为 24px）。任何裸 `.card` 自动获得该内边距，**不得**用其它方式移除基类内边距。
2. 需要「边缘对齐」内容（如全宽表格、全幅图片）的卡片，必须显式使用 `.card.no-padding` 类，**不得**通过内联 `padding:0` 或改基类来抹掉默认内边距。
3. `<Card>` 组件的内边距由 `.card` 基类提供；`.card-body` 为透传（padding:0），**不得**在 `.card-body` 上加回内边距，否则与基类叠加成双倍。
4. 内边距数值**一律使用语义层 token**：标准 `var(--card-padding)` → `var(--inset-card)`（24px），紧凑 `var(--card-padding-sm)` → `var(--inset-card-sm)`（16px）。禁止在 JSX 中硬编码 `padding: 20` / `padding: 16`。

**验收**：任何卡片（含新增页）的标题、表格、正文，**标准卡四周至少 24px 留白**（紧凑卡 16px）。

---

## 第二条 · 间距与栅格（SPACING）

**条款**：
1. 原始间距阶只定义尺度：`--space-xs`(4) / `--space-sm`(8) / `--space-md`(16) / `--space-lg`(24) / `--space-xl`(32) / `--space-2xl`(48)。**内外边距配置唯一入口是语义间距层**：`--inset-page`（页面四边）、`--inset-page-sm`（窄屏页面四边）、`--inset-card`（卡片内）、`--inset-card-sm`（紧凑卡内）、`--inset-header`（顶栏左右）、`--inset-rail`（侧栏左右）、`--gap-section` / `--gap-card` / `--gap-control`（区块/卡片/控件间距）。组件只消费语义层；调全站呼吸感只改这一层，禁止散落硬编码 px。
2. 区块级留白使用语义间距 token（`--gap-section` / `--gap-card` / `--gap-control`），原始阶仅在语义层定义中出现，业务组件不得直接拿来当布局间距。
3. 纵向区块排列**二选一**：要么容器用 `gap`（flex/grid），要么子元素用 `marginBottom`，**禁止两者叠加**（实测曾出现 gap(24) + marginBottom(16) = 40px 不一致间距）。
4. 页面内容容器 `.layout-content` 提供 `padding: var(--inset-page)`（桌面 32px）+ `max-width: var(--max-content-width)`（1760px），窄屏提供 `padding: var(--inset-page-sm)`（16px）；页面级组件**不得**再贴边或自行加超大外边距。
5. 窄屏（≤900px / ≤640px）间距由 `PageStyles.css` 的 media query 统一收窄，新增页面不得覆盖该收窄逻辑。

---

## 第三条 · 色彩与语义（COLOR）

**背景**：2026-12-11 全局换肤为「暖纸编辑部风」（初版灵感来自参考看板 board.html），
同日**重新调色为原创色板**：米灰纸底 `#f5f2ec`、暖白卡 `#fdfcf9`、沉绛红强调 `#a13f2a`、
暖墨深色态 `#141210`；橄榄绿/琥珀棕/砖红做状态色，雾蓝做信息色（避免与强调色撞色）。

**调色盘三级分层（2026-12-11 重构，components 只消费语义层）**：
- **第 1 层 `--palette-*`（原始色板）**：纯色值、零语义，只管好看。调色即改这一层。
- **第 2 层 `--paper-*`（语义层）**：按角色引用第 1 层（`--paper-bg/card/ink/muted/line/accent/ok/warn/danger/info/series-1..6` 等）。
- **第 3 层 `--color-*`（兼容别名）**：旧变量名映射到第 2 层，存量组件自动换肤。

**条款**：
1. 语义色（文字 / 背景 / 边框 / 状态 / 品牌）**一律使用 CSS 变量**，新代码只用第 2 层
   `--paper-*`；禁止在 JSX/SVG 中硬编码语义色 hex（价格分析等历史硬编码已于本轮全量收敛）。
2. 既有少量内联 hex 为历史遗留（legacy），**新增代码禁止新增硬编码语义色**；重构时一并迁移。
   深色态下无法自动换肤的历史组件，其兜底规则集中在 `styles/theme-patches.css`（正交隔离、
   有明确生命周期：迁移一个组件就删一条规则，禁止在此新增）。
3. 主题状态真相源：`localStorage['ci:theme']` 存**偏好**（light/dark/system）；
   DOM `data-theme` 存**解析后的实际明暗**（永远 light|dark）。`theme/core.ts` 的 `paint()`
   把 system 经 matchMedia 解析后写入，使 CSS 只需一份 `html[data-theme='dark']` 定义
   ——显式 dark 与 system-dark 走同一路径，无 @media 双源（本轮修复过双源 bug）。
   首屏防闪烁脚本在 `index.html`，与 core 契约同构，reconcile() 挂载时兜底校正。
   UI（`theme/ThemeToggle`）只消费。新增主题 = core 加模式 + variables.css 加 token 块 + UI 加元数据，三处正交。
4. 状态色走语义变量：`--paper-ok`（成功/绿）、`--paper-warn`（警告/琥珀）、
   `--paper-danger`（危险/砖红）、`--paper-info`（信息/雾蓝）、`--paper-accent`（强调/绛红），
   均为**成对 bg+ink token** 深浅自动适配；序列色 `--paper-series-1..6`（品类分布等非品牌序列）。
   品牌色 `--brand-*`（本品/竞品分布条）保留辨识度。
5. 涨跌约定：价格**涨 = 红**、**跌 = 绿**（A 股惯例），金融/价格展示默认遵守，除非用户明确要求。
   注意区分：价差「优势/劣势」是另一套语义（便宜=优势=绿、贵=劣势=红），走 `--advantage-*`，
   与涨跌不冲突。

---

## 第四条 · 用户反馈与错误可见性（FEEDBACK）

**背景**：曾出现「点了没反应」——按钮无 toast、错误被静默吞掉。

**条款**：
1. 任何异步写操作（启动任务 / 生成报告 / 内联编辑保存 / 验证来源）**必须**给出结果反馈：`toast.success(...)` 表示成功，失败由全局 axios 拦截器自动 `toast.error`（4s 去重）。
2. 主面板加载失败**禁止**伪装成「暂无数据 / 请开始爬取」——必须区分 `error` 态与 `empty` 态（参考 Dashboard 的 `dash-error`）。
3. 主加载（如 Dashboard 主统计）使用 `{ silent: true }` 避免与内联错误提示重复弹 toast，但内联必须显式告知失败原因。
4. 按钮 disabled 时需有可理解的原因（逻辑禁用如「无来源网址则禁用验证」可接受；不得出现既禁用又无说明且永久不可用的死按钮）。

---

## 第五条 · 数据准确性与可追溯（DATA INTEGRITY）

**条款**：
1. 前端展示的**每一条数据必须来自真实库 / 真实接口**（better-sqlite3 + Express），**禁止**任何 mock / 假数据 / 写死示例值混入展示层。
2. 价格聚合（PriceAnalyzer）规则：仅计入 `price > 0` 的有效价；价差预警阈值 20% / 严重 35% 为产品语义，不得为视觉而篡改聚合结果。
3. **每一个产品行必须可溯源**：点击「来源」打开 `SourceReviewModal`，必须展示——来源页 URL（可点击）、原始数据文件路径 `sourceDataPath`、关联爬取任务 `#id`、最近爬取时间。
4. 溯源弹窗**以归一化字段为主视图**（基础 / 规格 / 价格媒体 / 质量 分组卡片），原始爬取 JSON 仅作可折叠「证据」，**不得**把原始 JSON 直接甩给用户。
5. 来源可达性验证结果必须醒目（可达绿 / 异常红 + HTTP 状态 + 原因）。

---

## 第六条 · 功能可用与交互（FUNCTIONALITY）

**条款**：
1. **筛选器必须真能 filter**：每个筛选维度（search / brand / category / sub_category / type / quality / sortBy / region）改动后必须重新请求并按契约精确命中；上线前以接口实证验证（非空结果且符合预期）。
2. 每个数据页必须具备三种状态：**加载中（骨架屏或 spinner）、空（引导文案 + 行动入口）、错误（alert + 原因）**。禁止空白页 / 裂图 / 未处理的异常。
3. 图片加载失败（`onError`）必须回退为**灰色占位块**，**禁止**显示黑块或浏览器裂图图标。
4. 模态弹窗必须支持：**点击遮罩关闭 + ESC 关闭 + 关闭按钮**；Tooltip / 下拉等浮层需防止溢出视口（参考 `StatCard` 智能定位）。
5. 无浏览器自动化环境下，视觉结论必须基于「源码 + CSS + 接口数据」推理，并在交付说明中标注「未经像素级视觉验证」。

### 6.1 响应式与侧栏交互（2026-12-11 新增）
1. **断点单一真相源**：JS 与 CSS 共用断点定义——`hooks/useMediaQuery.ts` 的 `BREAKPOINTS.mobile`（900px）对应 `Layout.css` 的 `@media (max-width:900px)`。
   新增断点 = Hook 加常量 + 语义 Hook + CSS 加 @media，禁止组件内各自 `window.innerWidth` 判断。
2. **移动端抽屉恒为展开态**：抽屉是全宽 248px，必须显示字标 + 导航文字 + 主题切换文字（图标-only 是桌面折叠态专属）。
   用 `effectiveCollapsed = !isMobile && sidebarCollapsed` 隔离：桌面折叠偏好不污染移动端，切回桌面自动恢复。
3. **折叠控件内联化**：折叠/展开按钮必须在 `sidebar-header` 内与字标同一视觉行（无悬浮白底胶囊、无 `box-shadow`、无负 right 外挂），
   与 rail 同背景、细边框、hover 才显色。展开/折叠两态都自然。
4. **外观/语言/主题色/字体全部收进「更多」面板**（2026-12-11，参考 AIHOT）：
   侧栏底部 `sidebar-foot` 的 GitHub 图标**独立于面板外**、与「更多」胶囊**同一行**且位于其左侧（折叠态两枚等宽图标按钮）；面板 `config/SettingsPanel` 只渲染四维度配置。
   **小屏（≤900px）例外**：248px 抽屉内两控件改**纵向一列**（`flex-direction: column; align-items: stretch`），全宽等宽，避免横向拥挤；桌面态不受影响。
   GitHub 地址由 `config/presets.ts` 的 `GITHUB_HOMEPAGE` 单源提供，`.sidebar-github` 是唯一 UI 渲染点。
   原 `theme/ThemeToggle` 已删除（功能并入面板，避免两套 UI 漂移）。
5. **响应式验收强制项**：至少在 375 / 768 / 1440 三档实拍，检查横向溢出（`scrollWidth <= innerWidth`）、
   抽屉宽度、header 对齐、卡片堆叠；交互态（折叠按钮、汉堡抽屉、配置面板各控件）用 puppeteer 点击验证，
   不只靠静态截图。
6. **CSS 覆盖层加载顺序**：`config-overrides.css`（data-accent/data-font 覆盖）必须**最后 import**，
   否则与 `variables.css` 同特异性时后者胜出，导致切换无效（本轮实测踩坑：data-accent 已变但 `--palette-accent` 未变）。
7. **Context 身份单例**：Vite HMR / 重复 import 会让同一模块求值两次；Provider 与 consumer 若绑定到两份 Context 对象，
   consumer 会误判「不在 Provider 内」（仪表盘截图实证：`useRegion 必须在 RegionProvider 内使用`，但 App 已包 Provider）。
   `context/RegionContext.tsx` 通过 `globalThis.__shopifyatlasRegionContext` 稳定 `RegionContextInstance`，并由 `regionContext.test.tsx` 守卫。
   新增跨页面 Context 必须沿用同一模式，禁止只把 Context 定义在热替换模块的局部作用域。

---

## 第八条 · 用户配置中心（CONFIG · 2026-12-11 新增）

**背景**：外观/语言/主题色/字体四项偏好曾散落组件状态与 CSS，改为产品级领域模块 `client/src/config/`。

**架构（分层解耦）**：
- `config/core.ts`：零 UI 真相源——四项维度正交存储于 localStorage，DOM `data-locale/accent/font` 是投影；
  `reconcile()` 校正漂移，`subscribe()` 跨标签同步且可解绑。外观维度委托 `theme/core.ts` 同一把钥匙（`ci:theme`），不双源。
- `config/presets.ts`：纯数据——语言包 zh/en、主题色 4 套、字体 3 套、GitHub URL。**热插拔核心**：
  新增语言 = 加一份字典；新增主题色 = `ACCENT_PRESETS` + `config-overrides.css` 加一段；新增字体 = 加一项。核心逻辑零改动。
- `config/i18n.ts`：React 绑定——`useI18n()`/`useLocale()`/`translate()`；缺失 key 回退中文，不崩。
- `config/SettingsPanel.tsx/css`：纯消费 UI，样式全用 `--paper-*` 语义 token。

**条款**：
1. 用户可见文案一律走 i18n key（`I18N_KEYS`），禁止在侧栏/顶栏新增硬编码中文标题。
2. 主题色切换只覆盖第 1 层 `--palette-accent*` 三阶，语义层 `--paper-accent` 自动跟随，深浅两态同步换色。
3. 首屏防闪烁：`index.html` 内联镜像 `ci:locale/accent/font` 投影，与 `config/core.ts` 的 `CONFIG_KEYS` 契约同步，`reconcile()` 挂载兜底。
4. GitHub 仓库地址集中在 `presets.ts` 的 `GITHUB_URL/GITHUB_HOMEPAGE`；UI 由 `Layout` 的 `.sidebar-github` 独立渲染（外置于更多面板），README 引用同一地址。

---

## 第七条 · 新增页面 / 组件准入清单（ACCEPTANCE GATE）

提交前逐条自检：
- [ ] 所有 `.card` 标题/内容四周 ≥24px 内边距（紧凑卡 ≥16px；条款一）
- [ ] 间距用 token，无 gap+margin 叠加（条款二）
- [ ] 语义色用 CSS 变量，无新增硬编码（条款三）
- [ ] 异步操作有 toast 反馈，错误可区分（条款四）
- [ ] 数据为真实接口，无 mock（条款五）
- [ ] 筛选器已实证可 filter；页面有 加载/空/错误 三态（条款六）
- [ ] 模态有 ESC + 遮罩关闭；图片失败回退灰块（条款六）
