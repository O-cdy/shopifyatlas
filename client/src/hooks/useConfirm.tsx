/**
 * 共享确认弹窗 Hook（替代 window.confirm，统一全站破坏性操作的确认 UX）。
 *
 * 用法：
 *   const { confirm, dialog } = useConfirm();
 *   confirm({ title, message, danger: true, onConfirm: async () => { ... } });
 *   {dialog}   // 在组件 JSX 末尾渲染
 *
 * 与 CrawlManagement 既有的局部状态写法行为一致：弹窗受控、ESC/遮罩关闭、
 * 确认后执行 onConfirm、完成后自动关闭（异常由全局 axios 拦截器弹 toast，弹窗照常关闭）。
 */
import { useState, useCallback } from 'react';
import { ConfirmDialog } from '../components/shared/ConfirmDialog';

export interface ConfirmOptions {
  title: string;
  message: string;
  danger?: boolean;
  onConfirm: () => void | Promise<void>;
}

export function useConfirm() {
  const [opts, setOpts] = useState<(ConfirmOptions & { open: boolean }) | null>(null);

  const close = useCallback(() => setOpts(null), []);

  const confirm = useCallback((o: ConfirmOptions) => {
    setOpts({ ...o, open: true });
  }, []);

  const dialog = opts ? (
    <ConfirmDialog
      open={opts.open}
      title={opts.title}
      message={opts.message}
      danger={opts.danger}
      onConfirm={async () => {
        try {
          await opts.onConfirm();
        } catch {
          /* 失败已由全局拦截器弹 toast */
        } finally {
          close();
        }
      }}
      onCancel={close}
    />
  ) : null;

  return { confirm, dialog, close };
}
