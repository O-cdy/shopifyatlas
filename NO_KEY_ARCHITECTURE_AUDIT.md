# 第一阶段「零店铺密钥」设计一致性复核

> 日期：2026-11-30
> 触发：用户要求确认「第一阶段设计不依赖输入店铺密钥，走品牌暴露的 storefront 接口或 Next 前端渲染数据」，排查迭代是否走偏
> 结论：**实际未走偏（数据全走无密钥路径）；但发现一处结构性隐患（Tier3 无品牌闸门），已按根因即改加固。**

---

## 一、第一阶段设计意图（权威依据）

`PROJECT_CONSTITUTION.md` §6.8（2026-08 定稿）：

- **Shopify-only**：仅走 Shopify 标准通道 `/products.json`、`/products/{handle}.js`、`/cart.js`
- **反爬三阶段分级**：阶段间正交——前期文件一行不改、新增能力 env 门控、**无密钥即 no-op**
- **Tier3**：Storefront API 官方 token 通道，**仅限自家 Bluetti**
- **红线**：绝不索要竞品（Anker/Jackery/EcoFlow）的 Storefront token（已拒 5+ 次）

---

## 二、四条数据路径实证（全部零密钥）

| 路径 | 源码证据 | 密钥依赖 |
|---|---|---|
| ① `/products.json` 批量 | `BaseCrawler.ts:272` `fetchProductsViaShopifyJson`、`:297` 浏览器版 | ❌ 无 |
| ② `/products/{handle}.js` + `/cart.js` | `siteProbe.ts:28,30,104` 能力探测（`productStrategy`/`cartAvailable`） | ❌ 无 |
| ③ Next 前端渲染 `__NEXT_DATA__` | `BaseCrawler.ts:457-458` 注释「零 token 依赖」、`productParser.ts:514-524` | ❌ 无 |
| ④ JSON-LD / HTML | `htmlExtract.ts:138-158` JsonLdMatcher、`:164-198` HtmlMatcher | ❌ 无（文件头 `:13` 明写「零 token：只解析 HTML 字符串，不做任何网络请求」） |

`.env` 实证：**无任何 `SHOPIFY_STOREFRONT_TOKEN*` 配置**（grep 计数 0）。
→ Tier3 恒 no-op，所有历史与当前数据均来自上述四条公开/前端渲染路径。**迭代未走偏。**

---

## 三、发现的结构性隐患（宪法与代码不一致）

| 项 | 宪法 §6.8 | 代码原状 |
|---|---|---|
| Tier3 品牌范围 | **仅限自家 Bluetti** | `BaseCrawler.ts:245` 仅 `if (isStorefrontEnabled(this.brand))`，`isStorefrontEnabled` 只判 token 是否配置，**无品牌判断** |

风险：若有人给 Anker/Jackery/EcoFlow 配了 token（哪怕是误配），系统会静默走官方授权通道，触犯「绝不索要竞品 token」红线。
这与之前品牌身份根因同类——**靠「不配 token」的纪律维持，而非代码结构强制**。

历史旁证（`.workbuddy/memory/2026-08-06.md`）：用户已明确「无竞品 Storefront token」，原「注入 `SHOPIFY_STOREFRONT_TOKEN_ANKER` 触发 live」结论作废；Tier3 对竞品场景本质不可激活。**纪律已确认，但代码闸门缺失。**

---

## 四、根因即改：加代码级品牌闸门

按项目铁律「发现架构级根因就当场改掉」，已实施：

| 文件 | 改动 |
|---|---|
| `server/src/crawler/storefrontApi.ts:21-31` | 新增 `isOwnBrand(brand)`：用 `getRuntimeBrandPairs()` 的 `is_competitor` 单源判定本品，**不硬编码品牌名**（保持本品解耦设计）|
| `:55` | `isStorefrontEnabled` 加 `if (!isOwnBrand(brand)) return false`——竞品即使配 token 也 no-op |
| `:170` | `fetchStorefrontProductsRaw` 双保险守卫（防绕过 enabled 直接调用）|
| `scripts/storefront-api-verify.ts` | 新增 5 条断言：竞品 Anker/EcoFlow/Jackery 配 token 仍 false、本品 Bluetti 配 token 才 true、竞品 fetch 瞬时 null 不触网 |

**符合正交性**：只在 Tier3 通道加门，Tier1/Tier2 公开路径一行未改；DB 异常时 `getRuntimeBrandPairs` 回落静态种子，Anker 仍判竞品，闸门不失效。

---

## 五、验证结果

| 闸门 | 结果 |
|---|---|
| build:server | exit 0 |
| storefront-api-verify | **36/36**（含 5 条新增品牌闸门断言）|
| gate | **15/15** 全绿 |

红线断言实证输出：
```
✅ 竞品 Anker 即使配全局 token → isStorefrontEnabled 仍 false
✅ 竞品 EcoFlow / Jackery 即使配全局 token → false
✅ 本品 Bluetti 配 token → true
✅ 竞品配 token → fetch 仍瞬时返回 null（未触网）
[WARN] [anker] Storefront API 对竞品站禁用（宪法 §6.8 红线），保持公开端点通道
```

---

## 六、结论

1. **迭代没有走偏**：实际数据获取 100% 走零密钥的四条路径，`.env` 无任何 Storefront token，与第一阶段设计一致。
2. **补齐了一处结构性缺口**：Tier3 从「纪律约束」升级为「代码强制」，宪法 §6.8 与实现现已一致。
3. **未触碰任何密钥**：本次复核与修复全程未配置、未索要、未使用任何店铺密钥——红线全程遵守。

方法论沉淀：**设计意图要从「没配密钥所以没触发」升级为「配了密钥也不能触发」**——前者是运气，后者是架构。这与品牌身份从「注释约定」到「brand_key 字段」的根治思路一致。
