# Backlog 与 Defer 台账

> 本文件登记**显式 defer（本轮不做）**的优化项与**已知挂账（known issues）**，用于跨阶段留痕，避免「挂账项被遗忘」或「为解耦而解耦的低 ROI 改造被误启动」。
> 纪律：仅当某项 ROI 升高（出现重复踩坑 / 真实缺陷）或风险降低（有稳定测试覆盖）时，才从 defer 移入下一轮路线图。

## 一、显式 Defer（低 ROI / 高风险，本轮不做）

| ID | 项 | 现状 | 不做理由（ROI 判定） |
|---|---|---|---|
| D-1 | `industryConfigService` 19 处裸 SQL 收口为 Repository | 工作正常，无缺陷 | 改造成本 >> 收益；属"为整洁而解耦"典型低 ROI，维持现状 |
| D-2 | `BlogList` 拆 `useBlogController` 合并 | 复用尚可 | 大改高风险，收益仅代码分层美观 |
| D-3 | 双概览（Dashboard / Overview）合并 | 各自独立可用 | 主观收益，无功能缺口；合并易引入回归 |
| D-4 | `useIndustryConfig` 单源收口 | 多页各自加载 | 大改高风险，当前无重复缺陷 |
| D-5 | URL→region 单源专项（后端 region 审计 + 22 单测迁移） | 与 #433 deferred 同源 | 需后端 region 语义审计 + 单测迁移，工作量与风险双高；独立专项，不混入本轮 |
| D-6 | Products 分屏重做 | 单页可用 | 主观收益，无阻塞缺陷 |
| D-7 | F2 其余前端 CRUD 大铺开（产品/博客/报告/分析手动 Create） | 仅品牌(#439)/报告(#442)已接通内联编辑；`POST /` 端点已在 analysis/reports/products/blogs 存在 | 大投入；其余实体无明确手动创建诉求 |
| D-8 | server 单测 / smoke 进真实 CI 门禁 | **server 单测已落地**：`test: vitest run` 127 例（17 文件，含 #品牌身份单源 brandIdentity.test.ts 6 例 + 可售状态 salability.test.ts 5 例 + 容量千分位 capacityParsing.test.ts 14 例 + 同币种可比价 comparablePrice.test.ts 4 例 + 产品区域归属 regionFromUrl.test.ts 6 例 + 站点接入 siteOnboarding.test.ts 5 例 + 代理挑战降级 proxyChallengeFallback.test.ts 1 例 + 主机熔断与请求预算 hostHealth/rateLimitCircuitBreaker 8 例 + 发现链路条件缓存 discoveryFetchCache.test.ts 9 例 + 共享令牌桶 hostHealth +3 例 + 数据验证状态 4 例 + 运行时出口 proxyRuntime.test.ts 5 例 + 日志 URL 脱敏 safeLogUrl.test.ts 4 例），且已进 CI（Gate 3.5）；smoke 仍不进 CI | smoke 无种子数据不稳定，维持本地闸门（见 TEST_STRATEGY D.4） |
| D-9 | 分析引擎 / 报告生成 / WS 服务端逻辑补自动单测 | 仍无覆盖 | 需先建稳定 fixture；当前靠 gate 的 verify 脚本「事实契约」兜底 |

## 二、已知挂账（known issues，非阻塞）

| ID | 项 | 来源 | 备注 |
|---|---|---|---|
| K-1 | `crawlProgressStore.startCrawl`（旧 WS 路径）已成 known-dead 导出 | 阶段3 L4-2 修复后无调用方 | 保留不动；移除需先确认无脚本/测试引用 |
| K-2 | `Report.status` 类型联合（`pending/completed/failed/generating`）与真实库值（`manual/generated` 等）不一致 | 阶段4 CR5-1 | 用 `as Report['status']` 断言绕过，未扩大不一致；建议后续放宽 `status: string` |
| K-3 | `smoke:ui` 未覆盖"强制 fetch 失败"分支 | 阶段2 P2-c 既有 | `ErrorState` 渲染靠类型 + 人工核对 |
| K-4 | `crawl:started` WS 兜底与 REST `setActiveTask` 两路均可能置 `activeTaskId`，依赖幂等守卫 | 阶段3 L4-2 | 已 `if (pollerTimer) return` 防重复，无副作用 |
| K-5 | 文档自愈无自动化（已补 `scripts/audit-docs.cjs` 作最小护栏） | 阶段1 二次漂移根因 | ✅ 2026-09-21 已修（期望值回填 91/38/29/15）；每阶段落地须同步回填文档，防第四次漂移 |
| K-6 | **数据新鲜度**：Bluetti 已于 2026-10-20 刷新（419/419 入库，产品 424→460）；**Jackery / EcoFlow / Anker 仍停留在 2026-08-31** | 2026-10-20 实测 | 非代码缺陷，属运营侧未触发。恢复方式：数据采集页按站点勾选启动（代理不可达时会自动降级直连，无需先修代理） |
| K-7 | 残留同名重复 **194 组**（跨店铺 105 / 同店铺不同 handle 89） | 2026-09-09 复核 | **非缺陷**：同 handle 重复 **0 组** → dedup 命名空间缺陷未复发；残留为多 listing / 跨店铺的正常多样性，不需治理 |
| K-8 | ✅ **已修（2026-10-20）**：① 代理不可达自动降级直连（`proxyConfig.ts` `markProxyUnreachable`/`isProxyUnreachable`，TTL 5min 自动复探，env `CRAWL_PROXY_AUTO_DIRECT=0` 可关）；② vitest 单线程池（`singleThread:true`）消除 SSR 缓存并发写 EPERM；③ 死链（重定向循环）快速失败。实证：Bluetti US 爬取 0 → **419/419**（产品 424→460）；client 110/110、server 127/127（原 53，+#品牌身份单源 6 例 + #可售状态 5 例 + #容量千分位 14 例 + #同币种可比价 4 例 + #产品区域归属 6 例 + #站点接入 5 例 + #代理挑战降级 1 例 + #主机熔断与请求预算 8 例 + #发现链路条件缓存 9 例 + #共享令牌桶 3 例 + #数据验证状态 4 例 + #运行时出口 5 例 + #日志 URL 脱敏 4 例）连跑零 EPERM | 2026-10-20 | 双端测试改单线程池；client `setup.ts` 兜底 exit 加 `VITEST_SINGLE_THREAD` 开关（单线程下会被判 uncaught exception） |
| K-9 | **Bluetti 站点侧死链**：一批 `/products/*` 302 指向自身形成死循环（`bulk-sale-*`、`c10`、`bluetti-ac70p`、`manual-transfer-switch-*`；07-25 同批 URL 尚有成功结果文件 → 站点回归） | 2026-10-20 实证 | **非本项目 bug**。已做快速失败止损（`redirect count exceeded` 不重试）。若要进一步收口，可在发现阶段用 `redirect:'manual'` 预筛，但会多一次请求，暂不做 |

## 三、自动护栏

- `scripts/audit-docs.cjs`：4 项数字断言（test:client 110/110、smoke EXPECTED_CHECKS 38、smoke `check()` 调用点 29、gate STEPS 15 条 = 合计 16），文档/脚本漂移即非零退出。
  ⚠️ **2026-09-21 修复**：期望值长期停在阶段2旧数字（35/22/20/8），与实际 91/38/29/14 脱节 → 脚本恒定 FAIL；
  又因它**不在 gate 的 15 步内**，gate 全绿也发现不了，漂移被静默掩盖（K-5 的第三次漂移）。已按实跑结果回填。
  **纪律：改用例数 / smoke 项 / gate 步骤时，必须同步改 `audit-docs.cjs` 与本行。**
- `scripts/gate.mjs`：smoke 改三态（PASS / SKIPPED / FAIL）；SKIPPED 仅 `ALLOW_SKIP_SMOKE=1` 允许，否则计 FAIL，关闭"未就绪静默跳过"流程漏洞（PR2）。
