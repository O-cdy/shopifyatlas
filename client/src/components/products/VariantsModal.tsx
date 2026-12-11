/**
 * 变体管理弹窗（阶段5 #430 / P-CRUD-2）
 * ----------------------------------------------------
 * 复用后端 GET /api/products/:id 的 variants 字段；支持行内编辑 / 删除 / 新增。
 * 与 BlogList 的编辑弹窗不同，这里强调「行内编辑」：点击「编辑」整行切换为输入态，
 * 保存即对单条变体发 PUT，删除走 confirm + DELETE。新增走 POST。
 *
 * S1.1 #649：新增"价格趋势"Tab，内嵌 PriceTrendChart 组件，展示产品级价格历史
 * + 各变体级叠加趋势。正交边界：趋势数据由 chart 自行加载，本组件只传参。
 */

import { useCallback, useEffect, useState } from 'react';
import { getProductById, updateVariant, deleteVariant, createVariant } from '../../services/api';
import { toast } from '../toastStore';
import { useConfirm } from '../../hooks/useConfirm';
import { LoadingSpinner } from '../LoadingSpinner';
import { ErrorState } from '../ErrorState';
import { PriceTrendChart } from './PriceTrendChart';

interface Variant {
  id: number;
  sourceVariantId: number | null;
  title: string;
  sku: string | null;
  price: number | null;
  compareAtPrice: number | null;
  currency: string | null;
  available: boolean | null;
  option1: string | null;
  option2: string | null;
  option3: string | null;
  position: number | null;
}

interface VariantsModalProps {
  productId: number;
  onClose: () => void;
  onChanged?: () => void;
}

type Draft = {
  title: string; sku: string; price: string; available: boolean;
  option1: string; option2: string; option3: string;
};

function toDraft(v: Variant): Draft {
  return {
    title: v.title || '',
    sku: v.sku || '',
    price: v.price != null ? String(v.price) : '',
    available: v.available ?? true,
    option1: v.option1 || '',
    option2: v.option2 || '',
    option3: v.option3 || '',
  };
}

export function VariantsModal({ productId, onClose, onChanged }: VariantsModalProps) {
  const [variants, setVariants] = useState<Variant[]>([]);
  const [productName, setProductName] = useState<string>('');
  const [productCurrency, setProductCurrency] = useState<string>('USD');
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [savingId, setSavingId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [newDraft, setNewDraft] = useState<Draft>({ title: '', sku: '', price: '', available: true, option1: '', option2: '', option3: '' });
  const [activeTab, setActiveTab] = useState<'variants' | 'trend'>('variants');

  const { confirm, dialog } = useConfirm();

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await getProductById(productId);
      setVariants((res?.variants as Variant[]) || []);
      setProductName(res?.name || '');
      setProductCurrency(res?.currency || 'USD');
    } catch (e: any) {
      console.error('加载变体失败:', e);
      setLoadError(e?.message || '加载变体失败');
    } finally {
      setLoading(false);
    }
  }, [productId]);

  useEffect(() => { load(); }, [load]);

  const startEdit = (v: Variant) => { setEditingId(v.id); setDraft(toDraft(v)); };
  const cancelEdit = () => { setEditingId(null); setDraft(null); };

  const saveEdit = async (v: Variant) => {
    if (!draft) return;
    if (!draft.title.trim()) { toast.error('变体标题不能为空'); return; }
    const priceNum = draft.price.trim() === '' ? null : Number(draft.price);
    if (priceNum != null && (!Number.isFinite(priceNum) || priceNum < 0)) { toast.error('价格必须为非负数字'); return; }
    setSavingId(v.id);
    try {
      await updateVariant(productId, v.id, {
        title: draft.title.trim(),
        price: priceNum,
        available: draft.available,
        option1: draft.option1.trim() || null,
        option2: draft.option2.trim() || null,
        option3: draft.option3.trim() || null,
      });
      toast.success('变体已更新');
      cancelEdit();
      await load();
      onChanged?.();
    } catch (e: any) {
      toast.error(e?.message || '更新变体失败');
    } finally {
      setSavingId(null);
    }
  };

  const handleDelete = (v: Variant) => {
    confirm({
      title: '删除变体',
      message: `确认删除变体「${v.title || v.sku || '#' + v.id}」？将同时删除其价格历史，且不可撤销。`,
      danger: true,
      onConfirm: async () => {
        setDeletingId(v.id);
        try {
          await deleteVariant(productId, v.id);
          toast.success('变体已删除');
          await load();
          onChanged?.();
        } catch (e: any) {
          toast.error(e?.message || '删除变体失败');
        } finally {
          setDeletingId(null);
        }
      },
    });
  };

  const createVariantRow = async () => {
    if (!newDraft.title.trim()) { toast.error('变体标题不能为空'); return; }
    const priceNum = newDraft.price.trim() === '' ? null : Number(newDraft.price);
    if (priceNum != null && (!Number.isFinite(priceNum) || priceNum < 0)) { toast.error('价格必须为非负数字'); return; }
    setCreating(true);
    try {
      await createVariant(productId, {
        title: newDraft.title.trim(),
        sku: newDraft.sku.trim() || undefined,
        price: priceNum,
        available: newDraft.available,
        option1: newDraft.option1.trim() || undefined,
      });
      toast.success('变体已新增');
      setNewDraft({ title: '', sku: '', price: '', available: true, option1: '', option2: '', option3: '' });
      await load();
      onChanged?.();
    } catch (e: any) {
      toast.error(e?.message || '新增变体失败');
    } finally {
      setCreating(false);
    }
  };

  const inputStyle: React.CSSProperties = { width: '100%', padding: '4px 6px', border: '1px solid #d1d5db', borderRadius: 6, fontSize: 12, fontFamily: 'inherit' };
  const btnSm = (bg: string, color = '#fff'): React.CSSProperties => ({ padding: '4px 10px', borderRadius: 6, border: 'none', background: bg, color, cursor: 'pointer', fontSize: 12 });

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)', zIndex: 1100, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div onClick={e => e.stopPropagation()} style={{ background: '#fff', borderRadius: 10, padding: 20, width: 800, maxWidth: '94vw', maxHeight: '88vh', display: 'flex', flexDirection: 'column', boxShadow: '0 12px 40px rgba(0,0,0,0.18)' }}>
        {/* 头部 + Tab */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <span style={{ fontSize: 16, fontWeight: 600 }}>{productName || '产品详情'}</span>
            <div style={{ display: 'flex', gap: 2, background: '#f3f4f6', borderRadius: 8, padding: 3 }}>
              <button
                onClick={() => setActiveTab('variants')}
                style={{
                  padding: '5px 14px', borderRadius: 6, border: 'none', fontSize: 12, fontWeight: 500, cursor: 'pointer',
                  background: activeTab === 'variants' ? '#fff' : 'transparent',
                  color: activeTab === 'variants' ? '#111827' : '#6b7280',
                  boxShadow: activeTab === 'variants' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                  transition: 'all 0.15s',
                }}
              >
                📦 变体管理
              </button>
              <button
                onClick={() => setActiveTab('trend')}
                style={{
                  padding: '5px 14px', borderRadius: 6, border: 'none', fontSize: 12, fontWeight: 500, cursor: 'pointer',
                  background: activeTab === 'trend' ? '#fff' : 'transparent',
                  color: activeTab === 'trend' ? '#111827' : '#6b7280',
                  boxShadow: activeTab === 'trend' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                  transition: 'all 0.15s',
                }}
              >
                📈 价格趋势
              </button>
            </div>
          </div>
          <button onClick={onClose} style={{ background: 'none', border: 'none', fontSize: 18, cursor: 'pointer', color: '#6b7280' }} aria-label="关闭">✕</button>
        </div>

        {/* Tab 内容 */}
        <div style={{ flex: 1, overflowY: 'auto', minHeight: 0 }}>
          {loading ? (
            <div style={{ padding: 40, textAlign: 'center' }}><LoadingSpinner text="加载变体中..." /></div>
          ) : loadError ? (
            <ErrorState title="加载失败" description="无法获取产品数据，请重试。" detail={loadError} actionLabel="重试" onAction={load} />
          ) : activeTab === 'trend' ? (
            <PriceTrendChart
              productId={productId}
              productName={productName}
              currency={productCurrency}
              variants={variants.map(v => ({ id: v.id, title: v.title }))}
            />
          ) : (
            <>
              <div style={{ overflow: 'auto', maxHeight: 360 }}>
                <table className="data-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ background: '#f9fafb', borderBottom: '2px solid #e5e7eb' }}>
                      <th style={{ padding: '8px 10px', textAlign: 'left' }}>标题</th>
                      <th style={{ padding: '8px 10px', textAlign: 'left', width: 90 }}>SKU</th>
                      <th style={{ padding: '8px 10px', textAlign: 'left', width: 100 }}>价格</th>
                      <th style={{ padding: '8px 10px', textAlign: 'left', width: 80 }}>可售</th>
                      <th style={{ padding: '8px 10px', textAlign: 'left', width: 120 }}>选项</th>
                      <th style={{ padding: '8px 10px', textAlign: 'center', width: 130 }}>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {variants.length === 0 && (
                      <tr><td colSpan={6} style={{ padding: 24, textAlign: 'center', color: '#9ca3af' }}>该产品暂无变体</td></tr>
                    )}
                    {variants.map((v) => {
                      const isEditing = editingId === v.id;
                      return (
                        <tr key={v.id} style={{ borderBottom: '1px solid #f3f4f6' }}>
                          <td style={{ padding: '6px 10px' }}>
                            {isEditing ? <input value={draft!.title} onChange={e => setDraft(d => ({ ...d!, title: e.target.value }))} style={inputStyle} /> : (v.title || '—')}
                          </td>
                          <td style={{ padding: '6px 10px' }}>
                            {isEditing ? <input value={draft!.sku} disabled readOnly style={{ ...inputStyle, background: '#f3f4f6', color: '#9ca3af' }} title="SKU 暂不支持通过此接口编辑" /> : (v.sku || '—')}
                          </td>
                          <td style={{ padding: '6px 10px' }}>
                            {isEditing ? <input value={draft!.price} onChange={e => setDraft(d => ({ ...d!, price: e.target.value }))} style={inputStyle} placeholder="如 199.00" /> : (v.price != null ? `$${v.price}` : '—')}
                          </td>
                          <td style={{ padding: '6px 10px' }}>
                            {isEditing ? (
                              <select value={draft!.available ? '1' : '0'} onChange={e => setDraft(d => ({ ...d!, available: e.target.value === '1' }))} style={inputStyle}>
                                <option value="1">可售</option>
                                <option value="0">不可售</option>
                              </select>
                            ) : (
                              <span style={{ fontSize: 12, color: v.available ? '#047857' : '#b45309' }}>{v.available == null ? '—' : v.available ? '可售' : '不可售'}</span>
                            )}
                          </td>
                          <td style={{ padding: '6px 10px' }}>
                            {isEditing ? (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                <input value={draft!.option1} onChange={e => setDraft(d => ({ ...d!, option1: e.target.value }))} placeholder="选项1" style={inputStyle} />
                                <input value={draft!.option2} onChange={e => setDraft(d => ({ ...d!, option2: e.target.value }))} placeholder="选项2" style={inputStyle} />
                                <input value={draft!.option3} onChange={e => setDraft(d => ({ ...d!, option3: e.target.value }))} placeholder="选项3" style={inputStyle} />
                              </div>
                            ) : (
                              <span style={{ fontSize: 12, color: '#6b7280' }}>{[v.option1, v.option2, v.option3].filter(Boolean).join(' / ') || '—'}</span>
                            )}
                          </td>
                          <td style={{ padding: '6px 10px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                            {isEditing ? (
                              <>
                                <button onClick={() => saveEdit(v)} disabled={savingId === v.id} style={{ ...btnSm('#00A0E9'), marginRight: 6 }}>{savingId === v.id ? '保存中…' : '保存'}</button>
                                <button onClick={cancelEdit} style={{ ...btnSm('#e5e7eb', '#374151') }}>取消</button>
                              </>
                            ) : (
                              <>
                                <button onClick={() => startEdit(v)} style={{ ...btnSm('#e5e7eb', '#374151'), marginRight: 6 }}>编辑</button>
                                <button onClick={() => handleDelete(v)} disabled={deletingId === v.id} style={{ ...btnSm('#dc2626') }}>{deletingId === v.id ? '删除中…' : '删除'}</button>
                              </>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* 新增变体 */}
              <div style={{ marginTop: 16, padding: 12, border: '1px dashed #d1d5db', borderRadius: 8 }}>
                <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>新增变体</div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                  <div style={{ flex: 2, minWidth: 140 }}>
                    <label style={{ fontSize: 11, color: '#6b7280', display: 'block', marginBottom: 2 }}>标题 *</label>
                    <input value={newDraft.title} onChange={e => setNewDraft(d => ({ ...d, title: e.target.value }))} style={inputStyle} />
                  </div>
                  <div style={{ flex: 1, minWidth: 90 }}>
                    <label style={{ fontSize: 11, color: '#6b7280', display: 'block', marginBottom: 2 }}>SKU</label>
                    <input value={newDraft.sku} onChange={e => setNewDraft(d => ({ ...d, sku: e.target.value }))} style={inputStyle} />
                  </div>
                  <div style={{ flex: 1, minWidth: 90 }}>
                    <label style={{ fontSize: 11, color: '#6b7280', display: 'block', marginBottom: 2 }}>价格</label>
                    <input value={newDraft.price} onChange={e => setNewDraft(d => ({ ...d, price: e.target.value }))} style={inputStyle} placeholder="199.00" />
                  </div>
                  <div style={{ flex: 1, minWidth: 90 }}>
                    <label style={{ fontSize: 11, color: '#6b7280', display: 'block', marginBottom: 2 }}>选项1</label>
                    <input value={newDraft.option1} onChange={e => setNewDraft(d => ({ ...d, option1: e.target.value }))} style={inputStyle} />
                  </div>
                  <button onClick={createVariantRow} disabled={creating} style={{ ...btnSm('#00A0E9') }}>{creating ? '新增中…' : '＋ 新增'}</button>
                </div>
              </div>
            </>
          )}
        </div>
        {dialog}
      </div>
    </div>
  );
}
