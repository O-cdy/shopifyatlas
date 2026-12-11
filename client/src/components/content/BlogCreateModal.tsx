/**
 * 阶段3(T1/P-CRUD-1)：手动新增博客弹窗。
 * 接通 P1-1 后端 POST /api/blogs（此前后端已实现但前端零调用）。
 * 必填（后端硬校验）：brand_id / region / language / url。
 */
import React, { useEffect, useState } from 'react';
import { toast } from '../toastStore';
import { createBlog, getBrands } from '../../services/api';
import { useRegion } from '../../context/RegionContext';
import { FormModal, formLabelStyle as label, formInputStyle as input, modalCancelBtnStyle, modalPrimaryBtnStyle } from '../shared/FormModal';

interface BrandOpt { id: number; name: string }

export function BlogCreateModal({ onClose, onCreated }: {
  onClose: () => void;
  onCreated: () => void;
}) {
  const { region, regions } = useRegion();
  const [brands, setBrands] = useState<BrandOpt[]>([]);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    brand_id: '' as string, region: region || 'US', language: 'en', url: '',
    title: '', excerpt: '', published_at: '',
  });
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm(prev => ({ ...prev, [k]: e.target.value }));

  useEffect(() => {
    getBrands().then((res: any) => setBrands(res?.data || [])).catch(() => { /* toast handled */ });
  }, []);

  const submit = async () => {
    if (!form.brand_id) { toast.error('请选择品牌'); return; }
    if (!form.url.trim()) { toast.error('链接 URL 不能为空'); return; }
    if (!form.language.trim()) { toast.error('语言码不能为空'); return; }

    setSaving(true);
    try {
      await createBlog({
        brand_id: Number(form.brand_id), region: form.region, language: form.language.trim(),
        url: form.url.trim(),
        title: form.title.trim() || undefined,
        excerpt: form.excerpt.trim() || undefined,
        published_at: form.published_at.trim() || undefined,
      });
      toast.success('博客已创建');
      onCreated();
      onClose();
    } catch { /* toast handled by interceptor */ }
    finally { setSaving(false); }
  };

  return (
    <FormModal title="新增博客" width={520} onClose={onClose} footer={
      <>
        <button onClick={onClose} disabled={saving} style={modalCancelBtnStyle}>取消</button>
        <button onClick={submit} disabled={saving} style={modalPrimaryBtnStyle}>{saving ? '创建中…' : '创建'}</button>
      </>
    }>
      <div style={{ display: 'flex', gap: 12, marginBottom: 12 }}>
        <div style={{ flex: 1 }}>
          <label style={label}>品牌 *</label>
          <select value={form.brand_id} onChange={set('brand_id')} style={input}>
            <option value="">请选择</option>
            {brands.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </div>
        <div style={{ flex: 1 }}>
          <label style={label}>区域 *</label>
          <select value={form.region} onChange={set('region')} style={input}>
            {regions.map(r => <option key={r.code} value={r.code}>{r.label}</option>)}
          </select>
        </div>
        <div style={{ width: 110 }}>
          <label style={label}>语言码 *</label>
          <input value={form.language} onChange={set('language')} style={input} placeholder="en / fr / de" />
        </div>
      </div>
      <div style={{ marginBottom: 12 }}>
        <label style={label}>链接 URL *</label>
        <input value={form.url} onChange={set('url')} style={input} placeholder="https://…" />
      </div>
      <div style={{ marginBottom: 12 }}>
        <label style={label}>标题</label>
        <input value={form.title} onChange={set('title')} style={input} />
      </div>
      <div style={{ marginBottom: 12 }}>
        <label style={label}>摘要</label>
        <textarea value={form.excerpt} onChange={set('excerpt')} rows={3} style={input} />
      </div>
      <div style={{ width: 180 }}>
        <label style={label}>发布时间</label>
        <input value={form.published_at} onChange={set('published_at')} style={input} placeholder="YYYY-MM-DD" />
      </div>
    </FormModal>
  );
}
