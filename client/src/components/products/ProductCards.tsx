import { type MouseEvent } from 'react';
import type { Product } from '../../services/types';
import { getDisplaySpecs, formatCapacity, QUALITY_LABELS, formatMoney } from '../../lib/display';
import { getBrandColor } from '../../utils/brandColors';

/* ==================== P3-1（UX-5）：产品卡片视图 ====================
 * 复用 BlogList F3 双视图模式：与 ProductTable 同级分解，由 Products 智能容器用
 * viewMode 切换。本组件为「只读 + 快捷操作」视图，不复制 ProductTable 的
 * 内联编辑/品牌分组机制（保持正交，避免双份维护）；
 * 选择 checkbox 仍保留，批量删除在两种视图下均可用。
 */

export interface ProductCardsProps {
  items: Product[];
  selectedIds: Set<number>;
  onToggleSelect: (id: number) => void;
  onOpenSource: (p: Product, e?: MouseEvent) => void;
  onDeleteProduct: (p: Product) => void;
}

export function ProductCards({
  items, selectedIds, onToggleSelect, onOpenSource, onDeleteProduct,
}: ProductCardsProps) {
  if (items.length === 0) return null;

  return (
    <div className="grid-cards" style={{
      gap: 12, marginTop: 16, padding: '4px 0',
    }}>
      {items.map(p => {
        const brandColor = getBrandColor(p.brand_id);
        const specs = getDisplaySpecs(p);
        const selected = selectedIds.has(p.id);
        return (
          <div
            key={p.id}
            style={{
              background: '#fff',
              border: `1px solid ${selected ? brandColor : '#e5e7eb'}`,
              borderRadius: 10, padding: 14,
              boxShadow: selected ? `0 2px 10px ${brandColor}22` : '0 1px 3px rgba(0,0,0,0.04)',
              display: 'flex', flexDirection: 'column', gap: 10,
              transition: 'border-color .15s, box-shadow .15s',
            }}
          >
            {/* 顶部：品牌 + 区域 + 选择 */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{
                fontSize: 11, fontWeight: 600, padding: '2px 8px', borderRadius: 999,
                background: `${brandColor}14`, color: brandColor, border: `1px solid ${brandColor}33`,
              }}>{p.brand_name || '未知'}</span>
              <span style={{
                fontSize: 11, padding: '2px 7px', borderRadius: 4,
                background: '#eff6ff', color: '#0369a1',
              }}>{p.region || 'US'}</span>
              <input
                type="checkbox" checked={selected} onChange={() => onToggleSelect(p.id)}
                title="选择此产品" style={{ marginLeft: 'auto', cursor: 'pointer' }}
              />
            </div>

            {/* 主体：缩略图 + 名称/类型 */}
            <div style={{ display: 'flex', gap: 12 }}>
              <div style={{
                width: 52, height: 52, flexShrink: 0, borderRadius: 8,
                border: '1px solid #e5e7eb', background: '#f3f4f6', overflow: 'hidden',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                {p.image_urls && p.image_urls[0] ? (
                  <img
                    src={p.image_urls[0]} alt=""
                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                    onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
                  />
                ) : (
                  <span style={{ fontSize: 10, color: '#9ca3af' }}>无图</span>
                )}
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{
                  fontSize: 13.5, fontWeight: 600, lineHeight: 1.4, color: '#111827',
                  display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden',
                }} title={p.name}>{p.name || '（无名称）'}</div>
                <span style={{
                  fontSize: 10.5, fontWeight: 600, padding: '1px 7px', borderRadius: 6, marginTop: 4, display: 'inline-block',
                  background: specs.isBundle ? '#fef3c7' : '#dcfce7',
                  color: specs.isBundle ? '#b45309' : '#15803d',
                }}>{specs.isBundle ? '组合品' : '单品'}</span>
              </div>
            </div>

            {/* 价格 */}
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
              <span style={{ fontSize: 16, fontWeight: 700, color: (p.price ?? 0) > 0 ? '#16a34a' : '#9ca3af' }}>
                {p.price ? formatMoney(p.price) : 'N/A'}
              </span>
              {p.original_price && p.price && p.original_price > p.price && (
                <span style={{ textDecoration: 'line-through', color: '#9ca3af', fontSize: 12 }}>
                  ${formatMoney(p.original_price)}
                </span>
              )}
            </div>

            {/* 规格行：容量 / 功率 / 容量段 */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {specs.wh != null && (
                <span style={{ fontSize: 11, background: '#f1f5f9', color: '#475569', borderRadius: 4, padding: '1px 6px' }}>
                  {formatCapacity(specs.wh)}
                </span>
              )}
              {specs.watt != null && specs.watt > 0 && (
                <span style={{ fontSize: 11, background: '#f1f5f9', color: '#475569', borderRadius: 4, padding: '1px 6px' }}>
                  {specs.watt}W
                </span>
              )}
              {specs.tier && (
                <span style={{ fontSize: 11, background: '#f1f5f9', color: '#475569', borderRadius: 4, padding: '1px 6px' }}>
                  {specs.tier}
                </span>
              )}
              {specs.specType && (
                <span style={{ fontSize: 11, background: '#f1f5f9', color: '#475569', borderRadius: 4, padding: '1px 6px' }}>
                  {specs.specType}
                </span>
              )}
            </div>

            {/* 质量 flags */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              {p.qualityFlags && p.qualityFlags.length > 0 ? (
                p.qualityFlags.map(f => {
                  const q = QUALITY_LABELS[f] || { label: f, color: '#6b7280', bg: '#f3f4f6' };
                  return (
                    <span key={f} style={{ fontSize: 10, fontWeight: 600, padding: '1px 4px', borderRadius: 4, color: q.color, background: q.bg }}>
                      {q.label}
                    </span>
                  );
                })
              ) : (
                <span style={{ fontSize: 10.5, fontWeight: 600, padding: '1px 5px', borderRadius: 4, color: '#16a34a', background: '#f0fdf4' }}>完好</span>
              )}
            </div>

            {/* 操作 */}
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', paddingTop: 8, borderTop: '1px solid #f3f4f6', marginTop: 'auto' }}>
              {p.url && (
                <a href={p.url} target="_blank" rel="noreferrer" style={{ fontSize: 12, color: '#00A0E9' }}>查看 →</a>
              )}
              {p.sourceDataPath && (
                <button
                  onClick={(e) => onOpenSource(p, e)}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#0369a1', padding: 0, fontSize: 12 }}>
                  来源
                </button>
              )}
              <button
                onClick={() => onDeleteProduct(p)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#dc2626', padding: 0, marginLeft: 'auto', fontSize: 12 }}>
                删除
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
