/**
 * 阶段3(T1/P-CRUD-1)：手动新增报告记录弹窗。
 * 接通 P1-1 后端 POST /api/reports（登记外部产出的报告元数据，不生成文件）。
 * 必填（后端硬校验）：title / format。
 */
import React, { useState } from 'react';
import { toast } from '../toastStore';
import { createReport } from '../../services/api';
import { FormModal, formLabelStyle as label, formInputStyle as input, modalCancelBtnStyle, modalPrimaryBtnStyle } from '../shared/FormModal';
import { formatDate } from '../../lib/display';

const FORMAT_OPTIONS: Array<{ value: 'md' | 'html' | 'json' | 'pdf'; label: string }> = [
  { value: 'md', label: 'Markdown (md)' },
  { value: 'html', label: 'HTML' },
  { value: 'json', label: 'JSON' },
  { value: 'pdf', label: 'PDF' },
];

export function ReportCreateModal({ analyses, onClose, onCreated }: {
  /** 复用 Reports 页已加载的分析列表，供可选关联 */
  analyses: Array<{ id: number; analyzed_at?: string | null }>;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    title: '', format: 'md' as 'md' | 'html' | 'json' | 'pdf', analysis_id: '' as string,
  });
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm(prev => ({ ...prev, [k]: e.target.value }));

  const submit = async () => {
    if (!form.title.trim()) { toast.error('报告标题不能为空'); return; }
    setSaving(true);
    try {
      await createReport({
        title: form.title.trim(), format: form.format,
        analysis_id: form.analysis_id === '' ? null : Number(form.analysis_id),
      });
      toast.success('报告记录已创建');
      onCreated();
      onClose();
    } catch { /* toast handled by interceptor */ }
    finally { setSaving(false); }
  };

  return (
    <FormModal title="新增报告记录" width={480} onClose={onClose} footer={
      <>
        <button onClick={onClose} disabled={saving} style={modalCancelBtnStyle}>取消</button>
        <button onClick={submit} disabled={saving} style={modalPrimaryBtnStyle}>{saving ? '创建中…' : '创建'}</button>
      </>
    }>
      <div style={{ fontSize: 12, color: '#9ca3af', marginBottom: 12 }}>
        登记一条报告元数据（如外部产出的报告）；如需系统生成报告文件，请使用上方「生成报告」按钮。
      </div>
      <div style={{ marginBottom: 12 }}>
        <label style={label}>报告标题 *</label>
        <input value={form.title} onChange={set('title')} style={input} placeholder="例如 2026-07 竞品价格月报" />
      </div>
      <div style={{ display: 'flex', gap: 12 }}>
        <div style={{ flex: 1 }}>
          <label style={label}>格式 *</label>
          <select value={form.format} onChange={set('format')} style={input}>
            {FORMAT_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
        <div style={{ flex: 1 }}>
          <label style={label}>关联分析（可选）</label>
          <select value={form.analysis_id} onChange={set('analysis_id')} style={input}>
            <option value="">不关联</option>
            {analyses.map(a => (
              <option key={a.id} value={a.id}>
                分析 #{a.id}{a.analyzed_at ? `（${formatDate(a.analyzed_at)}）` : ''}
              </option>
            ))}
          </select>
        </div>
      </div>
    </FormModal>
  );
}
