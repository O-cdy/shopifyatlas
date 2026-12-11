/**
 * 行业配置弹窗。
 *
 * 1) 切换行业：选择已有行业配置，父组件据此渲染表头与筛选器，并标注配置来源。
 * 2) 从站点推断字段：选站点 → 预览字段名/类型/单位/置信度 → 用户调整并保存为行业配置；
 *    若字段集匹配到已有行业，会提示将归入该行业，避免重复建配置。
 */
import { useState, useCallback } from 'react';
import { ErrorState } from '../ErrorState';
import {
  getSites, inferSchemaForSite, upsertIndustryConfig,
} from '../../services/api';
import type { DisplayColumn, InferredIndustry } from '../../services/types';
import { toast } from '../toastStore';

interface ConfigSummary { industry_key: string; display_name: string; auto_generated: number; }

interface ModalProps {
  configs: ConfigSummary[];
  activeKey: string;
  onSwitch: (key: string) => void;
  onConfigsChanged: () => void;
  onClose: () => void;
}

export function IndustryConfigModal({ configs, activeKey, onSwitch, onConfigsChanged, onClose }: ModalProps) {
  const [switchKey, setSwitchKey] = useState(activeKey);
  const [sites, setSites] = useState<any[]>([]);
  /** P2：站点加载失败错误态（原静默降级为 []，吞错致下拉空且无提示）。 */
  const [sitesError, setSitesError] = useState<string | null>(null);
  const [siteId, setSiteId] = useState<number | ''>('');
  const [inferring, setInferring] = useState(false);
  const [preview, setPreview] = useState<InferredIndustry | null>(null);
  const [editLabels, setEditLabels] = useState<Record<string, string>>({});
  const [include, setInclude] = useState<Record<string, boolean>>({});
  const [displayName, setDisplayName] = useState('');
  const [industryKey, setIndustryKey] = useState('');
  const [matchedExistingKey, setMatchedExistingKey] = useState<string | null>(null); // 匹配到的已有行业
  const [saving, setSaving] = useState(false);

  const loadSites = useCallback(async () => {
    try {
      const res = await getSites();
      setSites((res?.data as any[]) || []);
    } catch (e: any) { setSites([]); setSitesError(e?.message || '加载站点失败'); }
  }, []);

  const doInfer = async () => {
    if (siteId === '') { toast.error('请先选择站点'); return; }
    setInferring(true);
    setPreview(null);
    setMatchedExistingKey(null);
    try {
      const res = await inferSchemaForSite(Number(siteId));
      const ind = res?.data as InferredIndustry | undefined;
      if (!ind || !ind.fields || ind.fields.length === 0) {
        toast.warning('该站点无足够产品样本（需先爬取且 ≥1 条）');
        return;
      }
      setPreview(ind);
      setEditLabels(Object.fromEntries(ind.fields.map(f => [f.key, f.label])));
      setInclude(Object.fromEntries(ind.fields.map(f => [f.key, f.confidence >= 0.3])));

      // 检测是否匹配到已有行业（返回的 key 与原始品牌名不同即已匹配）
      const isMatched = configs.some(c => c.industry_key === ind.industryKey);
      if (isMatched) {
        setMatchedExistingKey(ind.industryKey);
        const matchedCfg = configs.find(c => c.industry_key === ind.industryKey);
        setDisplayName(matchedCfg?.display_name || ind.displayName);
        setIndustryKey(ind.industryKey);
      } else {
        setDisplayName(ind.displayName || '');
        setIndustryKey(ind.industryKey || '');
      }
    } catch { /* toast handled */ }
    finally { setInferring(false); }
  };

  const doSave = async () => {
    const key = industryKey.trim();
    if (!key) { toast.error('行业 key 不能为空'); return; }
    if (!preview) { toast.error('请先推断字段'); return; }
    const kept = preview.fields.filter(f => include[f.key]);
    if (kept.length === 0) { toast.error('至少保留一个字段'); return; }
    const displayColumns: DisplayColumn[] = kept.map(f => ({
      key: f.key, label: editLabels[f.key] || f.label, type: f.type, unit: f.unit, enumOptions: f.enumOptions,
    }));
    const filterFields: DisplayColumn[] = displayColumns.filter(c => c.type === 'enum' || c.type === 'number' || c.type === 'boolean');
    const categoryMap = Object.fromEntries((preview.categories || []).map(c => [c, c]));
    const specSchema = Object.fromEntries(kept.map(f => [f.key, { type: f.type, unit: f.unit, label: editLabels[f.key] || f.label, enumOptions: f.enumOptions }]));
    setSaving(true);
    try {
      await upsertIndustryConfig(key, {
        display_name: displayName.trim() || key,
        display_columns: displayColumns,
        filter_fields: filterFields,
        category_map: categoryMap,
        spec_schema: specSchema,
      });
      toast.success(`已保存行业配置「${displayName.trim() || key}」`);
      onConfigsChanged();
      onSwitch(key);
      onClose();
    } catch { /* toast handled */ }
    finally { setSaving(false); }
  };

  const barColor = (c: number) => (c >= 0.6 ? '#16a34a' : c >= 0.3 ? '#d97706' : '#dc2626');

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)', zIndex: 1100, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div onClick={e => e.stopPropagation()} style={{ background: '#fff', borderRadius: 10, padding: 20, width: 640, maxWidth: '94vw', maxHeight: '90vh', overflowY: 'auto', boxShadow: '0 12px 40px rgba(0,0,0,0.18)' }}>
        <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 4 }}>行业字段配置</div>
        <div style={{ fontSize: 12, color: '#94a3b8', marginBottom: 16 }}>
          切换行业以动态渲染表头/筛选器（同行业品牌共享配置）；或从站点推断字段，自动匹配到已有行业。
        </div>

        {/* 1) 当前行业切换 */}
        <div style={{ marginBottom: 18 }}>
          <label style={{ fontSize: 12, color: '#6b7280', display: 'block', marginBottom: 4 }}>当前行业</label>
          <div style={{ display: 'flex', gap: 8 }}>
            <select value={switchKey} onChange={(e) => setSwitchKey(e.target.value)}
                    style={{ flex: 1, padding: '7px 8px', border: '1px solid #d1d5db', borderRadius: 6, fontSize: 13 }}>
              {configs.map(c => (
                <option key={c.industry_key} value={c.industry_key}>
                  {c.display_name}{c.auto_generated ? '（系统推断）' : '（人工确认）'}
                </option>
              ))}
            </select>
            <button onClick={() => { onSwitch(switchKey); onClose(); }}
                    style={{ padding: '7px 16px', borderRadius: 6, border: 'none', background: '#00A0E9', color: '#fff', cursor: 'pointer', fontSize: 13 }}>
              切换
            </button>
          </div>
        </div>

        <div style={{ borderTop: '1px solid #e5e7eb', margin: '16px 0' }} />

        {/* 2) 从站点自动推断字段（自动匹配已有行业） */}
        <div style={{ marginBottom: 8, fontSize: 13.5, fontWeight: 600 }}>从站点推断字段（自动匹配行业）</div>
        <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
          <select value={siteId} onChange={(e) => { setSiteId(e.target.value === '' ? '' : Number(e.target.value)); setPreview(null); }}
                  onClick={loadSites}
                  style={{ flex: 1, padding: '7px 8px', border: '1px solid #d1d5db', borderRadius: 6, fontSize: 13 }}>
            <option value="">选择站点（点击展开）…</option>
            {sites.map(s => (
              <option key={s.id} value={s.id}>{s.brand_name || '品牌'} · {s.region || '—'} · {s.site_url}</option>
            ))}
          </select>
          <button onClick={doInfer} disabled={inferring}
                  style={{ padding: '7px 16px', borderRadius: 6, border: '1px solid #00A0E9', background: '#fff', color: '#00A0E9', cursor: inferring ? 'not-allowed' : 'pointer', fontSize: 13, fontWeight: 500 }}>
            {inferring ? '推断中…' : '推断字段'}
          </button>
        </div>

        {sitesError && (
          <ErrorState title="站点加载失败" description="无法获取站点列表，无法自动推断字段。请重试或检查后端服务。" detail={sitesError} onAction={loadSites} />
        )}

        {preview && (
          <div style={{ background: '#f8fafc', border: '1px solid #e5e7eb', borderRadius: 8, padding: 14, marginBottom: 14 }}>
            {/* 行业匹配提示 */}
            {matchedExistingKey && (
              <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 6, padding: '8px 12px', marginBottom: 12, fontSize: 12.5, color: '#0369a1', display: 'flex', alignItems: 'center', gap: 6 }}>
                <span>✅</span>
                <span>字段集与已有行业 <strong>{configs.find(c => c.industry_key === matchedExistingKey)?.display_name || matchedExistingKey}</strong> 匹配，将<strong>合并</strong>到该行业（不新建）。</span>
              </div>
            )}
            {!matchedExistingKey && preview.industryKey && !configs.some(c => c.industry_key === preview.industryKey) && (
              <div style={{ background: '#fefce8', border: '1px solid #fde68a', borderRadius: 6, padding: '8px 12px', marginBottom: 12, fontSize: 12.5, color: '#b45309', display: 'flex', alignItems: 'center', gap: 6 }}>
                <span>🆕</span>
                <span>将创建 <strong>新行业</strong>配置（与现有行业字段集差异较大）。</span>
              </div>
            )}
            <div style={{ fontSize: 12, color: '#64748b', marginBottom: 10 }}>
              样本 {preview.sampleSize} 个 · 检测到 {preview.fields.length} 个参数候选（勾选保留，置信度低可丢弃）
            </div>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                <tr style={{ textAlign: 'left', color: '#6b7280' }}>
                  <th style={{ padding: '4px 6px', width: 28 }}></th>
                  <th style={{ padding: '4px 6px' }}>字段名</th>
                  <th style={{ padding: '4px 6px' }}>类型</th>
                  <th style={{ padding: '4px 6px' }}>单位</th>
                  <th style={{ padding: '4px 6px', width: 90 }}>置信度</th>
                </tr>
              </thead>
              <tbody>
                {preview.fields.map(f => (
                  <tr key={f.key} style={{ borderTop: '1px solid #eef2f7' }}>
                    <td style={{ padding: '4px 6px' }}>
                      <input type="checkbox" checked={!!include[f.key]} onChange={(e) => { const n = { ...include }; n[f.key] = e.target.checked; setInclude(n); }} />
                    </td>
                    <td style={{ padding: '4px 6px' }}>
                      <input value={editLabels[f.key] ?? f.label} onChange={(e) => { const n = { ...editLabels }; n[f.key] = e.target.value; setEditLabels(n); }}
                             style={{ width: '100%', padding: '4px 6px', border: '1px solid #d1d5db', borderRadius: 5, fontSize: 12 }} />
                      <div style={{ fontSize: 10, color: '#9ca3af' }}>{f.key}</div>
                    </td>
                    <td style={{ padding: '4px 6px' }}>
                      <span style={{ background: '#eff6ff', color: '#0369a1', borderRadius: 4, padding: '1px 6px' }}>{f.type}</span>
                    </td>
                    <td style={{ padding: '4px 6px', color: '#64748b' }}>{f.unit || '—'}</td>
                    <td style={{ padding: '4px 6px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <div style={{ flex: 1, height: 5, background: '#e5e7eb', borderRadius: 3, overflow: 'hidden' }}>
                          <div style={{ width: `${Math.round(f.confidence * 100)}%`, height: '100%', background: barColor(f.confidence) }} />
                        </div>
                        <span style={{ fontSize: 10, color: barColor(f.confidence), width: 30, textAlign: 'right' }}>{Math.round(f.confidence * 100)}%</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div style={{ display: 'flex', gap: 12, marginTop: 12 }}>
              <div style={{ flex: 1 }}>
                <label style={{ fontSize: 11, color: '#6b7280', display: 'block', marginBottom: 3 }}>行业展示名</label>
                <input value={displayName} onChange={(e) => setDisplayName(e.target.value)}
                       style={{ width: '100%', padding: '6px 8px', border: '1px solid #d1d5db', borderRadius: 6, fontSize: 13 }} />
              </div>
              <div style={{ flex: 1 }}>
                <label style={{ fontSize: 11, color: '#6b7280', display: 'block', marginBottom: 3 }}>行业 key（保存后切换用）</label>
                <input value={industryKey} onChange={(e) => setIndustryKey(e.target.value.replace(/\s+/g, '_'))}
                       style={{ width: '100%', padding: '6px 8px', border: '1px solid #d1d5db', borderRadius: 6, fontSize: 13 }} />
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
              <button onClick={doSave} disabled={saving}
                      style={{ padding: '8px 18px', borderRadius: 6, border: 'none', background: '#16a34a', color: '#fff', cursor: saving ? 'not-allowed' : 'pointer', fontSize: 13, fontWeight: 500 }}>
                {saving ? '保存中…' : '保存为行业配置'}
              </button>
            </div>
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 4 }}>
          <button onClick={onClose}
                  style={{ padding: '7px 16px', borderRadius: 6, border: '1px solid #d1d5db', background: '#fff', cursor: 'pointer', fontSize: 13 }}>
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}
