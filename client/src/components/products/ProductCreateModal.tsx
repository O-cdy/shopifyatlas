/**
 * 阶段3(T1/P-CRUD-1)：手动新增产品弹窗。
 * 接通 P1-1 后端 POST /api/products；可选「初始变体」区同时接通 POST /api/products/:id/variants。
 * 必填（后端硬校验）：品牌 / 名称 / 品类 / 子品类 / 类型。
 */
import React, { useEffect, useState } from 'react';
import { toast } from '../toastStore';
import { createProduct, createVariant, getBrands } from '../../services/api';
import { CATEGORY_OPTIONS, SUB_CATEGORY_OPTIONS, PRODUCT_TYPE_OPTIONS } from '../../constants/api';
import { useRegion } from '../../context/RegionContext';
import { FormModal, formLabelStyle as label, formInputStyle as input, modalCancelBtnStyle, modalPrimaryBtnStyle } from '../shared/FormModal';

interface BrandOpt { id: number; name: string }

export function ProductCreateModal({ onClose, onCreated }: {
  onClose: () => void;
  onCreated: () => void;
}) {
  const { region, regions } = useRegion();
  const [brands, setBrands] = useState<BrandOpt[]>([]);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    brandId: '' as string, name: '', category: CATEGORY_OPTIONS[0].value as string,
    sub_category: SUB_CATEGORY_OPTIONS[0].value as string, type: PRODUCT_TYPE_OPTIONS[1].value as string,
    region: region || 'US', price: '', currency: 'USD', url: '',
    variantTitle: '', variantPrice: '',
  });
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm(prev => ({ ...prev, [k]: e.target.value }));

  useEffect(() => {
    getBrands().then((res: any) => setBrands(res?.data || [])).catch(() => { /* toast handled */ });
  }, []);

  const submit = async () => {
    if (!form.brandId) { toast.error('请选择品牌'); return; }
    if (!form.name.trim()) { toast.error('产品名称不能为空'); return; }
    const price = form.price.trim() === '' ? undefined : Number(form.price);
    if (price !== undefined && (!isFinite(price) || price < 0)) { toast.error('价格须为非负数字'); return; }
    const vPrice = form.variantPrice.trim() === '' ? undefined : Number(form.variantPrice);
    if (vPrice !== undefined && (!isFinite(vPrice) || vPrice < 0)) { toast.error('变体价格须为非负数字'); return; }

    setSaving(true);
    try {
      const res: any = await createProduct({
        brandId: Number(form.brandId), name: form.name.trim(),
        category: form.category, sub_category: form.sub_category, type: form.type,
        region: form.region, price: price ?? null, currency: form.currency.trim() || 'USD',
        url: form.url.trim() || undefined,
      });
      const productId = res?.product?.id;
      if (productId && form.variantTitle.trim()) {
        await createVariant(productId, { title: form.variantTitle.trim(), price: vPrice ?? null, currency: form.currency.trim() || 'USD' });
      }
      toast.success('产品已创建');
      onCreated();
      onClose();
    } catch { /* toast handled by interceptor */ }
    finally { setSaving(false); }
  };

  return (
    <FormModal title="新增产品" onClose={onClose} footer={
      <>
        <button onClick={onClose} disabled={saving} style={modalCancelBtnStyle}>取消</button>
        <button onClick={submit} disabled={saving} style={modalPrimaryBtnStyle}>{saving ? '创建中…' : '创建'}</button>
      </>
    }>
      <div style={{ display: 'flex', gap: 12, marginBottom: 12 }}>
        <div style={{ flex: 1 }}>
          <label style={label}>品牌 *</label>
          <select value={form.brandId} onChange={set('brandId')} style={input}>
            <option value="">请选择</option>
            {brands.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </div>
        <div style={{ flex: 1 }}>
          <label style={label}>区域</label>
          <select value={form.region} onChange={set('region')} style={input}>
            {regions.map(r => <option key={r.code} value={r.code}>{r.label}</option>)}
          </select>
        </div>
      </div>
      <div style={{ marginBottom: 12 }}>
        <label style={label}>产品名称 *</label>
        <input value={form.name} onChange={set('name')} style={input} placeholder="例如 AC200L Portable Power Station" />
      </div>
      <div style={{ display: 'flex', gap: 12, marginBottom: 12 }}>
        <div style={{ flex: 1 }}>
          <label style={label}>品类 *</label>
          <select value={form.category} onChange={set('category')} style={input}>
            {CATEGORY_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
        <div style={{ flex: 1 }}>
          <label style={label}>子品类(容量段) *</label>
          <select value={form.sub_category} onChange={set('sub_category')} style={input}>
            {SUB_CATEGORY_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
        <div style={{ flex: 1 }}>
          <label style={label}>类型 *</label>
          <select value={form.type} onChange={set('type')} style={input}>
            {PRODUCT_TYPE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 12, marginBottom: 12 }}>
        <div style={{ flex: 1 }}>
          <label style={label}>价格</label>
          <input value={form.price} onChange={set('price')} style={input} placeholder="留空为未知" />
        </div>
        <div style={{ width: 110 }}>
          <label style={label}>币种</label>
          <input value={form.currency} onChange={set('currency')} style={input} />
        </div>
      </div>
      <div style={{ marginBottom: 12 }}>
        <label style={label}>来源 URL（溯源建议填写）</label>
        <input value={form.url} onChange={set('url')} style={input} placeholder="https://…" />
      </div>
      <div style={{ borderTop: '1px dashed #e5e7eb', paddingTop: 12 }}>
        <div style={{ fontSize: 12, color: '#9ca3af', marginBottom: 8 }}>初始变体（可选，填写标题即创建）</div>
        <div style={{ display: 'flex', gap: 12 }}>
          <div style={{ flex: 2 }}>
            <label style={label}>变体标题</label>
            <input value={form.variantTitle} onChange={set('variantTitle')} style={input} placeholder="例如 AC200L + B300K" />
          </div>
          <div style={{ flex: 1 }}>
            <label style={label}>变体价格</label>
            <input value={form.variantPrice} onChange={set('variantPrice')} style={input} />
          </div>
        </div>
      </div>
    </FormModal>
  );
}
