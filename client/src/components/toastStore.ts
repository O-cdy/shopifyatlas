/**
 * 全局 Toast 消息总线（与 React 解耦的 pub/sub 单例）。
 *
 * 设计目的：让非 React 代码（如 axios 拦截器）也能触发全局提示，
 * 从而根除「点击后没有任何反馈」的体验问题。
 *
 * 用法：
 *   import { toast } from './toastStore';
 *   toast.error('请求失败'); toast.success('已保存');
 * React 侧由 <ToastProvider> 订阅并渲染。
 */

export type ToastType = 'success' | 'error' | 'warning' | 'info';

export interface ToastItem {
  id: number;
  type: ToastType;
  message: string;
  detail?: string;
  duration: number; // ms, <=0 表示常驻（需手动关闭）
}

type Listener = (t: ToastItem) => void;

const listeners = new Set<Listener>();
let idSeq = 0;

/* 阶段5(T6/P-UX-1)：同型同文案短窗去重。
 * 场景：axios 拦截器已对请求失败弹全局 error toast，页面 catch 再补一条
 * 同文案 toast 时会「双弹」。在总线层做 2.5s 窗口去重后，页面侧可以放心
 * 补 toast（覆盖非请求类异常），请求类异常则自动合并为一条。 */
const DEDUP_WINDOW_MS = 2500;
let lastKey = '';
let lastAt = 0;

/** 触发一条 toast（内部方法，供 emit* 调用） */
function emit(message: string, type: ToastType, duration: number, detail?: string): void {
  const key = `${type}:${message}`;
  const now = Date.now();
  if (key === lastKey && now - lastAt < DEDUP_WINDOW_MS) return;
  lastKey = key;
  lastAt = now;
  const item: ToastItem = { id: ++idSeq, type, message, detail, duration };
  listeners.forEach((l) => l(item));
}

/** React 侧订阅，返回取消订阅函数 */
export function subscribeToast(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** 命令式 API —— 任意位置（含拦截器）直接调用 */
export const toast = {
  success: (message: string, duration = 4000) => emit(message, 'success', duration),
  error: (message: string, duration = 6000) => emit(message, 'error', duration),
  warning: (message: string, duration = 5000) => emit(message, 'warning', duration),
  info: (message: string, duration = 4000) => emit(message, 'info', duration),
};

export default toast;
