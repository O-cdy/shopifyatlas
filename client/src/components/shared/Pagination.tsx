/**
 * 通用分页器组件（F1）
 *
 * 服务端分页 UI：上一页 / 页码按钮（带省略号） / 下一页 + 显示范围文字。
 * 纯受控组件：父组件管理 currentPage / totalPages / pageSize。
 *
 * 用法：
 *   <Pagination
 *     current={page}
 *     total={totalPages}
 *     pageSize={pageSize}
 *     totalItems={total}
 *     onChange={p => setPage(p)}
 *     onPageSizeChange={sz => setPageSize(sz)}
 *   />
 */

import { useMemo } from 'react';

interface PaginationProps {
  /** 当前页码（从 1 开始） */
  current: number;
  /** 总页数 */
  total: number;
  /** 每页条数 */
  pageSize: number;
  /** 总记录数（用于显示 "显示 m-n / 共 N 条"） */
  totalItems: number;
  /** 页码切换回调 */
  onChange: (page: number) => void;
  /** 每页条数切换回调（可选，不传则不渲染条数选择器） */
  onPageSizeChange?: (size: number) => void;
  /** 可选的每页条数选项 */
  pageSizeOptions?: number[];
}

/** 生成页码数组 + 省略号标记 */
function buildPages(current: number, total: number): Array<number | 'ellipsis'> {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);

  const pages: Array<number | 'ellipsis'> = [];
  // 始终显示第 1 页
  pages.push(1);

  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);

  if (start > 2) pages.push('ellipsis');
  for (let i = start; i <= end; i++) pages.push(i);
  if (end < total - 1) pages.push('ellipsis');

  // 始终显示最后一页
  pages.push(total);
  return pages;
}

const btnStyle: React.CSSProperties = {
  minWidth: 30,
  height: 28,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: 6,
  border: '0.5px solid #d1d5db',
  background: '#fff',
  color: '#374151',
  fontSize: 12,
  cursor: 'pointer',
  padding: 0,
  fontFamily: 'inherit',
};

const activeBtnStyle: React.CSSProperties = {
  ...btnStyle,
  background: '#eff6ff',
  color: '#0369a1',
  borderColor: '#378ADD',
  fontWeight: 500,
};

const disabledBtnStyle: React.CSSProperties = {
  ...btnStyle,
  opacity: 0.4,
  cursor: 'not-allowed',
};

export function Pagination({
  current, total, pageSize, totalItems,
  onChange, onPageSizeChange, pageSizeOptions = [20, 50, 100],
}: PaginationProps) {
  const pages = useMemo(() => buildPages(current, total), [current, total]);

  const start = totalItems === 0 ? 0 : (current - 1) * pageSize + 1;
  const end = Math.min(current * pageSize, totalItems);

  return (
    <div style={{
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      padding: '10px 4px',
      borderTop: '0.5px solid #e5e7eb',
      fontSize: 12,
      color: '#6b7280',
    }}>
      {/* 左侧：显示范围 */}
      <span>
        显示 {start}–{end} / 共 {totalItems} 条
      </span>

      {/* 右侧：分页控件 */}
      <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
        {/* 每页条数选择器 */}
        {onPageSizeChange && (
          <>
            <span style={{ marginRight: 4 }}>每页</span>
            <select
              value={pageSize}
              onChange={e => onPageSizeChange(Number(e.target.value))}
              style={{
                padding: '3px 6px',
                borderRadius: 6,
                border: '0.5px solid #d1d5db',
                fontSize: 11,
                width: 54,
                background: '#fff',
                fontFamily: 'inherit',
              }}
            >
              {pageSizeOptions.map(opt => (
                <option key={opt} value={opt}>{opt}</option>
              ))}
            </select>
          </>
        )}

        {/* 上一页 */}
        <button
          onClick={() => onChange(current - 1)}
          disabled={current <= 1}
          style={current <= 1 ? disabledBtnStyle : btnStyle}
        >
          &lt;
        </button>

        {/* 页码按钮 */}
        {pages.map((p, i) =>
          p === 'ellipsis' ? (
            <span key={`el-${i}`} style={{ fontSize: 12, color: '#9ca3af', padding: '0 2px' }}>…</span>
          ) : (
            <button
              key={p}
              onClick={() => onChange(p)}
              style={p === current ? activeBtnStyle : btnStyle}
            >
              {p}
            </button>
          )
        )}

        {/* 下一页 */}
        <button
          onClick={() => onChange(current + 1)}
          disabled={current >= total || total === 0}
          style={current >= total || total === 0 ? disabledBtnStyle : btnStyle}
        >
          &gt;
        </button>
      </div>
    </div>
  );
}
