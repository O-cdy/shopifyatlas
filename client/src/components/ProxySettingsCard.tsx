/**
 * ProxySettingsCard — 出口代理「多配置」管理卡片（方案 B）。
 *
 * 解决用户反馈：已配却看不到状态、无法感知已有配置、无法增删（CRUD）、
 * 无法启用/关闭、无法选择「哪一条」作为生效配置。
 *
 * 能力：
 *  - 醒目状态条：当前生效配置（名称 + 服务商 + 末位 ****），或无配置直连。
 *  - 配置列表：名称 / 服务商 / 脱敏末位 / 启用开关 / 生效徽标 / 设为生效 / 编辑 / 删除。
 *  - 新增 / 编辑表单：名称 + 服务商(选) + 密钥 或 自定义 URL。
 *  - 删除确认：删除生效配置时须指定承接者（或确认清空代理）。
 *  - 安全范式保持：只粘 Key 即开、密钥 .env/JSON 权限隔离、*** 脱敏、前端密码框防缓存。
 */
import { useCallback, useEffect, useState } from 'react';
import { LoadingSpinner } from '../components/LoadingSpinner';
import { toast } from '../components/toastStore';
import {
  getProxySettings,
  getProxyRuntime,
  type ProxyRuntimeView,
  createProxyProfile,
  updateProxyProfile,
  deleteProxyProfile,
  activateProxyProfile,
  type ProxySettingsView,
} from '../services/api';
import { listProxyProviders } from '@cia/shared';
import type { ProxyProfileView } from '@cia/shared';

export function ProxySettingsCard() {
  const PROVIDERS = listProxyProviders();
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<ProxySettingsView | null>(null);
  const [runtime, setRuntime] = useState<ProxyRuntimeView | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [settingsRes, runtimeRes] = await Promise.all([
        getProxySettings(),
        getProxyRuntime(),
      ]);
      setSettings(settingsRes?.data ?? { profiles: [], activeId: null, active: false });
      setRuntime(runtimeRes?.data ?? null);
    } catch (e) {
      console.error('加载代理配置失败:', e);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  // ── 表单状态（新增 / 编辑共用） ──
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formName, setFormName] = useState('');
  const [formMode, setFormMode] = useState<'provider' | 'custom'>('provider');
  const [formProvider, setFormProvider] = useState<string>(PROVIDERS[0]?.id || 'scraperapi');
  const [formKey, setFormKey] = useState('');
  const [formCustomUrl, setFormCustomUrl] = useState('');
  const [saving, setSaving] = useState(false);

  // ── 删除确认状态 ──
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [deleteSuccessor, setDeleteSuccessor] = useState<string>('');

  const activeProfile = settings?.profiles.find((p) => p.isActive) || null;

  // P2：运行时出口与「配置生效」是两件事——降级 / bypass 时配置生效但并未走代理。
  const runtimeLabel: Record<ProxyRuntimeView['mode'], string> = {
    none: '直连（未配置代理）',
    proxy: '出口代理',
    bypass: '直连白名单',
    'degraded-direct': '降级直连',
  };
  const runtimeColor: Record<ProxyRuntimeView['mode'], string> = {
    none: '#64748b', proxy: '#15803d', bypass: '#64748b', 'degraded-direct': '#b45309',
  };

  function openCreate() {
    setEditingId(null);
    setFormName('');
    setFormMode('provider');
    setFormProvider(PROVIDERS[0]?.id || 'scraperapi');
    setFormKey('');
    setFormCustomUrl('');
    setPendingDelete(null);
    setShowForm(true);
  }

  function openEdit(p: ProxyProfileView) {
    setEditingId(p.id);
    setFormName(p.name);
    setFormMode(p.mode);
    setFormProvider(p.provider || PROVIDERS[0]?.id || 'scraperapi');
    setFormKey(''); // 留空 = 保留原密钥
    setFormCustomUrl(''); // 留空 = 保留原 URL
    setPendingDelete(null);
    setShowForm(true);
  }

  function cancelForm() {
    setShowForm(false);
    setEditingId(null);
  }

  async function submitForm() {
    setSaving(true);
    try {
      const name = formName.trim();
      if (!name) {
        toast.error('请填写配置名称');
        setSaving(false);
        return;
      }
      // 新增时必填；编辑时留空 = 保留原值
      if (formMode === 'provider' && !formKey.trim() && !editingId) {
        toast.error('请粘贴代理密钥');
        setSaving(false);
        return;
      }
      if (formMode === 'custom' && !formCustomUrl.trim() && !editingId) {
        toast.error('请粘贴自定义代理 URL');
        setSaving(false);
        return;
      }
      const body = {
        name,
        mode: formMode,
        provider: formMode === 'provider' ? formProvider : null,
        key: formMode === 'provider' ? (formKey.trim() || null) : null,
        customUrl: formMode === 'custom' ? (formCustomUrl.trim() || null) : null,
      };
      if (editingId) {
        await updateProxyProfile(editingId, body);
        toast.success('已更新代理配置');
      } else {
        await createProxyProfile(body);
        toast.success('已新增代理配置');
      }
      setShowForm(false);
      setEditingId(null);
      await refresh();
    } catch {
      /* 错误已由全局拦截弹 toast */
    } finally {
      setSaving(false);
    }
  }

  async function handleActivate(id: string) {
    try {
      await activateProxyProfile(id);
      toast.success('已切换生效配置');
      await refresh();
    } catch {
      /* toast 已弹 */
    }
  }

  async function handleToggleEnabled(p: ProxyProfileView) {
    try {
      await updateProxyProfile(p.id, { enabled: !p.enabled });
      toast.success(p.enabled ? '已停用该配置' : '已启用该配置');
      await refresh();
    } catch {
      /* toast 已弹 */
    }
  }

  async function handleDelete(id: string) {
    try {
      await deleteProxyProfile(id, deleteSuccessor || null);
      toast.success('已删除代理配置');
      setPendingDelete(null);
      setDeleteSuccessor('');
      await refresh();
    } catch {
      /* toast 已弹 */
    }
  }

  const pendingProfile = settings?.profiles.find((p) => p.id === pendingDelete) || null;
  // 删除生效配置时，可承接的候选（其他已启用配置）
  const successorCandidates =
    settings?.profiles.filter((p) => p.id !== pendingDelete && p.enabled) || [];

  return (
    <div className="proxy-settings-card" style={{ border: '1px solid #e5e7eb', borderRadius: 10, padding: 16, background: '#fff', marginBottom: 24 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <span style={{ fontSize: 15, fontWeight: 600 }}>出口代理</span>
        {!showForm && (
          <button onClick={openCreate}
                  style={{ padding: '6px 12px', borderRadius: 6, border: '1px solid #00A0E9', background: '#00A0E9', color: '#fff', cursor: 'pointer', fontSize: 12.5, fontWeight: 500 }}>
            + 新增配置
          </button>
        )}
      </div>
      <div style={{ fontSize: 12.5, color: '#6b7280', marginBottom: 14, lineHeight: 1.6 }}>
        多数站点（Bluetti / EcoFlow / Jackery 等）可<strong>零配置免费直连</strong>抓取；仅被 Cloudflare 质询拦截的站点（如 Anker 产品页）才需出口代理。
        可保存多套配置，并选择其中一套「设为生效」。
      </div>

      {loading ? (
        <div style={{ padding: 16, textAlign: 'center' }}><LoadingSpinner text="加载代理配置…" /></div>
      ) : (
        <>
          {/* 醒目状态条：当前生效配置 */}
          <div style={{
            display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px',
            borderRadius: 8, marginBottom: 14,
            background: activeProfile ? '#ecfdf5' : '#f8fafc',
            border: `1px solid ${activeProfile ? '#a7f3d0' : '#e5e7eb'}`,
          }}>
            <span style={{ fontSize: 13, fontWeight: 600, color: activeProfile ? '#047857' : '#64748b' }}>
              {activeProfile ? '● 当前生效' : '○ 未启用（零配置直连）'}
            </span>
            {activeProfile && (
              <span style={{ fontSize: 12.5, color: '#065f46' }}>
                {activeProfile.name}
                {activeProfile.providerLabel ? ` · ${activeProfile.providerLabel}` : ''}
                {activeProfile.keyMasked ? ` · ${activeProfile.keyMasked}` : ''}
                {activeProfile.customUrlMasked ? ` · ${activeProfile.customUrlMasked}` : ''}
              </span>
            )}
          </div>

          {/* P2：运行时实际出口——配置生效不等于此刻真走代理 */}
          {runtime && (
            <div style={{
              display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
              fontSize: 12, color: runtimeColor[runtime.mode],
              background: '#f8fafc', border: '1px solid #eef2f7',
              borderRadius: 8, padding: '8px 12px', marginBottom: 14,
            }}>
              <span style={{ fontWeight: 600 }}>实际出口：</span>
              <strong>{runtimeLabel[runtime.mode]}</strong>
              <span style={{ color: '#64748b' }}>{runtime.reason}</span>
              {runtime.safeLabel && <span style={{ color: '#94a3b8' }}>· {runtime.safeLabel}</span>}
              {runtime.directRemainingMs !== null && (
                <span>· 降级剩余约 {Math.max(1, Math.ceil(runtime.directRemainingMs / 1000))}s（到期自动复探）</span>
              )}
            </div>
          )}

          {/* 配置列表 */}
          {settings && settings.profiles.length > 0 ? (
            <div style={{ border: '1px solid #eef2f7', borderRadius: 8, overflow: 'hidden', marginBottom: 14 }}>
              {settings.profiles.map((p) => (
                <div key={p.id} className="proxy-profile-row" style={{
                  display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px',
                  borderBottom: '1px solid #f1f5f9',
                  background: p.isActive ? '#f0fdf4' : '#fff',
                }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontSize: 13.5, fontWeight: 600, color: '#0f172a' }}>{p.name}</span>
                      {p.isActive && (
                        <span style={{ fontSize: 10.5, padding: '1px 7px', borderRadius: 999, background: '#16a34a', color: '#fff' }}>生效中</span>
                      )}
                      {!p.enabled && (
                        <span style={{ fontSize: 10.5, padding: '1px 7px', borderRadius: 999, background: '#e2e8f0', color: '#64748b' }}>已停用</span>
                      )}
                    </div>
                    <div style={{ fontSize: 11.5, color: '#64748b', marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {p.providerLabel ? `${p.providerLabel}` : '自定义代理'}
                      {p.keyMasked ? ` · ${p.keyMasked}` : ''}
                      {p.customUrlMasked ? ` · ${p.customUrlMasked}` : ''}
                    </div>
                  </div>

                  {/* 启用开关 */}
                  <button onClick={() => handleToggleEnabled(p)}
                          title={p.enabled ? '点击停用' : '点击启用'}
                          style={{
                            padding: '4px 10px', borderRadius: 999, fontSize: 11.5, cursor: 'pointer',
                            border: '1px solid ' + (p.enabled ? '#16a34a' : '#cbd5e1'),
                            background: p.enabled ? '#dcfce7' : '#fff',
                            color: p.enabled ? '#15803d' : '#64748b', fontWeight: 500,
                          }}>
                    {p.enabled ? '已启用' : '已停用'}
                  </button>

                  {/* 设为生效 */}
                  {!p.isActive && p.enabled && (
                    <button onClick={() => handleActivate(p.id)}
                            style={{ padding: '4px 10px', borderRadius: 6, fontSize: 11.5, cursor: 'pointer', border: '1px solid #00A0E9', background: '#00A0E9', color: '#fff', fontWeight: 500 }}>
                      设为生效
                    </button>
                  )}

                  <button onClick={() => openEdit(p)}
                          style={{ padding: '4px 10px', borderRadius: 6, fontSize: 11.5, cursor: 'pointer', border: '1px solid #cbd5e1', background: '#fff', color: '#475569' }}>
                    编辑
                  </button>
                  <button onClick={() => { setPendingDelete(p.id); setDeleteSuccessor(''); }}
                          style={{ padding: '4px 10px', borderRadius: 6, fontSize: 11.5, cursor: 'pointer', border: '1px solid #fecaca', background: '#fff', color: '#dc2626' }}>
                    删除
                  </button>
                </div>
              ))}
            </div>
          ) : (
            !showForm && (
              <div style={{ fontSize: 12.5, color: '#94a3b8', padding: '12px 0', marginBottom: 8 }}>
                暂无代理配置。点击右上角「+ 新增配置」开始添加。
              </div>
            )
          )}

          {/* 删除确认 */}
          {pendingProfile && (
            <div style={{ border: '1px solid #fecaca', background: '#fef2f2', borderRadius: 8, padding: 12, marginBottom: 14 }}>
              <div style={{ fontSize: 13, color: '#b91c1c', fontWeight: 600, marginBottom: 6 }}>
                确认删除「{pendingProfile.name}」？
              </div>
              {pendingProfile.isActive && successorCandidates.length > 0 ? (
                <>
                  <div style={{ fontSize: 12, color: '#7f1d1d', marginBottom: 6 }}>
                    该配置当前生效，删除后请选择承接者继续使用该代理：
                  </div>
                  <select value={deleteSuccessor} onChange={(e) => setDeleteSuccessor(e.target.value)}
                          style={{ width: '100%', padding: '6px 8px', border: '1px solid #fca5a5', borderRadius: 6, fontSize: 13, marginBottom: 8 }}>
                    <option value="">（不选则清空代理，转为直连）</option>
                    {successorCandidates.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}{c.providerLabel ? ` · ${c.providerLabel}` : ''}</option>
                    ))}
                  </select>
                </>
              ) : pendingProfile.isActive ? (
                <div style={{ fontSize: 12, color: '#7f1d1d', marginBottom: 8 }}>
                  该配置当前生效，且无可承接的其它已启用配置；删除后将清空代理、转为直连。
                </div>
              ) : null}
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <button onClick={() => { setPendingDelete(null); setDeleteSuccessor(''); }}
                        style={{ padding: '5px 14px', borderRadius: 6, border: '1px solid #cbd5e1', background: '#fff', color: '#475569', cursor: 'pointer', fontSize: 12.5 }}>
                  取消
                </button>
                <button onClick={() => handleDelete(pendingProfile.id)}
                        style={{ padding: '5px 14px', borderRadius: 6, border: 'none', background: '#dc2626', color: '#fff', cursor: 'pointer', fontSize: 12.5, fontWeight: 500 }}>
                  确认删除
                </button>
              </div>
            </div>
          )}

          {/* 新增 / 编辑 表单 */}
          {showForm && (
            <div style={{ border: '1px solid #d1d5db', borderRadius: 8, padding: 14, background: '#fafafa', marginBottom: 12 }}>
              <div style={{ fontSize: 13.5, fontWeight: 600, marginBottom: 10 }}>
                {editingId ? '编辑代理配置' : '新增代理配置'}
              </div>

              <label style={{ fontSize: 11.5, color: '#6b7280', display: 'block', marginBottom: 3 }}>配置名称</label>
              <input value={formName} onChange={(e) => setFormName(e.target.value)}
                     placeholder="如：Anker 专用 / 美国住宅代理"
                     style={{ width: '100%', padding: '7px 9px', border: '1px solid #d1d5db', borderRadius: 6, fontSize: 13, marginBottom: 12 }} />

              {/* 模式切换 */}
              <div style={{ display: 'inline-flex', border: '1px solid #d1d5db', borderRadius: 8, overflow: 'hidden', marginBottom: 12 }}>
                <button onClick={() => setFormMode('provider')}
                        style={{ padding: '7px 14px', border: 'none', fontSize: 12.5, cursor: 'pointer',
                                 background: formMode === 'provider' ? '#00A0E9' : '#fff',
                                 color: formMode === 'provider' ? '#fff' : '#64748b', fontWeight: formMode === 'provider' ? 600 : 400 }}>
                  托管服务商
                </button>
                <button onClick={() => setFormMode('custom')}
                        style={{ padding: '7px 14px', border: 'none', borderLeft: '1px solid #d1d5db', fontSize: 12.5, cursor: 'pointer',
                                 background: formMode === 'custom' ? '#00A0E9' : '#fff',
                                 color: formMode === 'custom' ? '#fff' : '#64748b', fontWeight: formMode === 'custom' ? 600 : 400 }}>
                  自定义代理
                </button>
              </div>

              {formMode === 'provider' ? (
                <div>
                  <label style={{ fontSize: 11.5, color: '#6b7280', display: 'block', marginBottom: 3 }}>服务商</label>
                  <select value={formProvider} onChange={(e) => setFormProvider(e.target.value)}
                          style={{ width: '100%', padding: '7px 9px', border: '1px solid #d1d5db', borderRadius: 6, fontSize: 13, marginBottom: 10 }}>
                    {PROVIDERS.map((pv) => (
                      <option key={pv.id} value={pv.id}>{pv.label}</option>
                    ))}
                  </select>
                  {(() => {
                    const pv = PROVIDERS.find((x) => x.id === formProvider);
                    return pv ? (
                      <div style={{ fontSize: 12, color: '#6b7280', marginBottom: 8, lineHeight: 1.5 }}>
                        {pv.description}
                        {pv.freeTier ? <span style={{ color: '#16a34a' }}>（{pv.freeTier}）</span> : null}
                        {pv.signupUrl ? (
                          <span> · <a href={pv.signupUrl} target="_blank" rel="noreferrer" style={{ color: '#00A0E9' }}>前往注册 →</a></span>
                        ) : null}
                      </div>
                    ) : null;
                  })()}

                  <label style={{ fontSize: 11.5, color: '#6b7280', display: 'block', marginBottom: 3 }}>
                    代理密钥（API Key）
                    {editingId ? ' · 留空则保持原密钥' : ''}
                  </label>
                  <input type="password" value={formKey} onChange={(e) => setFormKey(e.target.value)}
                         placeholder="粘贴 API Key"
                         autoComplete="new-password" spellCheck={false} autoCorrect="off" autoCapitalize="off"
                         style={{ width: '100%', padding: '7px 9px', border: '1px solid #d1d5db', borderRadius: 6, fontSize: 13,
                                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', letterSpacing: 0.5 }} />
                  <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 6 }}>
                    密钥仅保存在本机（.env / 配置 JSON，已权限隔离与 <code>***</code> 脱敏展示），不会出现在日志或接口响应里。
                  </div>
                </div>
              ) : (
                <div>
                  <label style={{ fontSize: 11.5, color: '#6b7280', display: 'block', marginBottom: 3 }}>
                    自定义代理 URL
                    {editingId ? ' · 留空则保持原 URL' : ''}
                  </label>
                  <input value={formCustomUrl} onChange={(e) => setFormCustomUrl(e.target.value)}
                         placeholder="http://user:pass@host:port 或 socks5://host:port"
                         autoComplete="off" spellCheck={false}
                         style={{ width: '100%', padding: '7px 9px', border: '1px solid #d1d5db', borderRadius: 6, fontSize: 13 }} />
                  <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 6 }}>
                    直接粘贴完整代理 URL（含凭据），系统不做任何拼接；凭据同样隔离存储与脱敏展示。
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 12 }}>
                <button onClick={cancelForm}
                        style={{ padding: '7px 16px', borderRadius: 6, border: '1px solid #cbd5e1', background: '#fff', color: '#475569', cursor: 'pointer', fontSize: 13 }}>
                  取消
                </button>
                <button onClick={submitForm} disabled={saving}
                        style={{ padding: '7px 16px', borderRadius: 6, border: 'none', background: '#00A0E9', color: '#fff', cursor: saving ? 'not-allowed' : 'pointer', fontSize: 13, fontWeight: 500 }}>
                  {saving ? '保存中…' : editingId ? '保存修改' : '新增配置'}
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
