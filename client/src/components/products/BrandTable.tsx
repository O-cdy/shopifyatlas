import { Fragment, type MouseEvent, useState, useMemo, useCallback } from 'react';
import type { Product, DisplayColumn } from '../../services/types';
import { getDisplaySpecs, formatCapacity, QUALITY_LABELS } from '../../lib/display';
import { EditableCell } from './EditableCell';
import { useWindowing } from '../../hooks/useWindowing';

/* ---------- G4：动态行业列渲染辅助 ---------- */

/** 单位展示归一（kwh→kWh 等） */
function formatUnit(unit?: string): string {
  if (!unit) return '';
  const map: Record<string, string> = {
    kwh: 'kWh', wh: 'Wh', w: 'W', kw: 'kW',
    kg: 'kg', g: 'g', cm: 'cm', mm: 'mm', ml: 'mL', l: 'L',
    inch: '″', lb: 'lb', months: 'mon', years: 'yr',
  };
  const u = map[unit.toLowerCase()] || unit;
  return ` ${u}`;
}

/** 从产品取动态字段值：先查顶层 DB 字段（如 capacity_kwh/power_watt），否则查 specs JSON */
function getDynamicValue(p: Product, key: string): string | number | boolean | string[] | null {
  const top = (p as Record<string, any>)[key];
  if (top !== undefined && top !== null && top !== '') return top;
  const sp = (p.specs || {}) as Record<string, any>;
  if (sp && sp[key] !== undefined) return sp[key];
  return null;
}

/** 渲染单个动态字段值（按类型） */
function renderDynamicValue(val: any, col: DisplayColumn) {
  if (val === null || val === undefined || val === '') {
    return <span style={{ color: '#9ca3af' }}>—</span>;
  }
  if (col.type === 'boolean') {
    return <span style={{ color: val ? '#16a34a' : '#9ca3af', fontWeight: 600 }}>{val ? '✓' : '✗'}</span>;
  }
  if (col.type === 'number') {
    const num = typeof val === 'number' ? val : parseFloat(String(val));
    if (isNaN(num)) return <span>{String(val)}</span>;
    return <span style={{ fontWeight: 600 }}>{num}{formatUnit(col.unit)}</span>;
  }
  if (col.type === 'enum') {
    return (
      <span style={{ fontSize: 11, background: '#eff6ff', color: '#0369a1', borderRadius: 4, padding: '1px 6px', whiteSpace: 'nowrap' }}>
        {String(val)}
      </span>
    );
  }
  return <span style={{ fontSize: 12 }}>{String(val)}</span>;
}

/* ---------- A2：表头点击排序 ---------- */

type SortKey = string;
type SortDir = 'asc' | 'desc';

function isBundle(p: Product): boolean {
  const sp = getDisplaySpecs(p);
  return sp.isBundle && sp.components.length > 1;
}

/** 取排序用的标量化值（数值列按大小，文本列按 locale） */
function getSortValue(p: Product, key: SortKey, dyn?: DisplayColumn[]): number | string {
  switch (key) {
    case 'name': return (p.name || '').toLowerCase();
    case 'price': return typeof p.price === 'number' ? p.price : -1;
    case 'region': return (p.region || '').toLowerCase();
    case 'type': return p.type || '';
    case 'power': { const s = getDisplaySpecs(p); return typeof s.watt === 'number' ? s.watt : -1; }
    case 'capacity': { const s = getDisplaySpecs(p); return typeof s.wh === 'number' ? s.wh : -1; }
    default: {
      if (dyn) {
        const v = getDynamicValue(p, key);
        if (typeof v === 'number') return v;
        if (typeof v === 'string') return v.toLowerCase();
      }
      return '';
    }
  }
}

function sortItems(items: Product[], key: SortKey | null, dir: SortDir, dyn?: DisplayColumn[]): Product[] {
  if (!key) return items;
  return [...items].sort((a, b) => {
    const va = getSortValue(a, key, dyn);
    const vb = getSortValue(b, key, dyn);
    let cmp = 0;
    if (typeof va === 'number' && typeof vb === 'number') cmp = va - vb;
    else cmp = String(va).localeCompare(String(vb), 'zh');
    return dir === 'asc' ? cmp : -cmp;
  });
}

/* ---------- A2：虚拟滚动常量（仅用于测量前的占位估计，实测后会被真实高度覆盖） ---------- */
const ROW_H = 52;
const BUNDLE_H = 32;
const OVERSCAN = 6;

export interface BrandTableProps {
  items: Product[];
  selectedIds: Set<number>;
  saveStatus: Record<number, 'saving' | 'ok' | 'err'>;
  /** G4：动态行业列。未传 = 默认便携储能硬编码表（零变化） */
  displayColumns?: DisplayColumn[];
  onToggleSelectGroup: (items: Product[]) => void;
  onToggleSelect: (id: number) => void;
  onSaveField: (id: number, field: string, val: string) => void;
  onOpenSource: (p: Product, e?: MouseEvent) => void;
  onDeleteProduct: (p: Product) => void;
}

export function BrandTable({
  items, selectedIds, saveStatus, displayColumns,
  onToggleSelectGroup, onToggleSelect, onSaveField,
  onOpenSource, onDeleteProduct,
}: BrandTableProps) {
  // G4：动态模式 = 传入 displayColumns 且非空（默认 portable_power 走硬编码分支，保证 UI 零变化）
  const dynamic = displayColumns && displayColumns.length > 0 ? displayColumns : null;
  const colCount = dynamic ? 8 + dynamic.length : 12; // 选择/图/名称/类型/质量/区域/价格/操作 = 8 固定 + 动态N；默认 8+4(功率/容量/容量段/规格)=12

  /* ---- 排序状态（每个品牌独立，互不影响） ---- */
  const [sortKey, setSortKey] = useState<SortKey | null>(null);
  const [sortDir, setSortDir] = useState<SortDir>('asc');
  const sortedItems = useMemo(
    () => sortItems(items, sortKey, sortDir, dynamic ?? undefined),
    [items, sortKey, sortDir, dynamic],
  );

  /* ---- 扁平化：主行 + 组合品拆解子行，逐 <tr> 虚拟化（兼容变高） ---- */
  const rows = useMemo(() => {
    const r: Array<{ kind: 'main' | 'bundle'; p: Product }> = [];
    for (const p of sortedItems) {
      r.push({ kind: 'main', p });
      if (isBundle(p)) r.push({ kind: 'bundle', p });
    }
    return r;
  }, [sortedItems]);

  /* ---- 阶段5(T6/P-UX-2)：编辑态暂停虚拟化 ----
   * 任意 EditableCell 处于编辑态时（editingCells > 0），窗口退化为全量渲染：
   * 滚动不再卸载编辑中的行，输入框不丢焦、脏值不残留（#322 flake 根因侧根除）。
   * 计数由 EditableCell 的 effect 配对增减（含卸载 cleanup），不会泄漏为负。
   * 代价：编辑期间渲染整个品牌组的行（单品牌组通常 <300 行，短暂全量可接受）；
   * 编辑结束（blur/enter/select 收起）后计数归零，自动恢复虚拟化。 */
  const [editingCells, setEditingCells] = useState(0);
  const handleCellEditingChange = useCallback((editing: boolean) => {
    setEditingCells(c => Math.max(0, c + (editing ? 1 : -1)));
  }, []);
  const pauseVirtual = editingCells > 0;

  /* ---- 虚拟滚动（阶段2 #436：收敛到 useWindowing 单源，行为等价） ----
   * resetSignal 用「原始值指纹」而非 rows 数组本体：
   * 数组引用一旦在上游被重建（如未 memo 的分组派生），useWindowing 的
   * [resetSignal] effect 会每渲染触发 reset()→setState→再渲染，形成
   * 「Maximum update depth exceeded … in <tr>」自激循环。改用指纹后，
   * 仅在数据集真正变化（行数/首尾行/排序）时复位，语义等价且免疫引用抖动。 */
  const resetKey = `${rows.length}|${rows[0]?.p.id ?? ''}|${rows[rows.length - 1]?.p.id ?? ''}|${sortKey ?? ''}|${sortDir}`;
  const {
    scrollRef, setScrollTop, offsets, total, startIndex, endIndex, measureRow, reset,
  } = useWindowing({
    rowCount: rows.length,
    defaultHeight: (i) => (rows[i].kind === 'bundle' ? BUNDLE_H : ROW_H),
    paused: pauseVirtual,
    overscan: OVERSCAN,
    initialViewportH: 600,
    resetSignal: resetKey,
  });
  const visible = rows.slice(startIndex, endIndex + 1);
  const measure = measureRow;

  const onSort = (key: SortKey) => {
    if (sortKey === key) setSortDir(d => (d === 'asc' ? 'desc' : 'asc'));
    else { setSortKey(key); setSortDir('asc'); }
    // 排序后回到顶部，避免停留在旧 scrollTop 造成视觉错位
    reset();
  };

  const sortIndicator = (key: SortKey) => {
    if (sortKey !== key) return <span style={{ opacity: 0.3, marginLeft: 2, fontSize: 10 }}>⇅</span>;
    return <span style={{ color: '#00A0E9', marginLeft: 2, fontSize: 10 }}>{sortDir === 'asc' ? '▲' : '▼'}</span>;
  };

  const renderTh = (
    label: string,
    opts?: { key?: string | number; sortKey?: SortKey; align?: 'center' | 'left' | 'right'; width?: number },
  ) => {
    const sk = opts?.sortKey;
    const align = opts?.align ?? 'center';
    return (
      <th
        key={opts?.key}
        className={sk ? 'th-sortable' : undefined}
        onClick={sk ? () => onSort(sk) : undefined}
        title={sk ? `点击按「${label}」排序` : undefined}
        style={{ padding: '10px 6px', textAlign: align, width: opts?.width, position: 'sticky', top: 0, zIndex: 2, background: '#f8f9fa', borderBottom: '2px solid #e5e7eb' }}
      >
        {label}{sk && sortIndicator(sk)}
      </th>
    );
  };

  return (
    <div
      className="table-scroll product-table-wrapper"
      ref={scrollRef}
      onScroll={(e) => setScrollTop((e.currentTarget as HTMLDivElement).scrollTop)}
    >
      <table className="product-table" style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, fontSize: 13 }}>
        <thead>
          <tr style={{ background: '#f8f9fa' }}>
            <th style={{ padding: '10px 6px', textAlign: 'center', width: 36, position: 'sticky', top: 0, zIndex: 2, background: '#f8f9fa', borderBottom: '2px solid #e5e7eb' }}>
              <input
                type="checkbox"
                checked={items.length > 0 && items.every(i => selectedIds.has(i.id))}
                onChange={() => onToggleSelectGroup(items)}
                style={{ cursor: 'pointer' }}
                title="全选本品牌"
              />
            </th>
            {renderTh('图', { align: 'center', width: 44 })}
            {renderTh('产品名称', { sortKey: 'name', align: 'left' })}
            {/* G4：动态行业列（默认便携储能走下方硬编码中段，零变化） */}
            {dynamic ? (
              dynamic.map(col => renderTh(col.label, { key: col.key, sortKey: col.key, width: 90 }))
            ) : (
              <>
                {renderTh('功率', { sortKey: 'power', width: 65 })}
                {renderTh('容量', { sortKey: 'capacity', width: 72 })}
                {renderTh('容量段', { width: 75 })}
                {renderTh('规格', { width: 58 })}
              </>
            )}
            {/* 类型：固定列（单品/组合品），两种模式均渲染 */}
            {renderTh('类型', { sortKey: 'type', width: 58 })}
            {renderTh('质量', { width: 46 })}
            {renderTh('区域', { sortKey: 'region', width: 42 })}
            {renderTh('价格', { sortKey: 'price', align: 'right', width: 68 })}
            {renderTh('操作', { width: 72 })}
          </tr>
        </thead>
        <tbody>
          {/* 顶部占位：撑出被虚拟化的上方行高度 */}
          {startIndex > 0 && (
            <tr>
              <td colSpan={colCount} style={{ height: offsets[startIndex], padding: 0, border: 'none', fontSize: 0 }} />
            </tr>
          )}
          {visible.map((row, idx) => {
            const i = startIndex + idx;
            const p = row.p;
            // 组合品拆解子行
            if (row.kind === 'bundle') {
              const specs = getDisplaySpecs(p);
              return (
                <tr key={`${p.id}-bundle`} ref={measure(i)} style={{ borderBottom: '1px solid #f3f4f6', background: '#fffbeb' }}>
                  <td colSpan={colCount} style={{ padding: '6px 10px 6px 28px' }}>
                    <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', fontSize: 11.5 }}>
                      <span style={{ color: '#b45309', fontWeight: 600 }}>⚡ 组合件拆解：</span>
                      {specs.components.map((comp, ci) => (
                        <span key={ci} style={{ background: '#fff', border: '1px solid #fde68a', borderRadius: 6, padding: '3px 8px', whiteSpace: 'nowrap' }}>
                          {comp.qty > 1 && <span style={{ color: '#b45309', marginRight: 3 }}>{comp.qty}×</span>}
                          <span style={{ fontWeight: 600 }}>{comp.name}</span>
                          {comp.wh != null && <span style={{ color: '#0369a1', marginLeft: 4 }}>· {formatCapacity(comp.wh)}</span>}
                          {comp.watt != null && comp.watt > 0 && <span style={{ color: '#64748b', marginLeft: 3 }}>· {comp.watt}W</span>}
                        </span>
                      ))}
                      <span style={{ color: '#9ca3af' }}>
                        总计：{formatCapacity(specs.components.reduce((s, c) => s + (c.wh ?? 0), 0))}
                      </span>
                    </div>
                  </td>
                </tr>
              );
            }
            // 主行
            const specs = getDisplaySpecs(p);
            const saveSt = saveStatus[p.id];
            return (
              <Fragment key={p.id}>
                <tr
                  ref={measure(i)}
                  style={{
                    borderBottom: '1px solid #f3f4f6',
                    background: saveSt === 'ok' ? '#f0fdf4' : saveSt === 'err' ? '#fef2f2' : (selectedIds.has(p.id) ? '#eff6ff' : undefined),
                  }}
                >
                  {/* 选择 checkbox */}
                  <td style={{ padding: '8px 6px', textAlign: 'center' }}>
                    <input type="checkbox" checked={selectedIds.has(p.id)} onChange={() => onToggleSelect(p.id)} style={{ cursor: 'pointer' }} />
                  </td>
                  {/* 图片缩略图 — 异常链接回退为灰色占位，绝不显示黑块/裂图 */}
                  <td style={{ padding: '8px 6px', textAlign: 'center' }}>
                    <div style={{ width: 36, height: 36, margin: '0 auto', borderRadius: 6, border: '1px solid #e5e7eb', background: '#f3f4f6', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      {p.image_urls && p.image_urls[0] ? (
                        <img src={p.image_urls[0]} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }} />
                      ) : (
                        <span style={{ fontSize: 9, color: '#9ca3af' }}>无图</span>
                      )}
                    </div>
                  </td>
                  {/* 名称 — 可编辑 */}
                  <td style={{ padding: '8px 10px' }}>
                    <EditableCell value={p.name} onSave={(v) => onSaveField(p.id, 'name', v)} width={200} onEditingChange={handleCellEditingChange} />
                  </td>
                  {/* G4：动态行业列（默认便携储能保留下方硬编码中段，零变化） */}
                  {dynamic ? (
                    dynamic.map(col => (
                      <td key={col.key} style={{ padding: '8px 6px', textAlign: 'center', fontSize: 12 }}>
                        {renderDynamicValue(getDynamicValue(p, col.key), col)}
                      </td>
                    ))
                  ) : (
                    <>
                      {/* 功率 W — 可编辑 */}
                      <td style={{ padding: '8px 6px', textAlign: 'center', fontSize: 12, fontWeight: 600 }}>
                        <EditableCell value={specs.watt} displayText={specs.watt != null ? `${specs.watt}W` : '—'} onSave={(v) => onSaveField(p.id, 'power_watt', v)} width={60} placeholder="—" onEditingChange={handleCellEditingChange} />
                      </td>
                      {/* 容量 Wh — 可编辑 */}
                      <td style={{ padding: '8px 6px', textAlign: 'center', fontSize: 12, fontWeight: 600, color: '#0369a1' }}>
                        <EditableCell value={specs.wh} displayText={formatCapacity(specs.wh)} onSave={(v) => onSaveField(p.id, 'capacity_kwh', v)} width={68} placeholder="—" onEditingChange={handleCellEditingChange} />
                      </td>
                      {/* 容量段 — 可编辑下拉 */}
                      <td style={{ padding: '8px 6px', textAlign: 'center', fontSize: 11.5 }}>
                        <EditableCell value={specs.tier} displayText={specs.tier} onSave={(v) => onSaveField(p.id, 'sub_category', v)} width={90} type="select" onEditingChange={handleCellEditingChange}
                          options={[
                            { value: '', label: '—' },
                            { value: '1度电(≤1kWh)', label: '≤1kWh' },
                            { value: '1-2度电(1-2kWh)', label: '1-2kWh' },
                            { value: '3度电+(≥3kWh)', label: '≥3kWh' },
                          ]}
                          placeholder="未细分" />
                      </td>
                      {/* 规格类型 — 可编辑下拉 */}
                      <td style={{ padding: '8px 6px', textAlign: 'center', fontSize: 11 }}>
                        <EditableCell value={specs.specType} displayText={specs.specType} onSave={(v) => onSaveField(p.id, 'spec_type', v)} width={56} type="select" onEditingChange={handleCellEditingChange}
                          options={[
                            { value: '', label: '—' },
                            { value: '美规', label: '美规' }, { value: '欧规', label: '欧规' },
                            { value: '英规', label: '英规' }, { value: '澳规', label: '澳规' },
                            { value: '日规', label: '日规' }, { value: '德规/欧规', label: '德规/欧规' },
                            { value: '法规/欧规', label: '法规/欧规' }, { value: '未识别', label: '未识别' },
                          ]} />
                      </td>
                    </>
                  )}
                  {/* 类型 — 可编辑下拉（固定列，两种模式均渲染） */}
                  <td style={{ padding: '8px 6px', textAlign: 'center' }}>
                    <span style={{ fontSize: 11, fontWeight: 600, padding: '2px 7px', borderRadius: 6, background: specs.isBundle ? '#fef3c7' : '#dcfce7', color: specs.isBundle ? '#b45309' : '#15803d' }}>
                      <EditableCell value={p.type} displayText={specs.isBundle ? '组合品' : '单品'} onSave={(v) => onSaveField(p.id, 'type', v)} width={52} type="select" onEditingChange={handleCellEditingChange}
                        options={[{ value: '单品', label: '单品' }, { value: '组合品', label: '组合品' }]} />
                    </span>
                  </td>
                  {/* 质量 */}
                  <td style={{ padding: '8px 6px' }}>
                    {p.qualityFlags && p.qualityFlags.length > 0 ? (
                      <span style={{ display: 'inline-flex', flexWrap: 'wrap', gap: 2 }}>
                        {p.qualityFlags.slice(0, 2).map(f => {
                          const q = QUALITY_LABELS[f] || { label: f, color: '#6b7280', bg: '#f3f4f6' };
                          return <span key={f} style={{ fontSize: 10, fontWeight: 600, padding: '1px 4px', borderRadius: 4, color: q.color, background: q.bg }}>{q.label}</span>;
                        })}
                        {p.qualityFlags.length > 2 && <span title={p.qualityFlags.join(', ')} style={{ fontSize: 10, color: '#9ca3af' }}>+{p.qualityFlags.length - 2}</span>}
                      </span>
                    ) : <span style={{ fontSize: 10.5, fontWeight: 600, padding: '1px 5px', borderRadius: 4, color: '#16a34a', background: '#f0fdf4' }}>完好</span>}
                  </td>
                  {/* 区域 */}
                  <td style={{ padding: '8px 6px', textAlign: 'center' }}>
                    <span style={{ fontSize: 11, background: '#eff6ff', color: '#0369a1', borderRadius: 4, padding: '1px 5px' }}>
                      {p.region || 'US'}
                    </span>
                  </td>
                  {/* 价格 */}
                  <td style={{ padding: '8px 6px', textAlign: 'right', fontWeight: 600, color: (p.price ?? 0) > 0 ? '#16a34a' : '#9ca3af' }}>
                    <EditableCell value={p.price} displayText={p.price ? `$${p.price}` : 'N/A'} onSave={(v) => onSaveField(p.id, 'price', v)} width={62} placeholder="N/A" onEditingChange={handleCellEditingChange} />
                    {p.original_price && p.price && p.original_price > p.price && (
                      <span style={{ textDecoration: 'line-through', color: '#9ca3af', fontSize: 11, marginLeft: 3 }}>${p.original_price}</span>
                    )}
                  </td>
                  {/* 操作 */}
                  <td style={{ padding: '8px 6px', textAlign: 'center' }}>
                    <a href={p.url || undefined} target="_blank" rel="noreferrer" className="link-sm">查看</a>
                    {p.sourceDataPath && (
                      <button className="link-sm" style={{ marginLeft: 6, background: 'none', border: 'none', cursor: 'pointer', color: '#00A0E9', padding: 0 }}
                        onClick={(e) => onOpenSource(p, e)}>来源</button>
                    )}
                    <button className="link-sm" style={{ marginLeft: 6, background: 'none', border: 'none', cursor: 'pointer', color: '#dc2626', padding: 0 }}
                      onClick={() => onDeleteProduct(p)}>删除</button>
                  </td>
                </tr>
              </Fragment>
            );
          })}
          {/* 底部占位：撑出被虚拟化的下方行高度 */}
          {endIndex < rows.length - 1 && (
            <tr>
              <td colSpan={colCount} style={{ height: total - offsets[endIndex + 1], padding: 0, border: 'none', fontSize: 0 }} />
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
