/**
 * useWindowing —— 窗口化（虚拟滚动）共享 Hook（阶段2 #436）。
 *
 * 收敛 BrandTable(A2) 与 SeoTable 两份近乎相同的「实测行高 offsets + overscan 窗口」实现，
 * 行为逐字节等价（编辑态暂停虚拟化、数据集切换复位、变高行实测均保留）。
 *
 * 设计要点：
 * - defaultHeight(i) 经 ref 稳定，避免每次渲染重算 offsets（与 BrandTable 原 `getH` 闭包行为一致）。
 * - paused=true 时窗口退化为全量（BrandTable 编辑态暂停虚拟化，#322 侧根除）。
 * - resetSignal 变化（如区域切换）自动复位滚动与实测高度缓存，避免旧 offsets 错位（SeoTable 原行为）。
 * - 调用方仍自行渲染顶/底占位行（colCount 不同），本 hook 仅提供 offsets/total/startIndex/endIndex/measureRow。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export interface UseWindowingOptions {
  /** 总行数 */
  rowCount: number;
  /** 第 i 行默认（估计）高度；实测高度优先 */
  defaultHeight: (i: number) => number;
  /** 编辑态/其他需退化为全量渲染的场景；true 时窗口 = 全部行 */
  paused?: boolean;
  /** 该值变化时复位滚动与实测高度缓存（如数据集切换） */
  resetSignal?: unknown;
  /** 窗口上下额外渲染行数 */
  overscan?: number;
  /** 视口初始高度估计 */
  initialViewportH?: number;
}

export interface UseWindowingResult {
  scrollRef: React.RefObject<HTMLDivElement>;
  scrollTop: number;
  setScrollTop: (n: number) => void;
  offsets: number[];
  total: number;
  /** 可见区间起点（含） */
  startIndex: number;
  /** 可见区间终点（含） */
  endIndex: number;
  /** 行 ref 回调，用于实测高度 */
  measureRow: (i: number) => (el: HTMLTableRowElement | null) => void;
  /** 复位滚动与实测缓存 */
  reset: () => void;
}

export function useWindowing(opts: UseWindowingOptions): UseWindowingResult {
  const { rowCount, defaultHeight, paused = false, resetSignal, overscan = 6, initialViewportH = 600 } = opts;

  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(initialViewportH);
  const [heights, setHeights] = useState<number[]>([]);

  // 视口高度随容器尺寸变化（ResizeObserver），保持与原实现一致
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => setViewportH(el.clientHeight || initialViewportH);
    update();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }
    return undefined;
    // initialViewportH 稳定（调用方传常量），无需重复绑定
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const defaultHRef = useRef(defaultHeight);
  defaultHRef.current = defaultHeight;

  const offsets = useMemo(() => {
    const offs = [0];
    for (let i = 0; i < rowCount; i++) offs.push(offs[i] + (heights[i] ?? defaultHRef.current(i)));
    return offs;
    // heights/rowCount 变化即重算；defaultHeight 经 ref 稳定
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowCount, heights]);
  const total = offsets[offsets.length - 1];

  // 可见区间（带 overscan）；编辑态下退化为全量区间
  let start = 0;
  let end = rowCount - 1;
  if (!paused && rowCount > 0) {
    start = 0;
    while (start < rowCount && offsets[start + 1] <= scrollTop) start++;
    end = start;
    while (end < rowCount && offsets[end] < scrollTop + viewportH) end++;
    start = Math.max(0, start - overscan);
    end = Math.min(rowCount - 1, end + overscan);
  }
  const startIndex = start;
  const endIndex = end;

  /* ---- 行高实测的「帧批量刷写」 ----
   * 此前每行 ref 回调各自 setHeights → 一次 commit 内 N 次状态更新，且因
   * defaultHeight 为高估值(如 BrandTable ROW_H=52 > 实测行高)，每轮实测都会让
   * offsets 收缩、视口塞进更多行 → 窗口逐轮「蠕动」扩张 → 每轮都是 commit 阶段的
   * 嵌套更新。行数少时蠕动撞到 rowCount 天花板即止；行数大（品牌分组全量 900+ 行、
   * 或编辑态 paused 全量渲染）时蠕动轮数会突破 React 的 50 次嵌套上限，直接抛
   * 「Maximum update depth exceeded … in <tr>」并卸载整棵子树。
   * 改为：ref 回调只写入 pending（不触发渲染），每帧合并成 1 次 setHeights，
   * 状态更新从 commit 阶段移到独立帧任务 → 嵌套计数器永不累积，收敛语义不变。 */
  const pendingRef = useRef<Map<number, number>>(new Map());
  const rafRef = useRef<number | null>(null);

  const flushHeights = useCallback(() => {
    rafRef.current = null;
    const pending = pendingRef.current;
    if (pending.size === 0) return;
    const entries = Array.from(pending);
    pending.clear();
    setHeights(prev => {
      let changed = false;
      const n = prev.slice();
      for (const [i, h] of entries) {
        if (n[i] !== h) { n[i] = h; changed = true; }
      }
      return changed ? n : prev;
    });
  }, []);

  const scheduleFlush = useCallback(() => {
    if (rafRef.current != null) return;
    rafRef.current = typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame(flushHeights)
      : (setTimeout(flushHeights, 0) as unknown as number);
  }, [flushHeights]);

  // 卸载时取消挂起的刷写，避免对已卸载组件 setState
  useEffect(() => () => {
    if (rafRef.current != null) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafRef.current);
      else clearTimeout(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const measureRow = useCallback(
    (i: number) => (el: HTMLTableRowElement | null) => {
      if (!el) return;
      const h = Math.round(el.getBoundingClientRect().height);
      if (h <= 0) return;
      pendingRef.current.set(i, h);
      scheduleFlush();
    },
    [scheduleFlush],
  );

  const reset = useCallback(() => {
    // 先丢弃挂起的实测值，避免复位后被旧数据集的高度回填
    pendingRef.current.clear();
    if (rafRef.current != null) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafRef.current);
      else clearTimeout(rafRef.current);
      rafRef.current = null;
    }
    setHeights([]);
    setScrollTop(0);
    scrollRef.current?.scrollTo?.({ top: 0 });
  }, []);

  // 数据集切换 → 复位（首次挂载也复位，无害）
  useEffect(() => {
    reset();
    // 仅 resetSignal 变化触发；reset 为稳定引用
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetSignal]);

  return { scrollRef, scrollTop, setScrollTop, offsets, total, startIndex, endIndex, measureRow, reset };
}
