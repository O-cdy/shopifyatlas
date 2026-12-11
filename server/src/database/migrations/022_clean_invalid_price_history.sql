-- 022 · 清理 price_history 中 price 为 0 或 NULL 的无效记录
-- ============================================================================
-- 【背景】
--   price_history 中累积了 price=0 或 NULL 的记录，来源包括：
--     - 服务类/赠品/保修类商品（Free Extended Warranty、Live Installation Support）
--     - 抓取失败或占位价格
--   这些记录没有分析价值，且会污染最低价/均价统计（PriceAnalyzer 虽已过滤
--   price > 0，但冗余数据仍占用存储并增加心智负担）。
--
-- 【策略】
--   直接删除 price IS NULL OR price = 0 的行。该操作幂等、可重复执行，
--   不会误伤任何有效价格点。被清理的产品仍保留在 products 表中，只是没有
--   价格历史记录 —— 对服务类商品这是合理状态。
-- ============================================================================

DELETE FROM price_history WHERE price IS NULL OR price = 0;
