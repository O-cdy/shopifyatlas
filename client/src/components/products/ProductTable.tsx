import { type MouseEvent } from 'react';
import type { Product, DisplayColumn } from '../../services/types';
import { BrandTable } from './BrandTable';
import { getBrandColor } from '../../utils/brandColors';

export interface ProductTableProps {
  groups: Record<number, { brandName: string; items: Product[] }>;
  expandedBrands: Set<number>;
  selectedIds: Set<number>;
  saveStatus: Record<number, 'saving' | 'ok' | 'err'>;
  reviewedIds: number[];
  total: number;
  batchDeleting: boolean;
  /** G4：动态行业列（来自 industry_configs.display_columns）。未传 = 默认便携储能硬编码表（零变化） */
  displayColumns?: DisplayColumn[];
  onToggleBrand: (bid: number) => void;
  onToggleSelectGroup: (items: Product[]) => void;
  onToggleSelect: (id: number) => void;
  onSaveField: (id: number, field: string, val: string) => void;
  onOpenSource: (p: Product, e?: MouseEvent) => void;
  onDeleteProduct: (p: Product) => void;
  onBatchDelete: () => void;
  onExport: () => void;
  onClearSelection: () => void;
  onToggleReviewed: (id: number) => void;
}

export function ProductTable({
  groups, expandedBrands, selectedIds, saveStatus, reviewedIds: _reviewedIds, total,
  batchDeleting, displayColumns,
  onToggleBrand, onToggleSelectGroup, onToggleSelect,
  onSaveField, onOpenSource, onDeleteProduct, onBatchDelete, onExport,
  onClearSelection, onToggleReviewed: _onToggleReviewed,
}: ProductTableProps) {
  return (
    <div style={{ marginTop: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
        <h3 style={{ fontSize: 16, fontWeight: 600, margin: 0 }}>
          产品列表 ({total ?? 0})
        </h3>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {selectedIds.size > 0 && (
            <>
              <span style={{ fontSize: 12, color: '#0369a1', fontWeight: 600 }}>已选 {selectedIds.size} 个</span>
              <button onClick={onBatchDelete} disabled={batchDeleting}
                      style={{ padding: '6px 14px', borderRadius: 6, border: '1px solid #dc2626', background: '#fff', color: '#dc2626', cursor: batchDeleting ? 'not-allowed' : 'pointer', fontSize: 12, fontWeight: 500 }}>
                {batchDeleting ? '删除中…' : `批量删除（${selectedIds.size}）`}
              </button>
              <button onClick={onClearSelection}
                      style={{ padding: '6px 12px', borderRadius: 6, border: '1px solid #d1d5db', background: '#fff', color: '#6b7280', cursor: 'pointer', fontSize: 12 }}>
                取消选择
              </button>
            </>
          )}
          <button onClick={onExport}
                  style={{ padding: '6px 14px', borderRadius: 6, border: '1px solid #00A0E9', background: '#fff', color: '#00A0E9', cursor: 'pointer', fontSize: 12, fontWeight: 500 }}>
            导出 CSV
          </button>
          <span style={{ fontSize: 12, color: '#6b7280' }}>
            共 {total} 条 · 覆盖 {Object.keys(groups).length} 个品牌
          </span>
        </div>
      </div>

      {Object.entries(groups).map(([bidStr, group]) => {
        const bid = Number(bidStr);
        const expanded = expandedBrands.has(bid);
        const brandColor = getBrandColor(bid);

        return (
          <div key={bid} style={{
            marginBottom: 16, border: `1.5px solid ${expanded ? brandColor : '#e5e7eb'}`,
            borderRadius: 10, overflow: 'hidden', background: '#fff',
            boxShadow: expanded ? `0 2px 8px ${brandColor}10` : '0 1px 3px rgba(0,0,0,0.04)',
          }}>
            {/* 品牌标题栏 */}
            <div
              className="brand-group-header"
              style={{
                display: 'flex', alignItems: 'center', gap: 10, padding: '10px 16px',
                cursor: 'pointer', userSelect: 'none', background: expanded ? `${brandColor}06` : '#fafbfc',
                borderBottom: expanded ? `1px solid ${brandColor}15` : 'none',
              }}
                 onClick={() => onToggleBrand(bid)}>
              <span style={{
                fontSize: 11, color: '#9ca3af', transition: 'transform 0.25s ease',
                display: 'inline-flex', alignItems: 'center',
                transform: expanded ? 'rotate(90deg)' : 'rotate(0deg)',
              }}>▸</span>
              <span style={{ width: 10, height: 10, borderRadius: '50%', background: brandColor, flexShrink: 0 }} />
              <span style={{ fontWeight: 700, color: '#1e293b', fontSize: 14 }}>{group.brandName}</span>
              <span style={{ fontSize: 11.5, color: '#64748b', background: '#f1f5f9', borderRadius: 6, padding: '1px 7px' }}>
                {group.items.length} 个产品
              </span>
              <span style={{ marginLeft: 'auto', fontSize: 11, color: '#9ca3af' }}>
                {expanded ? '收起' : '展开'} ▾
              </span>
            </div>

            {/* 产品表格（折叠动画）— 内层 65vh 滚动视口由 .product-table-wrapper 控制；展开后由 BrandTable 接管虚拟滚动 */}
            <div style={{
              maxHeight: expanded ? 'none' : 0, overflow: 'hidden',
              transition: 'max-height 0.35s ease, opacity 0.25s ease',
              opacity: expanded ? 1 : 0,
            }}>
              {expanded && (
                <BrandTable
                  items={group.items}
                  selectedIds={selectedIds}
                  saveStatus={saveStatus}
                  displayColumns={displayColumns}
                  onToggleSelectGroup={onToggleSelectGroup}
                  onToggleSelect={onToggleSelect}
                  onSaveField={onSaveField}
                  onOpenSource={onOpenSource}
                  onDeleteProduct={onDeleteProduct}
                />
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
