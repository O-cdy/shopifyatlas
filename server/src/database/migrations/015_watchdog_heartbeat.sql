-- M1-C1：看门狗心跳列。
-- 每次进度更新（progress:update）时刷新 crawl_tasks.last_progress_at，
-- 看门狗（services/taskWatchdog.ts）据此判定「running 但超过 15 分钟无进度」的卡死任务并翻 failed。
-- 存量任务该列为 NULL，看门狗仅对「有心跳且超时」的任务生效，不影响历史记录。
ALTER TABLE crawl_tasks ADD COLUMN last_progress_at TEXT;
