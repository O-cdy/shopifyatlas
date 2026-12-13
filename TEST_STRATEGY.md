# ShopifyAtlas 测试与联调设计（标准文档）

> **状态截止：2026-11-30**（本次全量校准：用例数 / 闸门步数 / CI 注释均以**实跑输出**为准；旧数字 48 / 33 / 37 / 22 / 9 / 49 / 53 / 58 已作废）。
> 本文档对应综合 PRD 的「附录 D、测试与联调设计（技术侧质量保障）」。权威约束见 `PRD.md` 0.3（交付闸门纪律）与 `PROJECT_CONSTITUTION.md`。

---

## D.1 测试框架与配置
- **client**：`client/package.json` 含 `vitest@^2.1.9` + `jsdom` + `@testing-library/react`/`user-event`/`jest-dom`；scripts：`dev`(vite) / `build`(`tsc -b && vite build`) / `preview` / `test`(vitest run) / `test:watch`。
- **server**：**已具备测试框架**（旧文档「无测试框架」已作废）：`server/package.json` 含 `test: vitest run`；**20 个测试文件 / 169 用例**。
- **shared**：仅 `build`（`tsc -p tsconfig.json`），**无测试**。跨栈真相源（`identity.ts`）由 server 侧 `dedupNamespace.test.ts` 间接覆盖。
- **配置**：`client/vitest.config.ts`（`environment:'jsdom'`、`globals:true`、`setupFiles:'./src/test/setup.ts'`、`css:false`、plugin-react）。无 `jest.config`/`playwright.config`；`smoke:ui` 用裸 `puppeteer`（非 Playwright）。

### D.1.1 client 测试清单（**17 文件 / 128 用例**，实跑 2026-12-13）
| 文件 | 用例 | 覆盖 |
|---|---|---|
| `projectScope.test.ts` | 9 | 项目作用域纯函数（持久化 id 恢复/失效回退/空项目判定——上下文保持回归守卫） |
| `inferSiteDisplayName.test.ts` | 22 | URL→展示名纯函数（R10/R11 回归基线） |
| `proxyProviders.test.ts` | 7 | 出口代理服务商预设/解析 |
| `proxyUrl.test.ts` | （并入 91 总数） | 代理 URL 组装与凭据脱敏 |
| `priceHistory.test.ts` | 5 | 直 import `server/src/database/models/ProductModel` + 真实 SQLite 临时库 |
| `toastStore.test.ts` | 4 | 全局消息总线 pub/sub |
| `ProductTable.dynamic.test.tsx` | 4 | ProductTable 组件渲染（RTL，无交互） |
| `adapterView.test.ts` | 4 | S2：?p 纯读取 / DimensionDef→表格列 / 筛选字段拆分 / chartPreset 聚合 |
| `ProductFilters.adapter.test.tsx` | 2 | S2：adapter 核心字段与行业字段分别走服务端 / 客户端筛选回调 |
| `AdapterInsights.test.tsx` | 2 | S2：行业图表由 chartPresets 驱动，空态零渲染 |
| `crawlProgressStore.test.ts` | 3 | 爬取进度单例 store（#606 对账回归） |
| `regionContext.test.tsx` | 1 | RegionContext 跨模块重载单例（HMR 导致仪表盘 `useRegion` 误报根因守卫） |
| `capacityLabel.test.ts` | 3 | 容量标签格式化 |
| `formatters.test.ts` | （并入 91 总数） | 价格/日期格式化 |

### D.1.2 server 测试清单（**20 文件 / 169 用例**，实跑 2026-12-13）
| 文件 | 用例 | 覆盖 |
|---|---|---|
| `database/__tests__/dedupNamespace.test.ts` | 30 | **dedup_key 命名空间不变式**（#645：P:/H:/U: 优先级 + 纯数字 SKU 反向判据 + 迁移 020/021 幂等） |
| `crawler/locale.test.ts` | 8 | 区域/语言推断 |
| `database/__tests__/cleanInvalidPriceHistory.test.ts` | 4 | 迁移 022（清理 0/NULL 价） |
| `crawler/__tests__/productParser.nextdata.test.ts` | 4 | `__NEXT_DATA__` 解析回退路径 |
| `crawler/__tests__/proxyConfig.bypass.test.ts` | 7 | 代理解析 / bypass 规则 / 不可达自动降级直连 |
| `database/__tests__/brandIdentity.test.ts` | 5 | `brand_key` 稳定身份（改名 / 新品牌 / 未知兜底） |
| `crawler/__tests__/salability.test.ts` | 5 | Schema.org availability 官方字段解析（不可售 / 可售 / 未知） |
| `crawler/__tests__/capacityParsing.test.ts` | 14 | Wh 容量千分位（点 / 逗号 / 空格 / NBSP）+ 真小数 + 型号数字不误吞 + 单位单词边界（`E10 while` 不误判）+ 分桶一致性 |
| `database/__tests__/comparablePrice.test.ts` | 4 | 同币种可比价谓词（排除哨兵 / 非基准币种 / 自定义别名 / 有价占比口径） |
| `crawler/__tests__/regionFromUrl.test.ts` | 6 | 产品 region 取自身 URL 市场信号（不继承爬取种子站）/ 裸域回退 / host 优先 |
| `crawler/__tests__/siteOnboarding.test.ts` | 5 | 未知品牌只信官方区域证据 / 已知品牌保留完整候选 / 国家子域输入命中配置 / quick 探测跳过 blog+sitemap+cart |
| `crawler/__tests__/proxyChallengeFallback.test.ts` | 1 | 出口代理自身 `cf-mitigated` 不消耗目标站挑战退避，立即降级直连 |
| `crawler/__tests__/hostHealth.test.ts` | 5 | 主机级熔断 / Retry-After 解析 / 冷却提示 / 请求预算耗尽快照 |
| `crawler/__tests__/rateLimitCircuitBreaker.test.ts` | 2 | HTTP 429 首次即停不再重试 / Cloudflare 挑战写 challenged 冷却 |
| `database/__tests__/projectRepository.test.ts` | 24 | P1：项目 CRUD + project_brands 绑定 + primary 唯一守卫 + 未归属品牌池 |
| `scope/__tests__/scope.test.ts` | 13 | S1：QueryScope 向后兼容铁律（无 p 全库）/ 有效 p 品牌集+主品牌解析 / 非法 p 抛 ScopeNotFound 防泄漏 / brand+project SQL 片段 / IndustryAdapter 热插拔 |
| `scope/__tests__/adapterService.test.ts` | 5 | S2：行业适配器契约（无 p 拒绝 / 有效 p 返回 adapter / 非法 p / 配置派生 / 未知 key 返回 null） |

- **结论**：server 核心（爬虫 / dedup / 迁移 / 品牌身份 / 可售判定 / 容量解析 / 价格口径 / 区域归属 / 站点接入 / 代理挑战降级 / 主机熔断与请求预算 / 发现链路条件缓存 / 共享令牌桶 / 数据验证状态 / 运行时出口 / 日志 URL 脱敏 / **项目骨架与品牌绑定**）**已具备自动单测**（169 例），但分析引擎 `PriceAnalyzer`、报告生成、WS 服务端逻辑仍**无自动单测**（见 D.6）。**无 mock server / MSW / 契约测试 / 覆盖率门槛**。

## D.2 质量闸门 `scripts/gate.mjs`（功能验证聚合）
- `scripts/gate.mjs`，与四道构建闸门互补，依赖 `build:server` 产物 `server/dist`；编排 **15** 个功能 verify 步（见 `gate.mjs` STEPS 数组）。
- **步骤**：`p1-verify.cjs`(产品 CRUD/导出) → `p2-verify.cjs`(博客独立入库) → `p4-verify.cjs`(报告/分析删除) → `pN1-verify.cjs`(reports.analysis_id 溯源+批量删) → `p0-2-verify.cjs`(生产鉴权中间件) → `p1-1-verify.cjs`(手动 CRUD 端点) → `p1-2-verify.cjs`(DAO 收口尾+快照共享) → `sql-verify.ts`(buildInsert/buildUpdate 单元，根治 R15) → `challenge-policy-verify.ts`(反爬重试有界) → `proxy-config-verify.ts`(代理解析与凭据脱敏) → `storefront-api-verify.ts`(Storefront 门控) → `audit-evaluate-inject.cjs`(浏览器注入回调) → `p3-facet-verify.cjs`(质量分面一致) → `p4-dashboard-quality-align.cjs`(仪表盘/筛选跨视图一致)；之后条件 E2E `smoke:ui`。
- **隔离运行**：各脚本均自建临时库（复制真实 DB 或全新空库跑全量迁移 **001–022**），`DATABASE_PATH` 指向副本；仅 `pN1` 用**全新空库跑全量迁移** 自洽。
- **条件性 E2E（三态）**：仅当 `localhost:3001/api/brands` 与 `localhost:5173` 都可达才跑 `smoke:ui`(240s)；未就绪则三态 `SKIPPED`，**仅 `ALLOW_SKIP_SMOKE=1` 允许**，否则计 `FAIL`（关闭"未就绪静默跳过"流程漏洞 PR2）。`smoke:ui` 自身在末尾自校验 `check` 项数 `=== EXPECTED_CHECKS`(38)，误增删 check 会让 smoke 直接失败（防 38/38 漂移）。
- **通过标准**：`failed.length===0` 才 `GATE: PASS (n/n)`；任一步 exit≠0/超时 → FAIL。
- **子脚本断言要点**：级联删清 `product_variants`/`price_history`/`variant_price_history`/`product_blogs`；不存在 ID→404；空 ids→400；CSV 导出含 UTF-8 BOM(`EF BB BF`)；bulkInsert 第二次同数据增量=0（幂等）；报告删+磁盘文件同步删；`reports.analysis_id` 列存在。

## D.3 `smoke:ui`（puppeteer E2E，38 项 check）

> 注：`EXPECTED_CHECKS = 38` 为单一真相源（覆盖仪表盘/采集/商品与内容/价格分析/报告/品牌与行业/系统设置七页 + 代理面板断言），smoke 末尾自校验该项数。
- `scripts/smoke-ui.mjs`(496 行)，裸 `puppeteer`（`headless:'new'`+`--no-sandbox`），**非 Playwright**。
- **前置**：需双服务(5173/3001) + 真实库 `data/db/intelligence.db`(readonly)；`reachable()` 用 `net.connect`，注仅绑 IPv6 `[::1]` 须 `localhost` 非 `127.0.0.1`。
- **覆盖 38 项**（`EXPECTED_CHECKS = 38`，与标题一致；旧文档写「22 项」已作废）：内联编辑写库回环/还原；非法空值编辑拒且无脏写；类型筛选零泄漏(R6)；控制台零 error(排除 WS 抖动/外部图 4xx)；CrawlManagement 面板；`.ca/fr`→加拿大+法语徽章、`.eu/da`→欧洲+丹麦语(R11)；注入 500 验证错误横幅；stub `POST /api/crawl/start` 验证 UI 真正触发爬取+toast+按钮复原；**表头 sticky 冻结**；**筛选器间距 gap 生效**；**溯源弹窗内容齐全**；**极窄筛选→EmptyState 提示放宽筛选**；七页面无硬崩 + 逐页 React 警告门禁。
- **已知 flake 与加固**：虚拟化 detached 节点 → 改 DOM `focus()+select()`+Enter 后轮询 DB 确认；跨轮自污染 → 每轮清 fixture；WS 自愈 StrictMode 双挂载 `__intentionalClose` 标记；网络错误按真实 URL+状态码记录 `httpErrors`（非全局开关）。
- **故障态 reload 竞态（已修）**：reload 后 `activeSites` 异步回填，须 `waitForFunction` 等按钮解除 disabled（15s）再点击，否则误判点击无响应。
- **safe-delete 假红（环境陷阱）**：本 turn 文件删除计数触阈值会拦截 `fs.unlinkSync`（报 `SAFE_DELETE_BULK_CONFIRM_REQUIRED`），导致 `pN1-verify` 文件系统删除断言失败而后端 DB 断言全过 → **先 grep 该关键字再判定**，换 turn 或独立进程重跑即通过。
- **gate 退出码（已根治）**：`child.on('close')` 抢在 exit 的 1.5s 宽限前、Windows+puppeteer 下 close 的 code 常为 null，曾造成「内容全过却判超时」假红。**exit 的 code 是唯一权威**，close 仅兜底且不得以 null 覆盖。

## D.4 CI/CD（`.github/workflows/ci.yml`）
- 唯一 CI：`CI Merge Gate`，触发 `pull_request`+`push` → `main`/`master`；`concurrency` 取消旧运行。
- 单 job `merge-gate`，`ubuntu-latest`，`timeout-minutes:20`，`PUPPETEER_SKIP_DOWNLOAD:true`。
- 步骤：Checkout → Setup Node22+npm cache → `npm ci` → **Gate1** `build:server` → **Gate2** `build:client` → **Gate3** `test:client`(vitest **128**) → **Gate3.5** `test:server`(vitest **169**) → **Gate4** `gate`(**16** 步)。
- `smoke:ui` **不进 CI**（无种子数据不稳定，gate 内部跳过）；保留为发布前本地闸门。
- **无** Dockerfile/docker-compose/.gitlab-ci.yml，无容器化/自动部署。
- ✅ 数字漂移纪律（2026-09-22 修）：`ci.yml` 注释、本文件、`scripts/audit-docs.cjs` 三处用例/步骤数须一致，由 `npm run audit:docs` 兜底校验。

## D.5 前后端联调机制
- **前端调后端唯一通道**：`client/src/services/api.ts`（axios，`baseURL:''` 相对路径，`timeout:30000`，响应拦截器 4xx→toast 不 `console.error`、5xx→`console.error`，`silent` 旁路轮询）。
- **开发联调靠 Vite 代理**(`vite.config.ts`)：`/api`→`localhost:3001`(changeOrigin)、`/ws`→`ws://localhost:3001`(ws:true)、`/reports`→`3001`；dev 端口 5173。
- **`shared/` 源码直引**（zero-build 耦合）：alias `@cia/shared`→`../shared/src/domain-constants.ts`。
- **后端**：`server/src/index.ts` `PORT=3001`，`http+setupWebSocket`；启动回收僵尸任务(N10)、每日 23:59 快照(N9)、可选站点发现 cron(`ENABLE_SITE_DISCOVERY_CRON=1`)。WebSocket 路径 `/ws`(`websocket.ts`)。
- **路由装配**(`app.ts`)：helmet(关 CSP)、cors 白名单含 5173/3000/3001/3999 + `CORS_ORIGINS` 扩展、morgan、`express.json(10mb)`、`/api/health`、挂载各路由、`/api` catch-all→catalog、`/reports` 静态、**生产若存在 `client/dist` 托管 SPA fallback**（避免 CORS）。
- **前端 WS 客户端**(`useWebSocket`)：相对路径 ws、自动连接+`subscribe:progress`、指数退避重连(≤10)、`__intentionalClose` 抑制 StrictMode 噪声。
- **契约测试/API 文档/mock server：无**。契约仅靠 ①`shared` 常量单源 ②`api.ts` 与路由字符串手动对齐 ③ verify 脚本「事实契约」校验（非 CI 全量回归）。

## D.6 测试与联调设计要点及缺口（审查要点）
1. ~~⚠️ 高风险 CI 缺口（R-总-8）~~ **✅ 已修（2026-07-28 P0-3）**：原 `p1/p2/p4-verify` 首步 `fs.copyFileSync(data/db/intelligence.db, 临时库)`，因 `.gitignore` 忽略 `data/` 会在干净 CI 失败；经 2026-07-30 核查 `scripts/` 已无 `copyFileSync`，`p1/p2/p4` 均已改为自建临时库跑全量迁移 + 合成播种（同 `pN1-verify`）。**本条目所述 CI 必败情形已不存在**，保留仅为历史追溯。
2. ✅ **部分已补（2026-08）**：server 已建 `test: vitest run`，覆盖 dedup/迁移/品牌身份/项目骨架(24)/爬虫核心等共 **169 例**。仍**无自动单测**的：分析引擎(`PriceAnalyzer`/`SchemaInference`)、报告生成(`reportService`/`generateReport`)、WS 服务端逻辑、爬虫主流程(`BaseCrawler`/`GenericShopifyCrawler` 端到端)。`shopifyJsIds` 单测已随死代码清理移除。
3. **WS 双信号/`agent:done` 无自动化验证**：`smoke-ui` 只验证「WS 最终自愈」不验证双信号正确性；无测试验证 `agent:done` 不重复触发/进度完整。
4. **报告生成内容正确性未校验**：`pN1` 只断言 `generate` 返回 200+落库，不校验 md/html 内容。
5. **前端测试交互深度浅**：`ProductTable.dynamic.test` 仅渲染断言，未用 `user-event` 模拟交互（虽已装）；真实交互只在 `smoke-ui`（不进 CI）→ 交互层回归仅本地闸门保障。
6. **无测试覆盖率门槛**：任何脚本无 `coverage` 配置。
7. **验证资产**：历史 `audit-display-names.cjs`/`verify-p3b/g1/g2.mjs` 游离脚本已于 2026-08-14 作为孤儿删除；若要补强服务端测试，应新建入 `gate` 的 verify 脚本而非恢复孤儿文件。
8. ✅ **已修（2026-09-22，2026-12-13 再次校准；S3 后更新）**：旧写「33 / 48 / 90 / 49」，当前实跑 `test:client` **142/142**、`test:server` **169/169**；`ci.yml`、本文件、`BACKLOG.md`、`scripts/audit-docs.cjs` 已同步，并由 `npm run audit:docs` 兜底。
9. ✅ **规则反转（2026-09-22）**：**严禁**使用 `env -u CODEBUDDY_SESSION_ID -u CLAUDE_SESSION_ID` 前缀——实测会造成静默 no-op 的「假绿」。一律裸跑 `build:server` / `build:client` / `test --workspace=client` / `gate`，判定依据为 `dist` 时间戳 + 真实 stdout（stdout 被吞时重定向 `.log` 后读取）。`npm run verify:all` 的 `&&` 链在 Windows 常 stall，拆成独立命令跑。
