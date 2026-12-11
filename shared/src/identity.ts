/**
 * 产品身份判定 —— 跨层单一真相源（server 的 ProductRepository / productParser 共用）
 * ============================================================================
 * 【背景 · 血泪教训】
 *   `products.source_product_id` 语义上是 **Shopify 数字产品 ID**。
 *   但 HTML/LD-JSON 回退路径曾把 JSON-LD 的 `mpn`（营销型号，如 `A24321A1`）
 *   或从 URL 抽出的 `handle`（如 `canvas-bag`）写进该字段，于是
 *   `dedup_key` 落成 `P:canvas-bag`，与真 ID 的 `P:9610080911690` 分处两个命名空间
 *   → `UNIQUE(brand_id, dedup_key)` 形同虚设 → 同一商品并存多行。
 *   实测 Anker 因此产生 941 条重复副本（Bluetti 另 3 条），占 Anker 总量 41%。
 *
 * 【不变式】`P:` 前缀只承载 Shopify 数字 ID；handle / MPN 一律走 `H:` 通道。
 *   破坏该不变式即等于让唯一索引失效，故判定逻辑必须集中在此，禁止各处手写正则。
 * ============================================================================
 */

/** 从 `/products/{handle}` 形态的 URL 提取 handle（小写）。非该形态返回 ''。 */
export function handleFromUrl(url: unknown): string {
  if (typeof url !== 'string' || !url) return '';
  try {
    const seg = new URL(url).pathname.split('/').filter(Boolean);
    const last = seg[seg.length - 1] || '';
    return last.toLowerCase();
  } catch {
    // 相对 URL / 脏数据：退回纯字符串切割，忽略查询串与锚点
    const path = url.split(/[?#]/)[0].split('/').filter(Boolean);
    return (path[path.length - 1] || '').toLowerCase();
  }
}

/**
 * Shopify 数字产品 ID：6 位及以上纯数字。
 *
 * 为什么是 6 位：Shopify product_id 实际为 13~15 位量级；而 handle 是
 * 连字符分隔的小写词，几乎不可能满足「6 位以上纯数字」。实测库中 4 条
 * `spid = '522' / '555' / '535' / '521'`（PowerHouse 型号）正是被此规则拦下的
 * 伪 ID —— 它们虽全数字，却是 handle 而非 Shopify ID。
 *
 * 注意：不得用 JS 真值判断（`if (spid)`）替代，那会把 `'0'`、`''` 一起放过。
 *
 * ⚠️【反向判据 · #645 二轮】仅有「纯数字」还不够。商家自编的**纯数字 SKU**
 *   同样满足该正则（实测 eufy 赠品 `99024000002` / `99020000001` / `99007000002`，
 *   11 位纯数字，与 URL handle 完全相同），会被误判为 Shopify ID 而占用 `P:` 通道。
 *   Shopify 的 product_id 与 URL handle 是两套彼此独立的编号、不会相等，
 *   故：**若待判值与 URL handle 相同，则它必然是 handle/SKU，不是 product_id。**
 *   传入 `urlHandle` 即启用该判据；不传则退化为纯正则（保持旧行为兼容）。
 */
export function isShopifyNumericId(v: unknown, urlHandle?: unknown): v is string {
  if (typeof v !== 'string') return false;
  const s = v.trim();
  if (!/^\d{6,}$/.test(s)) return false;
  const h = typeof urlHandle === 'string' ? urlHandle.trim().toLowerCase() : '';
  if (h && s.toLowerCase() === h) return false; // 与 handle 同值 ⇒ 是 SKU 不是 ID
  return true;
}

/**
 * 计算产品稳定身份键 dedup_key。
 *
 * 优先级：`P:<数字 source_product_id>` > `H:<source_handle>` > `U:<url>`。
 * 与迁移 018/020 的 SQL 公式必须保持一致（任何一侧改动都要同步另一侧）。
 *
 * 兼容驼峰（CrawledProduct）与蛇形（DB 行 / create 入参）两种字段命名。
 */
export function computeDedupKey(p: {
  sourceProductId?: string | null;
  source_product_id?: string | null;
  sourceHandle?: string | null;
  source_handle?: string | null;
  url?: string | null;
}): string {
  const spid = p?.sourceProductId ?? p?.source_product_id;
  const handle = p?.sourceHandle ?? p?.source_handle;
  const url = p?.url;
  // 关键：非数字 ID 不得占用 P: 通道，否则与真 ID 行错开命名空间，唯一约束失效。
  // 显式 handle 优先；缺失时从 url 提取，以启用「纯数字 SKU 冒充 ID」的反向判据。
  const urlHandle = handleFromUrl(url);
  if (isShopifyNumericId(spid, handle || urlHandle)) return 'P:' + spid.trim();
  if (handle) return 'H:' + handle;
  // 走到这里说明 spid 存在却被反向判据否决（它是与 URL handle 同值的纯数字 SKU）。
  // 此时用 url 提取出的 handle 兜底成 H:，比退化到整条 U: 更稳定（URL 会变，handle 不变）。
  // 注意：无 spid 的正常回退路径不受影响，仍逐级到 U:。
  if (spid && urlHandle) return 'H:' + urlHandle;
  if (url) return 'U:' + url;
  return 'U:';
}
