/**
 * SidebarProjectSelector · 侧边栏第一级项目选择器（P3 产品级重写）
 *
 * 放在 sidebar-header 下方，是整个侧边栏最显眼的交互元素。
 * 切换项目时，下方 6 个 tab 都属于当前项目——用户心理模型自然成立。
 *
 * 产品级 CRUD 覆盖：列表/切换/新建/编辑/删除/取消。
 * 交互覆盖：点外部关/ Escape 取消/ Enter 提交/ 键盘可达/ loading/error/empty。
 */
import { useState, useCallback, useRef, useEffect } from 'react';
import { useProject, type ProjectInfo } from '../context/ProjectContext';
import { useI18n } from '../config/i18n';
import { toast } from './toastStore';
import './SidebarProjectSelector.css';

interface NewProjectForm {
  name: string;
  slug: string;
  description: string;
  industry_key: string;
}

/** 行业配置摘要（用于下拉选择器） */
interface IndustryOption {
  industry_key: string;
  display_name: string;
}

export function SidebarProjectSelector({ compact = false }: { compact?: boolean }) {
  const {
    project, projects, switchProject, refresh, loading,
    scopeActive, scopeError, exitScope, resumeStoredProject, lastProjectId,
  } = useProject();
  const { t } = useI18n();

  // ── 状态 ──
  const [expanded, setExpanded] = useState(false);
  const [showNewForm, setShowNewForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [form, setForm] = useState<NewProjectForm>({ name: '', slug: '', description: '', industry_key: '' });
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [industries, setIndustries] = useState<IndustryOption[]>([]);
  const rootRef = useRef<HTMLDivElement>(null);

  // ── 加载行业列表（用于新建表单下拉） ──
  useEffect(() => {
    fetch('/api/industry-configs')
      .then(r => r.json())
      .then(res => {
        const list = (res?.data || []) as IndustryOption[];
        setIndustries(list);
        if (list.length > 0 && !form.industry_key) {
          setForm(f => ({ ...f, industry_key: list[0].industry_key }));
        }
      })
      .catch(() => { /* 行业列表失败不影响项目功能 */ });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ── 点外部关闭下拉 ──
  useEffect(() => {
    if (!expanded && !showNewForm) return;
    const handler = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setExpanded(false);
        cancelForms();
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [expanded, showNewForm]);

  // ── Escape 关闭 / 取消 ──
  useEffect(() => {
    if (!expanded && !showNewForm && editingId === null) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setExpanded(false);
        cancelForms();
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [expanded, showNewForm, editingId]);

  // ── 动作 ──

  const cancelForms = useCallback(() => {
    setShowNewForm(false);
    setEditingId(null);
    setDeletingId(null);
    setFormError(null);
  }, []);

  /** 始终允许展开——即使单项目，用户也需要「新建项目」入口 */
  const toggleDropdown = useCallback(() => {
    if (loading) return;
    setExpanded(!expanded);
    if (showNewForm) cancelForms();
  }, [loading, expanded, showNewForm, cancelForms]);

  const selectProject = useCallback((p: ProjectInfo) => {
    setExpanded(false);
    cancelForms();
    if (p.id !== project?.id) switchProject(p.id);
  }, [project?.id, switchProject, cancelForms]);

  const startNewProject = useCallback(() => {
    setExpanded(false);
    cancelForms();
    setShowNewForm(true);
    const defaultIk = industries.length > 0 ? industries[0].industry_key : '';
    setForm({ name: '', slug: '', description: '', industry_key: defaultIk });
  }, [industries, cancelForms]);

  const startEditProject = useCallback((p: ProjectInfo, e: React.MouseEvent) => {
    e.stopPropagation();
    setExpanded(false);
    cancelForms();
    setEditingId(p.id);
    setForm({ name: p.name, slug: '', description: p.description || '', industry_key: p.industry_key });
  }, [cancelForms]);

  const startDeleteProject = useCallback((p: ProjectInfo, e: React.MouseEvent) => {
    e.stopPropagation();
    setExpanded(false);
    cancelForms();
    setDeletingId(p.id);
  }, [cancelForms]);

  /** 提交新建 */
  const createProject = useCallback(async () => {
    const name = form.name.trim();
    if (!name) { setFormError('请输入项目名称'); return; }
    setFormError(null);
    setSubmitting(true);
    try {
      const body: any = { name };
      if (form.slug.trim()) body.slug = form.slug.trim();
      if (form.description.trim()) body.description = form.description.trim();
      if (form.industry_key) body.industry_key = form.industry_key;
      const r = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const res = await r.json();
      if (!r.ok) {
        setFormError(res.message || res.error || '创建失败');
        return;
      }
      const newId = res?.project?.id;
      toast.success(`项目「${name}」已创建`);
      setShowNewForm(false);
      await refresh();
      if (newId) switchProject(newId);
    } catch {
      setFormError('网络错误，请重试');
    } finally {
      setSubmitting(false);
    }
  }, [form, refresh, switchProject]);

  /** 提交编辑 */
  const saveEdit = useCallback(async () => {
    if (editingId === null) return;
    const name = form.name.trim();
    if (!name) { setFormError('请输入项目名称'); return; }
    setFormError(null);
    setSubmitting(true);
    try {
      const body: any = { name };
      if (form.description.trim()) body.description = form.description.trim();
      if (form.industry_key) body.industry_key = form.industry_key;
      const r = await fetch('/api/projects/' + editingId, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!r.ok) {
        const res = await r.json().catch(() => ({ message: '保存失败' }));
        setFormError(res.message || res.error || '保存失败');
        return;
      }
      toast.success('项目已更新');
      setEditingId(null);
      refresh();
    } catch {
      setFormError('网络错误，请重试');
    } finally {
      setSubmitting(false);
    }
  }, [editingId, form, refresh]);

  /** 执行删除 */
  const confirmDelete = useCallback(async () => {
    if (deletingId === null) return;
    setSubmitting(true);
    try {
      const r = await fetch('/api/projects/' + deletingId, { method: 'DELETE' });
      const res = await r.json();
      if (!r.ok) {
        toast.error(res.error || '删除失败');
        return;
      }
      toast.success('项目已删除');
      setDeletingId(null);
      refresh();
    } catch {
      toast.error('网络错误，请重试');
    } finally {
      setSubmitting(false);
    }
  }, [deletingId, refresh]);

  const handleFormKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (showNewForm) createProject();
      else if (editingId !== null) saveEdit();
    }
  }, [showNewForm, editingId, createProject, saveEdit]);

  /** 容器 eyebrow：明确「下方切换的是一级业务容器，不是普通下拉」（Linear workspace 标签模式） */
  const eyebrow = <div className="sps-eyebrow">{t('nav.currentProject')}</div>;

  // ── 加载态 ──
  if (loading && !project) {
    return (
      <div className="sps-root">
        {eyebrow}
        <div className="sps-toggle sps-placeholder">
          <svg className="sps-spin" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="12" cy="12" r="10" strokeDasharray="31.4 31.4" strokeLinecap="round"/>
          </svg>
          <span>加载项目…</span>
        </div>
      </div>
    );
  }

  // ── 空态 ──
  if (!loading && projects.length === 0) {
    return (
      <div className="sps-root">
        {eyebrow}
        <div className="sps-toggle sps-placeholder">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/>
          </svg>
          <span>暂无项目</span>
        </div>
        <button className="sps-empty-create" onClick={startNewProject}>
          + 创建第一个项目
        </button>
      </div>
    );
  }

  // ── 正常态（L6 自适应） ──
  // 多项目：完整切换器（chevron + 列表）
  // 单项目：静态项目标签，只保留「新建 / 管理」微按钮（渐进隐藏，不丢 CRUD）
  // 无 ?p：诚实显示「全库视图」，只在用户主动点击时恢复上次项目
  // 非法 ?p：显式错误态，绝不伪装成某个项目
  const singleMode = compact || projects.length <= 1;
  const isLegacy = !scopeActive && !scopeError;
  const isStatic = singleMode || isLegacy || !!scopeError;
  const displayName = scopeError ? '作用域错误' : isLegacy ? '全库视图' : (project?.name || '选择项目');
  const displayTitle = scopeError
    || (isLegacy ? '当前为全库视图（含未归属品牌）' : (project?.description || displayName));

  const folderIcon = (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/>
    </svg>
  );

  return (
    <div className={`sps-root ${isStatic ? 'sps-root--static' : ''}`} ref={rootRef}>
      {eyebrow}
      <div className="sps-scope-row">
        {isStatic ? (
          <div
            className={`sps-toggle sps-toggle--static ${scopeError ? 'sps-toggle--error' : ''}`}
            title={displayTitle}
            data-testid="sps-scope-label"
          >
            {folderIcon}
            <span className="sps-name">{displayName}</span>
          </div>
        ) : (
          <button
            className={`sps-toggle ${expanded ? 'sps-toggle--open' : ''}`}
            onClick={toggleDropdown}
            title={displayTitle}
            aria-expanded={expanded}
            aria-haspopup="listbox"
          >
            {folderIcon}
            <span className="sps-name">{displayName}</span>
            <svg className={`sps-chevron ${expanded ? 'sps-chevron--up' : ''}`} width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
              <path d="M3 4l3 3 3-3" />
            </svg>
          </button>
        )}

        {/* 静态态的轻量动作：不暗示可切换，但保留新建/管理/恢复入口 */}
        {isStatic && (
          <div className="sps-static-actions">
            {isLegacy && lastProjectId !== null && (
              <button className="sps-mini-btn" onClick={resumeStoredProject} title="返回上次项目" aria-label="返回上次项目">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 12a9 9 0 109-9 9 9 0 00-6.4 2.7L3 8"/><path d="M3 3v5h5"/>
                </svg>
              </button>
            )}
            {scopeError && (
              <button className="sps-mini-btn" onClick={exitScope} title="返回全库视图" aria-label="返回全库视图">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
                  <path d="M18 6L6 18M6 6l12 12"/>
                </svg>
              </button>
            )}
            <button className="sps-mini-btn" onClick={startNewProject} title="新建项目" aria-label="新建项目">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
              </svg>
            </button>
            <button
              className={`sps-mini-btn ${expanded ? 'sps-mini-btn--on' : ''}`}
              onClick={toggleDropdown}
              title="项目管理"
              aria-label="项目管理"
              aria-expanded={expanded}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                <circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/>
              </svg>
            </button>
          </div>
        )}
      </div>

      {/* 下拉列表 */}
      {expanded && (
        <div className="sps-dropdown" role="listbox">
          {projects.map(p => (
            <div key={p.id} className="sps-option-row">
              <button
                className={`sps-option ${p.id === project?.id ? 'sps-option--active' : ''}`}
                onClick={() => selectProject(p)}
                role="option"
                aria-selected={p.id === project?.id}
              >
                <span className="sps-option-name">{p.name}</span>
                {p.description && <span className="sps-option-desc">{p.description}</span>}
              </button>
              <div className="sps-option-actions">
                <button
                  className="sps-act-icon"
                  title="编辑项目"
                  onClick={e => startEditProject(p, e)}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/>
                    <path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/>
                  </svg>
                </button>
                <button
                  className="sps-act-icon sps-act-icon--danger"
                  title="删除项目"
                  onClick={e => startDeleteProject(p, e)}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="3 6 5 6 21 6"/>
                    <path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/>
                  </svg>
                </button>
              </div>
            </div>
          ))}
          <button className="sps-option sps-option--new" onClick={startNewProject}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
            </svg>
            <span>{t('nav.newProject')}</span>
          </button>
        </div>
      )}

      {/* 新建/编辑表单 */}
      {(showNewForm || editingId !== null) && (
        <div className="sps-new-form" onKeyDown={handleFormKeyDown}>
          <div className="sps-new-form-title">
            {showNewForm ? t('nav.newProject') : '编辑项目'}
          </div>

          {formError && (
            <div className="sps-form-error">{formError}</div>
          )}

          <label className="sps-field-label">项目名称 <span className="sps-required">*</span></label>
          <input
            className="sps-new-input"
            value={form.name}
            onChange={e => { setForm(f => ({ ...f, name: e.target.value })); setFormError(null); }}
            placeholder={showNewForm ? '例如：键盘对标' : '项目名称'}
            autoFocus
            maxLength={100}
          />

          {showNewForm && (
            <>
              <label className="sps-field-label">英文标识（可选）</label>
              <input
                className="sps-new-input"
                value={form.slug}
                onChange={e => setForm(f => ({ ...f, slug: e.target.value.replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '') }))}
                placeholder="例如：keyboard-benchmark"
                maxLength={60}
              />
            </>
          )}

          <label className="sps-field-label">行业模板</label>
          <select
            className="sps-new-input sps-new-select"
            value={form.industry_key}
            onChange={e => setForm(f => ({ ...f, industry_key: e.target.value }))}
          >
            {industries.length === 0 ? (
              <option value="">加载中…</option>
            ) : (
              industries.map(ind => (
                <option key={ind.industry_key} value={ind.industry_key}>{ind.display_name}</option>
              ))
            )}
          </select>

          <label className="sps-field-label">简述（可选）</label>
          <input
            className="sps-new-input"
            value={form.description}
            onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
            placeholder="一句话描述项目目的"
            maxLength={200}
          />

          <div className="sps-new-actions">
            <button
              className="sps-new-btn sps-new-btn--primary"
              onClick={showNewForm ? createProject : saveEdit}
              disabled={submitting}
            >
              {submitting ? '提交中…' : showNewForm ? '创建项目' : '保存'}
            </button>
            <button
              className="sps-new-btn"
              onClick={() => { setShowNewForm(false); setEditingId(null); setFormError(null); }}
              disabled={submitting}
            >
              取消
            </button>
          </div>
        </div>
      )}

      {/* 删除确认 */}
      {deletingId !== null && (
        <div className="sps-new-form sps-delete-confirm">
          <div className="sps-delete-title">确认删除</div>
          <p className="sps-delete-body">
            删除项目「{projects.find(p => p.id === deletingId)?.name || ''}」后，其关联的采集任务、分析结果和报告将被保留但不再归属任何项目。品牌绑定将被移除。此操作<b>不可撤销</b>。
          </p>
          <div className="sps-new-actions">
            <button
              className="sps-new-btn sps-new-btn--danger"
              onClick={confirmDelete}
              disabled={submitting}
            >
              {submitting ? '删除中…' : '确认删除'}
            </button>
            <button
              className="sps-new-btn"
              onClick={() => { setDeletingId(null); setFormError(null); }}
              disabled={submitting}
            >
              取消
            </button>
          </div>
        </div>
      )}
    </div>
  );
}