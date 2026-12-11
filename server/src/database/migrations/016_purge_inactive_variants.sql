-- #571 清理 is_active=0 历史残留变体
-- 重爬时旧变体会被标记为 is_active=0（被新变体取代），长期堆积（实测 4528 行）。
-- variant_price_history.variant_id 设有 ON DELETE CASCADE，删除变体时其价格历史自动级联清除。
-- 重复执行安全：is_active=0 清零后再次执行为空操作。
DELETE FROM product_variants WHERE is_active = 0;
