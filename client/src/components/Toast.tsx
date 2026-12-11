/**
 * 全局 Toast UI + Provider。
 *
 * - 订阅 toastStore 的消息队列并渲染于视口右上角（固定层，不被页面内容遮挡）。
 * - 自动消失（按 item.duration）；可手动关闭。
 * - 最多同屏展示 4 条，超出自动丢弃最旧的，避免刷屏。
 * - 任何位置（含 axios 拦截器）调用 toast.error(...) 都会在此呈现，
 *   从而根除「点了没反应 / 失败静默」的体验问题。
 */
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { subscribeToast, type ToastItem, type ToastType } from './toastStore';
import './Toast.css';

const ICONS: Record<ToastType, React.ReactNode> = {
  success: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 6L9 17l-5-5" />
    </svg>
  ),
  error: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M18 6L6 18M6 6l12 12" />
    </svg>
  ),
  warning: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 9v4M12 17h.01M10.3 3.9L2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
    </svg>
  ),
  info: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 16v-4M12 8h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z" />
    </svg>
  ),
};

const MAX_VISIBLE = 4;

function ToastCard({ item, onClose }: { item: ToastItem; onClose: (id: number) => void }) {
  const [leaving, setLeaving] = useState(false);
  const timerRef = useRef<number | null>(null);

  const close = useCallback(() => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    setLeaving(true);
    // 等待退场动画后真正移除
    window.setTimeout(() => onClose(item.id), 200);
  }, [item.id, onClose]);

  useEffect(() => {
    if (item.duration > 0) {
      timerRef.current = window.setTimeout(close, item.duration);
    }
    return () => { if (timerRef.current) window.clearTimeout(timerRef.current); };
  }, [item.duration, close]);

  return (
    <div
      className={`toast toast--${item.type}${leaving ? ' toast--leaving' : ''}`}
      role={item.type === 'error' ? 'alert' : 'status'}
      onClick={close}
    >
      <span className="toast__icon">{ICONS[item.type]}</span>
      <div className="toast__body">
        <div className="toast__msg">{item.message}</div>
        {item.detail && <div className="toast__detail">{item.detail}</div>}
      </div>
      <button className="toast__close" aria-label="关闭" onClick={(e) => { e.stopPropagation(); close(); }}>×</button>
    </div>
  );
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  useEffect(() => {
    return subscribeToast((t) => {
      setItems((prev) => {
        const next = [...prev, t];
        // 保留最新 MAX_VISIBLE 条
        return next.slice(-MAX_VISIBLE);
      });
    });
  }, []);

  const remove = useCallback((id: number) => {
    setItems((prev) => prev.filter((x) => x.id !== id));
  }, []);

  return (
    <>
      {children}
      <div className="toast-container" aria-live="polite" aria-atomic="false">
        {items.map((t) => (
          <ToastCard key={t.id} item={t} onClose={remove} />
        ))}
      </div>
    </>
  );
}

export default ToastProvider;
