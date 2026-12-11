-- P0（#645）：dedup_key 命名空间归一化 —— 让 `P:` 通道只承载 Shopify 数字产品 ID
-- ============================================================================
-- 【背景】
--   `products.source_product_id` 语义上是 Shopify 数字产品 ID。但 HTML/LD-JSON 回退路径
--   （productParser.ts）曾把 JSON-LD 的 mpn（营销型号，如 `A24321A1`）或 URL 抽出的
--   handle（如 `canvas-bag`）写进该字段，于是 dedup_key 落成 `P:canvas-bag`，
--   与真 ID 行的 `P:9610080911690` **错开命名空间** → UNIQUE(brand_id, dedup_key) 形同
--   虚设 → 同一商品并存多行。实测 Anker 因此累积 941 条重复副本（Bluetti 另 3 条），
--   占 Anker 总量 41%。
--
-- 【为什么 018 没解决】
--   018 只处理了「source_product_id 与 source_handle 均为 NULL」的孤儿行；这批是
--   **反过来**——值有，但填错了字段。故 018 覆盖不到。
--   注：018 第 3 段本身也会把 handle 写进 source_product_id（对无 ID 行）。此处不改 018
--   （已应用的迁移不会被重跑，改它只会让「存量库」与「新建库」行为分叉）；改为由本迁移
--   统一兜底归一，两种库的最终状态一致。
--
-- 【职责边界】
--   - 本迁移：离线、确定性、无网络依赖 —— 保证「P: 只装数字 ID」这一不变式在**任何库**成立。
--   - 联网把 handle 解析成真 ID（从而能合并掉重复副本）由一次性脚本
--     scripts/repair_handle_as_spid.mjs 负责，应先于本迁移执行。
--
-- 【公式一致性】与 @cia/shared 的 computeDedupKey 必须同步修改：
--   P:<数字 source_product_id>  >  H:<source_handle>  >  U:<url>
-- ============================================================================

-- 1) 先补 handle：若 source_handle 为空，用原 spid 值兜住，避免归一化后丢失可追溯标识。
--    写实依据：脏行实测 source_handle == source_product_id 为 941/941（100%）——
--    被错填进 ID 字段的那个值本身就是 handle，故此处回填是写实而非猜测。
--    副作用：第 1 步执行后，凡匹配第 2 步 WHERE 的行必有非空 handle，
--    因此第 2 步的 U: / U:missing- 分支实际不可达，仅作并发写入下的兜底保留。
UPDATE products
   SET source_handle = source_product_id
 WHERE source_product_id IS NOT NULL
   AND NOT (source_product_id GLOB '[0-9]*' AND length(source_product_id) >= 6)
   AND (source_handle IS NULL OR source_handle = '');

-- 2) 清出 P: 通道并重算 dedup_key。
--    ⚠️ 碰撞保护：若目标 dedup_key 已被同品牌其它行占用，则跳过该行（保留原状）。
--    缺此保护会触发 UNIQUE 约束异常 → 迁移失败 → 服务启动即崩。
--    （这类行由 repair 脚本的 collide 分类报告，交人工处理，本迁移不擅自处置。）
UPDATE products
   SET dedup_key = CASE
         WHEN source_handle IS NOT NULL AND source_handle <> '' THEN 'H:' || source_handle
         WHEN url IS NOT NULL AND url <> ''                     THEN 'U:' || url
         ELSE 'U:missing-' || id
       END,
       source_product_id = NULL
 WHERE source_product_id IS NOT NULL
   AND NOT (source_product_id GLOB '[0-9]*' AND length(source_product_id) >= 6)
   AND NOT EXISTS (
         SELECT 1 FROM products p2
          WHERE p2.brand_id = products.brand_id
            AND p2.dedup_key = CASE
                  WHEN products.source_handle IS NOT NULL AND products.source_handle <> '' THEN 'H:' || products.source_handle
                  WHEN products.url IS NOT NULL AND products.url <> ''                     THEN 'U:' || products.url
                  ELSE 'U:missing-' || products.id
                END
       );

-- 3) 不变式加固索引：加速「按品牌查某 dedup_key」与后续 repair 脚本的脏行扫描
CREATE INDEX IF NOT EXISTS idx_products_brand_dedup ON products(brand_id, dedup_key);
