# 数据质量与获取准确性（唯一真相源）

> 校准日期：2026-11-30 · 本文取代此前 8 份分阶段审计文稿，后者仅作为决策过程档案存放于 `docs/archive/`。
> 结论以本文「当前结论」为准；档案中任何与本文冲突的表述均已作废。

## 0. 一句话结论

数据准确性的本质不是「多采几个字段」，而是**只用官方声明的事实，不为缺失值编造事实**。
可售状态、价格水位、类目归属都必须来自 Shopify 官方字段或明确标注为「未细分」；系统无权从库存、价格高低或默认分桶反推。

## 1. 当前结论（已落地口径）

| 主题 | 唯一口径 | 落点 |
|------|----------|------|
| 可售状态 | 公开端点只认 `variant.available`（布尔）；官方未声明时留 `null`，不臆造 | `server/src/crawler/productParser.ts` |
| 在线商店可用性 | JSON-LD `offers.availability` / `og:availability` 经统一解析；`OutOfStock` / `SoldOut` / `Discontinued` / `out of stock` 判不可售，`InStock` / `PreOrder` / `BackOrder` 判可售，未知返回 `null` | `server/src/crawler/extract/htmlExtract.ts#parseAvailability` |
| 哨兵价 | 品牌运营把不展示商品的标价写成 `999999` / `9999999.99` 属正常占位，不是脏数据；统一排除 `price >= 999999` | `shared/src/domain-constants.ts#MAX_REAL_PRODUCT_PRICE`，`PriceAnalyzer` / `DashboardRepository` 共用 |
| 均价与价差 | 只看 `0 < price < 999999` **且 `currency='USD'`**（本品唯一基准币种），本品与竞品同口径；任一侧无样本显示 `--`。不引入汇率换算、不造衍生字段 | `server/src/database/comparablePrice.ts#comparablePriceSql`，`PriceAnalyzer` / `DashboardRepository` / `SnapshotService` 共用；仪表盘 tooltip 已同步 |
| 有价占比 | 衡量数据完整性：`0 < price < 999999`，不限币种（与可比价口径刻意不同） | `comparablePrice.ts#pricedSql`，`DashboardRepository` / `SnapshotService` 共用 |
| 产品区域归属 | 以**产品自身 URL** 的明确市场信号（国家子域 / ccTLD / 路径市场码）为准；无信号才回退爬取任务区域，裸全球域兜底 US | `SiteDiscoverer.ts#inferRegionFromUrlStrict`，`productParser.ts#normalizeProduct` 单一落点 |
| 新站区域候选 | 只有两类候选算证据：① 用户给出的 URL；② 官方首页自声明且**带市场信号**的区域链接（host ccTLD / 国家子域 / 路径市场码）。硬编码的通用子域/路径清单只对 `BRAND_REGION_CONFIG` 里的已知品牌成立；未知品牌不猜测 | `SiteDiscoverer.ts#buildDiscoveryCandidates`；站点接入 quick 探测走 `probeCapabilities(..., {quick:true})` |
| 价格字符串格式 | Shopify 公开 `products.json` 各站均返回规范点号小数（实测 DE `4342.00` / FR `549.99` / UK `789.00`）；JSON-LD `offers.price` 为数值（DE `3699` / NL `477.9`）。`parsePrice` 只按美式逗号千分位解析，实测样本无误读，不臆造欧陆格式解析 | `classification.ts#parsePrice` |
| 子品类缺省 | 未细分产品落 `SubCategory.UNSPECIFIED`，绝不静默塞进「1-2 度电」桶 | `PriceAnalyzer.groupByDimensions` |
| Wh 容量解析 | 点/逗号/空格/NBSP 作千分位时按「后 3 位」判定并去掉；真小数（非 3 位）保持；空格千分位仅在单位前也有空格时启用；单位必须有右边界（`wh\b` / `watt.?hours?\b`），避免型号尾数 + `while` 误判 | `server/src/crawler/classification.ts#parseWhToKwh`，`extractCapacityKwh` 与 `classifyKwhSubCategory` 共用 |
| 竞品密钥 | 竞品站只走公开端点（Tier1/Tier2）；Storefront API（Tier3）仅本品可用，代码中按 `is_competitor` 硬闸门 | `server/src/crawler/storefrontApi.ts` |
| 行业配置来源 | 系统推断 / 人工确认两种，自动匹配到已有行业时不重复建配置 | `industryConfigService.ts`、`IndustryConfigModal.tsx`、`BrandsAndIndustries.tsx` |

**2026-11-30 数据状态**：按用户确认口径清空全部历史爬取业务数据与报告快照，`products` / `price_history` / `variant_price_history` / `blogs` / `crawl_tasks` / `reports` / `daily_stats_snapshot` 等归零；保留 `brands` / `brand_sites` / `industry_configs`。清理前一致性快照：`data/db/intelligence_bk_preclean_2026-11-30T11-12-26.db`。旧快照口径不可比，已从活库移除，不再参与分析。

## 2. 老坑沉淀（已验证，勿重犯）

| 坑 | 真因 | 规避 |
|----|------|------|
| `available` 三处臆造 | `v.available ?? (v.inventory_management !== null)` 与 `variant.available ?? true` 把「未知」写成「可售」 | 只透传官方布尔，其余 `null` |
| Schema.org 可用性正则写错 | `/OutStock| SoldOut/i` 少了 `Of`，导致 `OutOfStock` / `SoldOut` / `Discontinued` 全被判可售 | 用 `(OutOfStock|SoldOut|Discontinued|out\s*of\s*stock)` 显式匹配 |
| 天价污染均价 | 14 条哨兵价（全 Anker）把在售均价从 $1,621 抬到 $33,535 | 官方 `price` 字段统一阈值过滤，不造衍生 flag |
| 多币种混算均价 | 竞品站并存 USD/EUR/GBP/CAD/AUD；全区域竞品均价混算 $1,628.71 vs 同币种 $1,832.45（低估 11.1%）；`SnapshotService` 写路径仍只过滤 `price>0`，与读路径口径不一致 | 读/写/分析三条路径统一走 `comparablePriceSql`；快照与已落库历史一并失效 |
| 产品 region 继承种子站 | 全球域详情页链到 `/de/` `/fr/` 等市场，旧实现把产品 region 直接取任务 region；备份库 89 条 EUR/CAD/GBP 产品被标 US | 归一化时以产品 URL 的明确市场信号为准；严格版推断在无信号时返回 `null`，不用 `US` 兜底吞掉任务区域 |
| 新站接入套用已知品牌清单 | 任意新站都按 19 个通用子域 + 10 个路径猜区域；keychron 实测 31 候选中 19 个不存在，每个 DNS 失败还等 1s 退避 + 1s 限速，`discoverForBrand` 单独耗时 35.6s，叠加能力探测 49s > 前端 30s 超时 | 未知品牌只探主站 + 官方自声明区域链接；quick 探测跳过博客/cart，并以 `products.json` 为充分证据先返回；实测 49.0s → 11.2s |
| 区域链接只凭品牌 token | 把 `launcher.` / `affiliate.` / `help-center.` 等服务子域当成区域站（实测误建 3 条告警） | 必须有 host 市场信号或路径市场码；`launcher.` / `affiliate.` 无信号一律拒绝 |
| 代理自身挑战当站点挑战 | ScraperAPI 出口的 Cloudflare 也下发 `cf-mitigated`；旧逻辑在代理上耗 3s+6s 退避、永不降级直连，直连本可 200 的 `products.json` 被误判「非 Shopify」 | `PolitenessPolicy.fetchWithRetry`：`usedProxy && isBotChallenge` → `markProxyUnreachable()` 后立即直连重试，不消耗目标站挑战配额 |
| 限流被多阶段重试放大 | 429 / Cloudflare 挑战在探测、首页、站点发现各阶段各自退避，累计 >30s 且持续刺激对方 | `hostHealth.ts` 单一状态源：第一次 429/挑战即写 host cooldown（尊重 `Retry-After`，默认上限 15min），后续所有路径短路；`/sites/discover` 单次预算 ≤10 请求 |
| 限流误报成非 Shopify | 挑战态下能力探测拿不到信号，旧返回「非 Shopify 建站」 | `UrlDiscoverResult.status` 区分 `rate_limited` / `challenged` / `non_shopify` / `budget_exceeded`，前端显示倒计时并禁止重复提交 |
| 请求节奏像机器 | 固定间隔 + 发现路径无视 robots `Crawl-delay`，容易被 WAF 当成脚本指纹 | `hostHealth.reserveHostSlot` 共享令牌桶（先预约再等待、±25% 抖动、100ms 下限）；`PolitenessPolicy.effectiveGapMs` **仅发现路径**读 `Crawl-delay`（受 `CRAWL_DISCOVERY_DELAY_CAP_MS` 上限），价格爬取维持 `minGapMs` |
| 发现证据反复全量下载 | 首页 / `products.json?limit=1` 每次接入都重下，既慢又刺激对方 | `discoveryFetchCache` 仅在发现作用域做 ETag / `Last-Modified` 条件缓存：fresh 命中零网络；304 用保留的 stale 正文合成 200（TTL 到期条目留 24h 供再验证）。**价格主链路不进缓存**，旧价绝不喂给 products / price_history / 快照 |
| 冷却态冒充「数据已验证」 | 旧前端只说「冷却中」，用户无法判断已有数据是刚取证还是几个月前 | `hostHealth.getHostVerification()` 三态 `fresh/stale/cooldown` + `lastSuccessAt`；只在真实网络 200/304 时刷新（缓存命中不刷新），带 `source=tier1-direct/tier2-proxy` 标明阶梯；接入摘要显示「待验证（旧证据）/限流冷却中」与取证日 |
| 配置生效 ≠ 实际走代理 | 代理不可达降级、Anker bypass 时 UI 仍显示「当前生效」，运营误判流量出口 | `getProxyRuntimeStatus()` 暴露 `none/proxy/bypass/degraded-direct` + 原因 + 脱敏标签 + 复探剩余；`/api/settings/proxy/runtime`，设置页显示「实际出口」 |
| 429 只在单测覆盖 | 熔断逻辑靠 vitest mock 验证，gate 绿不代表真实 HTTP 429 端到端行为正确 | `scripts/ratelimit-verify.ts` 起本地 mock 429 + `Retry-After`，真实调 `discoverForUrl()` 断言首次即停、冷却期零请求、无脏落库；gate 第 15 步 |
| 失败 URL 带凭据进日志 | 爬虫打印失败 URL，query 中 `token`/`api_key` 会落盘并随 traceback 暴露 | `safeLogUrl()` 剥离 userinfo + 敏感 query 置 `***`；`PolitenessPolicy` 全部完整 URL 日志点改走该单源 |
| 运行时状态靠翻日志 | 限流冷却 / 缓存命中 / 出口策略散落各处，排障需跨多个日志 | `GET /api/system/metrics` 一次聚合三态，只读无副作用 |
| 未细分产品被塞进「1-2 度电」 | `subCat = sub_category || KWH_1_2`，把 667 条未细分样本固化为错误桶 | 缺省落 `UNSPECIFIED` |
| Wh 容量千分位 | 旧正则只认小数点：欧式 `1.024 Wh`→0.001024（差 1000 倍）、美式 `1,024 Wh`→0.024（差 42 倍）、法式 `1 024 Wh`→0.024；备份库 104 条小容量中 101 条受影响 | 统一走 `parseWhToKwh`；14 例回归锁死三种分隔符 + 真小数 + 型号数字边界 |
| 单位无右边界 | `wh` 未加 `\b`，把 "E10 while..." 的型号尾数 10 + 单词前两位 Wh 读成 `10 Wh` → 0.01 kWh；本次 US 爬取实测 4 条（2 条储能机被塞进 1度电 桶） | 单位正则加右边界；4 条已按原始 JSON 回算修正（容量归 0、未细分），全量小容量异常归零 |
| 冒烟删真实数据 | `smoke-ui.mjs` 拿真实产品做内联编辑测试，改名 `SELFTEST_%` 后若 UI 还原失败（虚拟化竞态偶发），finally 用 `DELETE WHERE name LIKE 'SELFTEST_%'` 把整行真实产品连同关联 variant / history 删掉（实测误删 id=1050 `$10 Gift Card`） | 记录被编辑行 id + 原名，finally 按 id `UPDATE` 还原；`DELETE` 只针对自注入 fixture；开头自愈历史残留也改为按原始 JSON 还原而非删除 |
| 快照固化错误口径 | 37 张 `daily_stats_snapshot` 把 -38,530 的虚假价差固化了 4 个月 | 口径变更必须同时处理已落库快照；本次已随历史数据一并清空 |
| F0.5「补采 Schema.org 可用性」 | 挂在默认关闭的 HTML fallback 上，且能力早已有；等于重复造轮子并放大正则 bug | 跨项目借鉴前先 grep 自身代码，先问「多少站点真走这条路径」 |
| 隔壁 `inventory_quantity` 推 available | 库存量不是可售状态，旧副本做法已被新版纠正 | 不采纳；官方字段优先 |
| 品牌身份多处静态映射 | 改名/新增品牌时映射漂移 | `brands.brand_key` 单源（迁移 023）+ `brandKeys.ts` + 缓存失效 |
| 迁移后新增品牌漏写 `brand_key` | 迁移 023 是一次性回填；`SiteDiscoverer.upsertBrandForUrl` 建品牌列清单漏 `brand_key`，Keychron(#9, 2026-12-11 URL 接入隐式建行) 落 `NULL` → `identity()` 过滤该行 → `dispName` 回落原样 → 展示名 `Keychron` vs 执行键 `keychron` 大小写不等 → `scope mismatch` 阻断全量爬取 | L1 源头补列（`brandSlug(name)` 单源）；L2 迁移 024 回填存量 NULL；L3 `identity()` 用 name-slug 兜底（漏迁移也不漂移）；回归测试锁死 |
| 竞品 token 冲动 | Tier3 只适用本品，竞品站无密钥 | 已拒绝 5 次以上，永久否决，不再提 |

## 3. 仍待推进（按杠杆点排序）

1. **options 解析**：`p.options.map(String)` 产生 2,236 条 `[object Object]`；一行修复 + 定向重爬。
2. **metafields**：Shopify 公开 `/products.json` 不返回 metafields，当前 100% 空壳属结构性边界，只能文档化，不能靠"修复"解决。
3. **真实购物车价**：隔壁三项目有 `/cart.js` 成交价链路，本项目刻意不做（会引入请求副作用与合规成本），保持公开只读端点。
4. **Evidence 融合层**：多源证据一等公民是长期期权，当前 ROI 不足，不落地。

## 4. 决策过程档案

以下原始推演保留在 `docs/archive/`，仅供追溯，**不得作为当前口径引用**：

- `DATA_ACCURACY_AUDIT.md`（首轮审计，部分指标已作废）
- `DATA_ACCURACY_REDTEAM.md`（红队推翻原方案的五条反证）
- `DATA_ACCURACY_RIPPLE.md`（分流方案二阶/三阶推演）
- `DATA_ACCURACY_SALABILITY.md`（哨兵价业务事实，后续被官方字段偏好收敛）
- `DATA_ACCURACY_OFFICIAL_FIELDS.md`（删除三个衍生 flag 的决策）
- `DATA_ACCURACY_PEER_PROJECTS.md`（隔壁三项目在售状态维度复核）
- `DATA_ACCURACY_F05_RIPPLE.md`（F0.5 被推翻，改为修 F0.1 正则）
- `PRICE_PROJECTS_PARITY_AUDIT.md`（三项目能力对照）
- `BRAND_IDENTITY_PLANS.md`（A/B/C 三版方案，已作废；最终采用 `brand_key` 根治）
