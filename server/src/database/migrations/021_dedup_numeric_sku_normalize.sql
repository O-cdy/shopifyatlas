-- 021 · 纯数字 SKU 冒充 Shopify ID 的归正（#645 二轮）
-- ============================================================================
-- 【问题】
--   020 的判据是「source_product_id 必须是 6 位以上纯数字」，这条规则拦住了
--   handle（canvas-bag）与短型号（522），但**拦不住商家自编的纯数字 SKU**：
--     eufy 赠品 99024000002 / 99020000001 / 99007000002
--   它们 11 位纯数字、满足 020 的正则，被当成 Shopify product_id 占住 P: 通道。
--
-- 【判据】
--   Shopify 的 product_id 与 URL handle 是两套彼此独立的编号，不会相等。
--   若 source_product_id 与 URL 末段 handle 同值，则它必然是 handle/SKU。
--   该判据已同步进 shared/src/identity.ts 的 isShopifyNumericId(v, urlHandle)，
--   本迁移只是把同样的判据离线落到存量数据上（与 020 的分工一致）。
--
-- 【为什么不动 020 而要新开 021】
--   迁移由 _migrations 表追踪、只跑一次；020 已在生产库应用过，改动它不会重跑。
--   新判据必须以新迁移号落地，且必须幂等 + 带碰撞保护。
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 第 1 段：handle 缺失时，用原 spid 值回填 source_handle（保住可追溯标识）
--          与 020 第 1 段同理：清空 spid 前先把值挪到 handle，避免标识丢失。
-- ---------------------------------------------------------------------------
UPDATE products
SET source_handle = source_product_id
WHERE dedup_key LIKE 'P:%'
  AND (source_handle IS NULL OR TRIM(source_handle) = '')
  AND source_product_id IS NOT NULL
  AND (
       url LIKE '%/' || source_product_id
    OR url LIKE '%/' || source_product_id || '?%'
    OR url LIKE '%/' || source_product_id || '#%'
    OR url LIKE '%/' || source_product_id || '/%'
  );

-- ---------------------------------------------------------------------------
-- 第 2 段：把伪 ID 从 source_product_id 挪到 source_sku（信息不丢），然后清空 spid
--          仅当 source_sku 为空时才挪，避免覆盖真实 SKU。
-- ---------------------------------------------------------------------------
UPDATE products
SET source_sku = source_product_id
WHERE dedup_key LIKE 'P:%'
  AND (source_sku IS NULL OR TRIM(source_sku) = '')
  AND source_product_id IS NOT NULL
  AND (
       url LIKE '%/' || source_product_id
    OR url LIKE '%/' || source_product_id || '?%'
    OR url LIKE '%/' || source_product_id || '#%'
    OR url LIKE '%/' || source_product_id || '/%'
  );

UPDATE products
SET source_product_id = NULL
WHERE dedup_key LIKE 'P:%'
  AND source_product_id IS NOT NULL
  AND (
       url LIKE '%/' || source_product_id
    OR url LIKE '%/' || source_product_id || '?%'
    OR url LIKE '%/' || source_product_id || '#%'
    OR url LIKE '%/' || source_product_id || '/%'
  );

-- ---------------------------------------------------------------------------
-- 第 3 段：重算 dedup_key 到 H: 通道。
--
--   ⚠️ 前提不可省：`source_product_id IS NULL` —— 只有被第 2 段清空的伪 ID 行
--      才允许改通道。漏掉这个条件会把**所有** P: 通道行（即全部正常真 ID 行）
--      整体改写成 H:，唯一索引命名空间被打乱 —— 021 首版正是栽在这里，
--      被回归测试「真 ID 行不受影响」当场抓住。
--
--   ⚠️ 碰撞保护不可省：若目标 H: 键已被同品牌其它行占用，直接 UPDATE 会在
--      UNIQUE(brand_id, dedup_key) 上抛异常 → 迁移失败 → 服务启动即崩。
--      跳过而非合并：合并涉及子记录（变体/价格历史/博客关联）迁移，属于
--      数据修复脚本（scripts/repair_*.mjs）的职责，不在迁移里做。
-- ---------------------------------------------------------------------------
UPDATE products
SET dedup_key = 'H:' || TRIM(source_handle)
WHERE dedup_key LIKE 'P:%'
  AND (source_product_id IS NULL OR TRIM(source_product_id) = '')
  AND source_handle IS NOT NULL
  AND TRIM(source_handle) <> ''
  AND NOT EXISTS (
    SELECT 1 FROM products o
    WHERE o.brand_id = products.brand_id
      AND o.dedup_key = 'H:' || TRIM(products.source_handle)
      AND o.id <> products.id
  );

-- ---------------------------------------------------------------------------
-- 第 4 段：兜底 —— 经过前三段仍是 P: 通道却已无 spid 的行，按 handle → url 回退
--          （与 computeDedupKey 的优先级 P: > H: > U: 保持一致）
-- ---------------------------------------------------------------------------
UPDATE products
SET dedup_key = CASE
  WHEN source_handle IS NOT NULL AND TRIM(source_handle) <> '' THEN 'H:' || TRIM(source_handle)
  WHEN url IS NOT NULL AND TRIM(url) <> '' THEN 'U:' || TRIM(url)
  ELSE 'U:'
END
WHERE dedup_key LIKE 'P:%'
  AND (source_product_id IS NULL OR TRIM(source_product_id) = '')
  AND NOT EXISTS (
    SELECT 1 FROM products o
    WHERE o.brand_id = products.brand_id
      AND o.dedup_key = CASE
        WHEN products.source_handle IS NOT NULL AND TRIM(products.source_handle) <> '' THEN 'H:' || TRIM(products.source_handle)
        WHEN products.url IS NOT NULL AND TRIM(products.url) <> '' THEN 'U:' || TRIM(products.url)
        ELSE 'U:'
      END
      AND o.id <> products.id
  );
