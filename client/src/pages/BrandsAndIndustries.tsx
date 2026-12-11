/**
 * BrandsAndIndustries — 品牌与行业配置管理页面
 *
 * 本页专注业务配置，包含两大块：
 *  - 品牌管理：本品 / 竞品登记、编辑、删除（含站点则拒删）；
 *  - 行业配置：行业配置列表 / 从站点推断字段 / 字段明细预览编辑。
 *
 * 设计原则：
 *  - 本页是「品牌 + 行业配置」的 Single Source of Truth；
 *  - 出口代理等全局爬虫基建已迁至独立的「系统设置」页（与行业配置正交）。
 */
import { useCallback, useEffect, useState } from 'react';
import { PageHeader } from '../components/PageHeader';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { LoadingSpinner } from '../components/LoadingSpinner';
import { ProjectBrandPanel } from '../components/projects/ProjectBrandPanel';
import { toast } from '../components/toastStore';
import { useConfirm } from '../hooks/useConfirm';
import { formatDate } from '../lib/display';
import {
  listIndustryConfigs, getIndustryConfig, upsertIndustryConfig,
  getSites, inferSchemaForSite,
  getBrands, updateBrand, deleteBrand, createBrand,
  type BrandRecord,
} from '../services/api';
import type { DisplayColumn, IndustryConfig, InferredIndustry } from '../services/types';

interface ConfigSummary { industry_key: string; display_name: string; auto_generated: number; created_at?: string; updated_at?: string; }

export function BrandsAndIndustries() {
  const [configs, setConfigs] = useState<ConfigSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [configError, setConfigError] = useState<string | null>(null);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [activeDetail, setActiveDetail] = useState<IndustryConfig | null>(null);
  /** P2：行业详情加载失败错误态（原静默降级为 null，吞错致详情误显空）。 */
  const [detailError, setDetailError] = useState<string | null>(null);

  // 推断区状态
  const [sites, setSites] = useState<any[]>([]);
  const [siteId, setSiteId] = useState<number | ''>('');
  const [inferring, setInferring] = useState(false);
  const [preview, setPreview] = useState<InferredIndustry | null>(null);
  const [editLabels, setEditLabels] = useState<Record<string, string>>({});
  const [include, setInclude] = useState<Record<string, boolean>>({});
  const [displayName, setDisplayName] = useState('');
  const [industryKey, setIndustryKey] = useState('');
  const [matchedExistingKey, setMatchedExistingKey] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // C4：品牌管理（用户自治 CRUD）
  const [brands, setBrands] = useState<BrandRecord[]>([]);
  const [loadingBrands, setLoadingBrands] = useState(true);
  const [brandsError, setBrandsError] = useState<string | null>(null);
  const [editBrandId, setEditBrandId] = useState<number | null>(null);
  const [brandDraft, setBrandDraft] = useState<{ name?: string; website?: string; logo_url?: string; is_competitor?: boolean; sort_order?: number; default_region?: string }>({});

  // 阶段5(#439)：手动登记新品牌（填补"只能经 discover 隐式建"的自主权缺口）；与编辑态共用 draft 形状但独立 state，避免互相污染。
  const [newBrand, setNewBrand] = useState<{ name?: string; website?: string; is_competitor?: boolean; default_region?: string }>({ is_competitor: true, default_region: 'US' });
  const [creatingBrand, setCreatingBrand] = useState(false);
  const createNewBrand = async () => {
    const name = (newBrand.name || '').trim();
    if (!name) { toast.error('请填写品牌名称'); return; }
    setCreatingBrand(true);
    try {
      const res = await createBrand({
        name,
        website: newBrand.website?.trim() || undefined,
        is_competitor: newBrand.is_competitor ?? true,
        default_region: newBrand.default_region || 'US',
      });
      if (res?.created === false) {
        toast.warning(`品牌「${name}」已存在，已定位到现有记录`);
      } else {
        toast.success(`已手动登记品牌「${name}」`);
      }
      setNewBrand({ is_competitor: true, default_region: 'US' });
      loadBrands();
    } catch { /* toast 已弹 */ }
    finally { setCreatingBrand(false); }
  };

  const loadBrands = useCallback(async () => {
    try {
      const res = await getBrands();
      setBrands((res?.data as BrandRecord[]) || []);
      setBrandsError(null);
    } catch (e: any) {
      console.error('加载品牌失败:', e);
      setBrandsError(e?.message || '加载品牌失败');
    } finally { setLoadingBrands(false); }
  }, []);
  useEffect(() => { loadBrands(); }, [loadBrands]);

  const startEditBrand = (b: BrandRecord) => {
    setEditBrandId(b.id);
    setBrandDraft({
      name: b.name, website: b.website,
      is_competitor: !!b.is_competitor, sort_order: b.sort_order,
      default_region: b.default_region || 'US',
    });
  };
  const cancelEditBrand = () => { setEditBrandId(null); setBrandDraft({}); };
  const saveBrand = async (id: number) => {
    try {
      await updateBrand(id, brandDraft as any);
      toast.success('品牌已更新');
      cancelEditBrand();
      loadBrands();
    } catch { /* toast */ }
  };
  const { confirm, dialog } = useConfirm();

  const removeBrand = (b: BrandRecord) => {
    confirm({
      title: '删除品牌',
      message: `确认删除品牌「${b.name}」？若含已接入站点将被拒绝，须先删站点。`,
      danger: true,
      onConfirm: async () => {
        await deleteBrand(b.id);
        toast.success(`已删除品牌「${b.name}」`);
        loadBrands();
      },
    });
  };

  const loadConfigs = useCallback(async () => {
    try {
      const res = await listIndustryConfigs();
      setConfigs((res?.data as ConfigSummary[]) || []);
      setConfigError(null);
    } catch (e: any) {
      console.error('加载行业配置失败:', e);
      setConfigError(e?.message || '加载行业配置失败');
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { loadConfigs(); }, [loadConfigs]);

  const loadDetail = async (key: string) => {
    setActiveKey(key);
    setDetailError(null);
    try {
      const res = await getIndustryConfig(key);
      setActiveDetail(res?.data ?? null);
    } catch (e: any) { setActiveDetail(null); setDetailError(e?.message || '加载行业详情失败'); }
  };

  const loadSites = useCallback(async () => {
    try {
      const res = await getSites();
      setSites((res?.data as any[]) || []);
    } catch { setSites([]); }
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
      const isMatched = configs.some(c => c.industry_key === ind.industryKey);
      if (isMatched) {
        setMatchedExistingKey(ind.industryKey);
        const m = configs.find(c => c.industry_key === ind.industryKey);
        setDisplayName(m?.display_name || ind.displayName);
        setIndustryKey(ind.industryKey);
      } else {
        setDisplayName(ind.displayName || '');
        setIndustryKey(ind.industryKey || '');
      }
    } catch { /* toast */ }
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
      setPreview(null);
      loadConfigs();
      if (activeKey === key) loadDetail(key);
    } catch { /* toast */ }
    finally { setSaving(false); }
  };

  const barColor = (c: number) => (c >= 0.6 ? '#16a34a' : c >= 0.3 ? '#d97706' : '#dc2626');

  return (
    <div>
      <PageHeader description="管理品牌（本品 / 竞品）与全局行业字段配置。同一行业的所有品牌共享一套表头 / 筛选器定义；从站点自动推断时系统会智能匹配到已有行业。" />

      {/* P2：项目内品牌管理面板（热插拔） */}
      <div style={{ border: '1px solid var(--paper-border, #e5e7eb)', borderRadius: 10, padding: 16, background: 'var(--paper-card, #fff)', marginBottom: 24 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
          <span style={{ fontSize: 15, fontWeight: 600 }}>项目品牌配置</span>
          <span style={{ fontSize: 11.5, color: 'var(--paper-ink-muted, #9ca3af)' }}>当前项目内的主品牌与对比品牌</span>
        </div>
        <ProjectBrandPanel compact />
      </div>

      {/* C4：品牌管理（用户自治 CRUD） */}
      <div style={{ border: '1px solid #e5e7eb', borderRadius: 10, padding: 16, background: '#fff', marginBottom: 24 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
          <span style={{ fontSize: 15, fontWeight: 600 }}>品牌管理</span>
          <span style={{ fontSize: 11.5, color: '#9ca3af' }}>{brands.length} 个品牌 · 含站点则禁止删除</span>
        </div>

        {/* 阶段5(#439)：手动登记品牌入口 —— 轻量表单，仅必填 name，其余沿用后端缺省 */}
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '10px 12px', border: '1px dashed #d1d5db', borderRadius: 8, background: '#fafafa', marginBottom: 12 }}>
          <input value={newBrand.name ?? ''} onChange={e => setNewBrand(d => ({ ...d, name: e.target.value }))}
                 style={{ width: 160, padding: '6px 9px', border: '1px solid #d1d5db', borderRadius: 6, fontSize: 13 }} placeholder="新品牌名称（必填）" />
          <input value={newBrand.website ?? ''} onChange={e => setNewBrand(d => ({ ...d, website: e.target.value }))}
                 style={{ width: 220, padding: '6px 9px', border: '1px solid #d1d5db', borderRadius: 6, fontSize: 12 }} placeholder="官网（可选）" />
          <select value={newBrand.default_region ?? 'US'} onChange={e => setNewBrand(d => ({ ...d, default_region: e.target.value }))}
                  style={{ padding: '6px 9px', border: '1px solid #d1d5db', borderRadius: 6, fontSize: 12 }}>
            <option value="US">US</option><option value="EU">EU</option><option value="UK">UK</option><option value="JP">JP</option><option value="AU">AU</option><option value="CA">CA</option>
          </select>
          <label style={{ fontSize: 12, color: '#6b7280', display: 'flex', alignItems: 'center', gap: 4 }}>
            <input type="checkbox" checked={!!newBrand.is_competitor} onChange={e => setNewBrand(d => ({ ...d, is_competitor: e.target.checked }))} />
            竞品
          </label>
          <button onClick={createNewBrand} disabled={creatingBrand}
                  style={{ padding: '6px 14px', borderRadius: 6, border: 'none', background: '#00A0E9', color: '#fff', cursor: creatingBrand ? 'not-allowed' : 'pointer', fontSize: 12, fontWeight: 500 }}>
            {creatingBrand ? '登记中…' : '+ 手动登记品牌'}
          </button>
        </div>
        {loadingBrands ? (
          <div style={{ padding: 20, textAlign: 'center' }}><LoadingSpinner text="加载品牌…" /></div>
        ) : brandsError ? (
          <ErrorState title="加载品牌失败" description="无法获取品牌列表，请检查后端服务是否在运行，或点击重试。" detail={brandsError} actionLabel="重试" onAction={loadBrands} />
        ) : brands.length === 0 ? (
          <div style={{ fontSize: 12.5, color: '#9ca3af', padding: '8px 0' }}>暂无品牌。</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {brands.map(b => (
              <div key={b.id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '8px 10px', border: '1px solid #f1f5f9', borderRadius: 8, background: b.is_competitor ? '#fff' : '#f0fdf4' }}>
                {editBrandId === b.id ? (
                  <>
                    <input value={brandDraft.name ?? ''} onChange={e => setBrandDraft(d => ({ ...d, name: e.target.value }))}
                           style={{ width: 140, padding: '5px 8px', border: '1px solid #d1d5db', borderRadius: 6, fontSize: 13 }} placeholder="品牌名" />
                    <input value={brandDraft.website ?? ''} onChange={e => setBrandDraft(d => ({ ...d, website: e.target.value }))}
                           style={{ width: 200, padding: '5px 8px', border: '1px solid #d1d5db', borderRadius: 6, fontSize: 12 }} placeholder="官网" />
                    <select value={brandDraft.default_region ?? 'US'} onChange={e => setBrandDraft(d => ({ ...d, default_region: e.target.value }))}
                            style={{ padding: '5px 8px', border: '1px solid #d1d5db', borderRadius: 6, fontSize: 12 }}>
                      <option value="US">US</option><option value="EU">EU</option><option value="UK">UK</option><option value="JP">JP</option><option value="AU">AU</option><option value="CA">CA</option>
                    </select>
                    <label style={{ fontSize: 12, color: '#6b7280', display: 'flex', alignItems: 'center', gap: 4 }}>
                      <input type="checkbox" checked={!!brandDraft.is_competitor} onChange={e => setBrandDraft(d => ({ ...d, is_competitor: e.target.checked }))} />
                      竞品
                    </label>
                    <button onClick={() => saveBrand(b.id)} style={{ padding: '5px 12px', borderRadius: 6, border: 'none', background: '#16a34a', color: '#fff', cursor: 'pointer', fontSize: 12 }}>保存</button>
                    <button onClick={cancelEditBrand} style={{ padding: '5px 12px', borderRadius: 6, border: '1px solid #d1d5db', background: '#fff', cursor: 'pointer', fontSize: 12 }}>取消</button>
                  </>
                ) : (
                  <>
                    <span style={{ fontWeight: 600, fontSize: 14 }}>{b.name}</span>
                    <span style={{ fontSize: 11, color: '#9ca3af' }}>{b.website}</span>
                    <span style={{ fontSize: 11, padding: '1px 7px', borderRadius: 999, background: b.is_competitor ? '#fef2f2' : '#dcfce7', color: b.is_competitor ? '#dc2626' : '#15803d' }}>
                      {b.is_competitor ? '竞品' : '本品'}
                    </span>
                    <span style={{ fontSize: 11, color: '#6b7280' }}>{b.default_region || '—'}</span>
                    <span style={{ fontSize: 11, color: '#9ca3af' }}>#{b.sort_order}</span>
                    <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                      <button onClick={() => startEditBrand(b)} style={{ padding: '5px 12px', borderRadius: 6, border: '1px solid #00A0E9', background: '#fff', color: '#00A0E9', cursor: 'pointer', fontSize: 12 }}>编辑</button>
                      <button onClick={() => removeBrand(b)} style={{ padding: '5px 12px', borderRadius: 6, border: '1px solid #dc2626', background: '#fff', color: '#dc2626', cursor: 'pointer', fontSize: 12 }}>删除</button>
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 行业配置列表 */}
      <div className="grid-cards-320" style={{ gap: 16, marginBottom: 24 }}>
        {loading ? (
          <div style={{ gridColumn: '1/-1', padding: 40, textAlign: 'center' }}><LoadingSpinner text="加载行业配置..." /></div>
        ) : configError ? (
          <div style={{ gridColumn: '1/-1' }}>
            <ErrorState title="加载行业配置失败" description="无法获取行业配置列表，请检查后端服务是否在运行，或点击重试。" detail={configError} actionLabel="重试" onAction={loadConfigs} />
          </div>
        ) : configs.length === 0 ? (
          <div style={{ gridColumn: '1/-1' }}>
            <EmptyState title="暂无行业配置" description="系统会自动从已爬取站点推断行业配置，或你可以手动创建。" icon={
              <svg width="48" height="48" viewBox="0 0 64 64" fill="none"><rect x="8" y="12" width="48" height="40" rx="4" stroke="#e5e7eb" strokeWidth="2" fill="#f9fafb" /><line x1="16" y1="24" x2="48" y2="24" stroke="#cbd5e1" strokeWidth="2" /><line x1="16" y1="32" x2="40" y2="32" stroke="#cbd5e1" strokeWidth="2" /><line x1="16" y1="40" x2="36" y2="40" stroke="#cbd5e1" strokeWidth="2" /></svg>
            } />
          </div>
        ) : configs.map(cfg => (
          <div key={cfg.industry_key}
               onClick={() => loadDetail(cfg.industry_key)}
               style={{ cursor: 'pointer', border: `2px solid ${activeKey === cfg.industry_key ? '#00A0E9' : '#e5e7eb'}`, borderRadius: 10, padding: 16, background: '#fff', transition: 'border-color .15s' }}
               onMouseEnter={e => { if (activeKey !== cfg.industry_key) (e.currentTarget as HTMLElement).style.borderColor = '#bfdbfe'; }}
               onMouseLeave={e => { if (activeKey !== cfg.industry_key) (e.currentTarget as HTMLElement).style.borderColor = '#e5e7eb'; }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', marginBottom: 8 }}>
              <span style={{ fontWeight: 600, fontSize: 15, color: '#1f2937' }}>{cfg.display_name}</span>
              <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 999, background: cfg.auto_generated ? '#fef3c7' : '#eff6ff', color: cfg.auto_generated ? '#b45309' : '#0369a1' }}>
                {cfg.auto_generated ? '系统推断' : '人工确认'}
              </span>
            </div>
            <code style={{ fontSize: 11.5, color: '#9ca3af', background: '#f3f4f6', padding: '2px 6px', borderRadius: 4 }}>{cfg.industry_key}</code>
            <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 6 }}>
              更新于 {cfg.updated_at ? formatDate(cfg.updated_at) : '—'}
            </div>
          </div>
        ))}
      </div>

      {/* 选中行业的详情 */}
      {detailError ? (
        <ErrorState
          title="加载行业详情失败"
          description="无法获取该行业的字段定义，请重试或检查后端服务。"
          detail={detailError}
          onAction={() => { if (activeKey) loadDetail(activeKey); }}
        />
      ) : activeDetail && (
        <div style={{ border: '1px solid #e5e7eb', borderRadius: 10, overflow: 'hidden', marginBottom: 24 }}>
          <div style={{ padding: '14px 18px', background: '#f9fafb', borderBottom: '1px solid #e5e7eb', display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ fontWeight: 600, fontSize: 15 }}>{activeDetail.display_name}</span>
            <code style={{ fontSize: 11, color: '#9ca3af' }}>({activeKey})</code>
          </div>
          <div style={{ padding: 16, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
            <div>
              <div style={{ fontSize: 12, fontWeight: 600, color: '#6b7280', marginBottom: 8 }}>显示列（{activeDetail.display_columns?.length || 0}）</div>
              {activeDetail.display_columns && activeDetail.display_columns.length > 0 ? (
                <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
                  <thead><tr style={{ borderBottom: '1px solid #e5e7eb' }}><th style={{ padding: '4px 6px', textAlign: 'left' }}>键</th><th style={{ padding: '4px 6px', textAlign: 'left' }}>标签</th><th style={{ padding: '4px 6px', textAlign: 'left' }}>类型</th></tr></thead>
                  <tbody>{activeDetail.display_columns.map(col => (
                    <tr key={col.key} style={{ borderBottom: '1px solid #f3f4f6' }}>
                      <td style={{ padding: '4px 6px' }}><code>{col.key}</code></td>
                      <td style={{ padding: '4px 6px' }}>{col.label}</td>
                      <td style={{ padding: '4px 6px' }}><span style={{ background: '#eff6ff', color: '#0369a1', borderRadius: 4, padding: '1px 6px', fontSize: 11 }}>{col.type}</span></td>
                    </tr>
                  ))}</tbody>
                </table>
              ) : <span style={{ color: '#9ca3af', fontSize: 12 }}>暂无列定义</span>}
            </div>
            <div>
              <div style={{ fontSize: 12, fontWeight: 600, color: '#6b7280', marginBottom: 8 }}>筛选器（{activeDetail.filter_fields?.length || 0}）</div>
              {activeDetail.filter_fields && activeDetail.filter_fields.length > 0 ? (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {activeDetail.filter_fields.map(f => (
                    <span key={f.key} style={{ background: '#f3f4f6', borderRadius: 6, padding: '3px 10px', fontSize: 11.5, color: '#374151' }}>
                      {f.label} <span style={{ color: '#9ca3af' }}>({f.type})</span>
                    </span>
                  ))}
                </div>
              ) : <span style={{ color: '#9ca3af', fontSize: 12 }}>暂无筛选器</span>}
              <div style={{ marginTop: 12 }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: '#6b7280', marginBottom: 8 }}>Spec Schema（{Object.keys(activeDetail.spec_schema || {}).length} 字段）</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {Object.entries(activeDetail.spec_schema || {}).map(([k, v]: [string, any]) => (
                    <code key={k} style={{ background: '#fdf2f8', borderRadius: 4, padding: '2px 8px', fontSize: 11, color: '#be185d' }}>
                      {k}: {v.type}{v.unit ? `(${v.unit})` : ''}
                    </code>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 从站点推断区域 */}
      <div style={{ border: '1px solid #e5e7eb', borderRadius: 10, padding: 20, background: '#fff' }}>
        <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 4 }}>从站点推断新行业字段</div>
        <div style={{ fontSize: 12.5, color: '#6b7280', marginBottom: 16 }}>选择一个已爬取的站点，系统将自动检测产品参数并匹配到已有行业（或提示新建）。</div>

        <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
          <select value={siteId} onChange={(e) => { setSiteId(e.target.value === '' ? '' : Number(e.target.value)); setPreview(null); }}
                  onClick={loadSites}
                  style={{ flex: 1, padding: '8px 10px', border: '1px solid #d1d5db', borderRadius: 6, fontSize: 13, maxWidth: 480 }}>
            <option value="">选择站点（点击展开）…</option>
            {sites.map(s => (
              <option key={s.id} value={s.id}>{s.brand_name || '品牌'} · {s.region || '—'} · {(s.site_url || '').replace(/^https?:\/\//, '')}</option>
            ))}
          </select>
          <button onClick={doInfer} disabled={inferring}
                  style={{ padding: '8px 18px', borderRadius: 6, border: '1px solid #00A0E9', background: '#fff', color: '#00A0E9', cursor: inferring ? 'not-allowed' : 'pointer', fontSize: 13, fontWeight: 500 }}>
            {inferring ? '推断中…' : '推断字段'}
          </button>
        </div>

        {preview && (
          <div style={{ background: '#f8fafc', border: '1px solid #e5e7eb', borderRadius: 8, padding: 16 }}>
            {matchedExistingKey ? (
              <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 6, padding: '8px 12px', marginBottom: 12, fontSize: 12.5, color: '#0369a1', display: 'flex', alignItems: 'center', gap: 6 }}>
                <span>✅</span>
                <span>字段集与已有行业 <strong>{configs.find(c => c.industry_key === matchedExistingKey)?.display_name || matchedExistingKey}</strong> 匹配，将<strong>合并</strong>到该行业。</span>
              </div>
            ) : preview.industryKey && !configs.some(c => c.industry_key === preview.industryKey) && (
              <div style={{ background: '#fefce8', border: '1px solid #fde68a', borderRadius: 6, padding: '8px 12px', marginBottom: 12, fontSize: 12.5, color: '#b45309', display: 'flex', alignItems: 'center', gap: 6 }}>
                <span>🆕</span>
                <span>将创建 <strong>新行业</strong>配置（与现有行业差异较大）。</span>
              </div>
            )}

            <div style={{ fontSize: 12, color: '#64748b', marginBottom: 10 }}>
              样本 {preview.sampleSize} 个 · 检测到 {preview.fields.length} 个参数候选
            </div>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead><tr style={{ textAlign: 'left', color: '#6b7280' }}>
                <th style={{ padding: '4px 6px', width: 28 }}></th>
                <th style={{ padding: '4px 6px' }}>字段名</th>
                <th style={{ padding: '4px 6px' }}>类型</th>
                <th style={{ padding: '4px 6px' }}>单位</th>
                <th style={{ padding: '4px 6px', width: 90 }}>置信度</th>
              </tr></thead>
              <tbody>{preview.fields.map(f => (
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
              ))}</tbody>
            </table>

            <div style={{ display: 'flex', gap: 12, marginTop: 12 }}>
              <div style={{ flex: 1 }}>
                <label style={{ fontSize: 11, color: '#6b7280', display: 'block', marginBottom: 3 }}>行业展示名</label>
                <input value={displayName} onChange={(e) => setDisplayName(e.target.value)}
                       style={{ width: '100%', padding: '6px 8px', border: '1px solid #d1d5db', borderRadius: 6, fontSize: 13 }} />
              </div>
              <div style={{ flex: 1 }}>
                <label style={{ fontSize: 11, color: '#6b7280', display: 'block', marginBottom: 3 }}>行业 key</label>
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
      </div>
      {dialog}
    </div>
  );
}
