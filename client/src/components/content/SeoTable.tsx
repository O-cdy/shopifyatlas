/**
 * SEO 元信息列表（合并自原数据查看页）
 *
 * B4（R-总-3）：自 pages/Products.tsx verbatim 搬移，行为等价，无任何逻辑改动。
 * 纯展示组件：接收产品列表，过滤出含 SEO 数据的行渲染表格。
 *
 * 阶段4(#434/P-UI-1)：接入虚拟滚动 —— 复用 BrandTable(A2) 已验证的
 * 「实测行高 offsets + overscan 窗口」模式。此前区域全量（pageSize:5000 口径，
 * 实际 1600+ 行）一次性全渲染导致展开面板明显卡顿；本组件只读、无内联编辑，
 * 无需 BrandTable 的「编辑态暂停虚拟化」分支，实现为其精简子集。
 */

import { useMemo } from 'react';
import type { Product } from '../../services/types';
import { EmptyState } from '../EmptyState';
import { useWindowing } from '../../hooks/useWindowing';

/** 行高估计值（首帧占位；实测后被真实高度覆盖，兼容关键词 chip 换行的变高行） */
const ROW_H = 42;
const OVERSCAN = 8;

export function SeoTable({ products }: { products: Product[] }) {
  const withSeo = useMemo(() => products.filter(p =>
    (Array.isArray(p.seo_keywords) && p.seo_keywords.length > 0) ||
    (p.description && p.description.trim().length > 0)
  ), [products]);

  /* ---- 虚拟滚动（阶段2 #436：收敛到 useWindowing 单源，行为等价 BrandTable A2 只读版） ---- */
  const {
    scrollRef, setScrollTop, offsets, total, startIndex, endIndex, measureRow,
  } = useWindowing({
    rowCount: withSeo.length,
    defaultHeight: () => ROW_H,
    overscan: OVERSCAN,
    initialViewportH: 460,
    resetSignal: withSeo,
  });
  const visible = withSeo.slice(startIndex, endIndex + 1);
  const measure = measureRow;

  if (withSeo.length === 0) {
    return (
      <div style={{ padding: 40, textAlign: 'center' }}>
        <EmptyState
          title="暂无 SEO 元信息"
          description="SEO 元信息（title、description、og 标签）会在产品详情抓取时自动采集。当前产品可能尚未包含完整的 SEO 数据。"
          icon={
            <svg width="48" height="48" viewBox="0 0 64 64" fill="none">
              <circle cx="32" cy="32" r="24" stroke="#e5e7eb" strokeWidth="2" fill="#f9fafb" />
              <circle cx="26" cy="28" r="5" stroke="#d1d5db" strokeWidth="2" />
              <path d="M38 42c-4-4-10-8-18-8M42 34c-2-2-4-4-8-4" stroke="#d1d5db" strokeWidth="2" strokeLinecap="round" />
            </svg>
          }
        />
      </div>
    );
  }

  return (
    <div
      className="table-scroll"
      ref={scrollRef}
      onScroll={(e) => setScrollTop((e.currentTarget as HTMLDivElement).scrollTop)}
      style={{ overflow: 'auto', maxHeight: 460 }}
    >
      <table className="data-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
        <thead>
          <tr style={{ background: '#f9fafb', borderBottom: '2px solid #e5e7eb' }}>
            <th style={{ padding: '10px 12px', textAlign: 'left', position: 'sticky', top: 0, zIndex: 2, background: '#f9fafb' }}>品牌</th>
            <th style={{ padding: '10px 12px', textAlign: 'left', position: 'sticky', top: 0, zIndex: 2, background: '#f9fafb' }}>产品</th>
            <th style={{ padding: '10px 12px', textAlign: 'left', position: 'sticky', top: 0, zIndex: 2, background: '#f9fafb' }}>关键词</th>
            <th style={{ padding: '10px 12px', textAlign: 'left', position: 'sticky', top: 0, zIndex: 2, background: '#f9fafb' }}>描述摘要</th>
            <th style={{ padding: '10px 12px', textAlign: 'center', position: 'sticky', top: 0, zIndex: 2, background: '#f9fafb' }}>区域</th>
          </tr>
        </thead>
        <tbody>
          {/* 顶部占位：撑出被虚拟化的上方行高度 */}
          {startIndex > 0 && (
            <tr>
              <td colSpan={5} style={{ height: offsets[startIndex], padding: 0, border: 'none', fontSize: 0 }} />
            </tr>
          )}
          {visible.map((p, idx) => {
            const i = startIndex + idx;
            return (
            <tr key={p.id} ref={measure(i)} style={{ borderBottom: '1px solid #f3f4f6' }}>
              <td style={{ padding: '10px 12px', fontSize: 12 }}>{p.brand_name || '—'}</td>
              <td style={{ padding: '10px 12px', fontWeight: 500, maxWidth: 200,
                           overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {p.name}
              </td>
              <td style={{ padding: '10px 12px' }}>
                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                  {(Array.isArray(p.seo_keywords) ? p.seo_keywords : []).slice(0, 5).map((kw, i2) => (
                    <span key={i2} style={{
                      background: '#eff6ff', color: '#0369a1', borderRadius: 4,
                      padding: '1px 6px', fontSize: 11, whiteSpace: 'nowrap',
                    }}>{kw}</span>
                  ))}
                  {(p.seo_keywords?.length || 0) > 5 && (
                    <span style={{ fontSize: 11, color: '#9ca3af' }}>+{(p.seo_keywords as string[]).length - 5}</span>
                  )}
                </div>
              </td>
              <td style={{ padding: '10px 12px', fontSize: 12, color: '#6b7280', maxWidth: 260,
                           overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {p.description ? p.description.slice(0, 80) + (p.description.length > 80 ? '…' : '') : '—'}
              </td>
              <td style={{ padding: '10px 12px', textAlign: 'center' }}>
                <span style={{
                  background: p.region ? '#eff6ff' : '#f3f4f6',
                  color: p.region ? '#0369a1' : '#9ca3af',
                  borderRadius: 4, padding: '1px 6px', fontSize: 11,
                }}>{p.region || '—'}</span>
              </td>
            </tr>
            );
          })}
          {/* 底部占位：撑出被虚拟化的下方行高度 */}
          {endIndex < withSeo.length - 1 && (
            <tr>
              <td colSpan={5} style={{ height: total - offsets[endIndex + 1], padding: 0, border: 'none', fontSize: 0 }} />
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
