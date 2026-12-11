/**
 * useCrawlCompletionToast — 爬取完成摘要通知（阶段1 #449）。
 *
 * 订阅 crawlProgressStore 的进度真相源，检测「本次爬取由进行中转为终态」的瞬间，
 * 一次性弹出结果摘要 toast（成功/失败/取消）。挂载于 Layout 根级（与唯一 WS 连接同处），
 * 保持单连接纪律；store 仅作为数据源，本 hook 不污染其职责（解耦）。
 *
 * 去重：依赖 prevStage 快照，仅在 非终态→终态 的首次跳变触发，避免 WS 的
 * progress:update(done) 与 REST 对账轮询(done) 双信号重复弹窗。
 */
import { useEffect, useRef } from 'react';
import { useCrawlProgress } from '../store/crawlProgressStore';
import { toast } from '../components/toastStore';

export function useCrawlCompletionToast() {
  const { progress } = useCrawlProgress();
  const prevStage = useRef<string | null>(null);
  const wasActive = useRef(false);

  const stage = progress?.stage ?? null;
  const terminal = stage === 'done' || stage === 'error' || stage === 'cancelled';

  useEffect(() => {
    if (terminal && wasActive.current && prevStage.current && prevStage.current !== stage) {
      if (stage === 'done') {
        const done = progress?.productsCompleted ?? 0;
        const total = progress?.productsTotal ?? 0;
        toast.success(
          total ? `爬取完成 · 共 ${done} 个产品入库（合计 ${total}）` : `爬取完成 · 共 ${done} 个产品入库`
        );
      } else if (stage === 'error') {
        toast.error(`爬取失败：${progress?.message || '未知错误'}`);
      } else {
        toast.info('爬取已取消');
      }
    }
    prevStage.current = stage;
    wasActive.current = !!progress && !terminal; // 标记本次爬取曾处于进行中
  }, [stage, progress?.productsCompleted, progress?.productsTotal, progress?.message, terminal]);
}
