/**
 * SidebarProjectSelector · 侧边栏第一级项目选择器
 *
 * 放在 sidebar-header 下方，是整个侧边栏最显眼的交互元素。
 * 切换项目时，下方 6 个 tab 都属于当前项目——用户心理模型自然成立。
 * 系统设置（与项目无关）用分割线隔开。
 */
import { useState, useCallback } from 'react';
import { useProject, type ProjectInfo } from '../context/ProjectContext';
import { useI18n } from '../config/i18n';
import { toast } from './toastStore';
import './SidebarProjectSelector.css';

interface NewProjectForm {
  name: string;
  slug: string;
  description: string;
}

export function SidebarProjectSelector() {
  const { project, projects, switchProject, refresh, loading } = useProject();
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [showNewForm, setShowNewForm] = useState(false);
  const [form, setForm] = useState<NewProjectForm>({ name: '', slug: '', description: '' });
  const [creating, setCreating] = useState(false);

  const toggleDropdown = useCallback(() => {
    if (projects.length > 1) setExpanded(!expanded);
  }, [expanded, projects.length]);

  const selectProject = useCallback((p: ProjectInfo) => {
    setExpanded(false);
    if (p.id !== project?.id) switchProject(p.id);
  }, [project?.id, switchProject]);

  const startNewProject = useCallback(() => {
    setExpanded(false);
    setShowNewForm(true);
    setForm({ name: '', slug: '', description: '' });
  }, []);

  const createProject = useCallback(async () => {
    const name = form.name.trim();
    if (!name) { toast.error('请输入项目名称'); return; }
    setCreating(true);
    try {
      const body: any = { name };
      if (form.slug.trim()) body.slug = form.slug.trim();
      if (form.description.trim()) body.description = form.description.trim();
      const r = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!r.ok) {
        const e = await r.json().catch(() => ({ message: '创建失败' }));
        toast.error(e.message || '创建失败');
        return;
      }
      const res = await r.json();
      const newId = res?.data?.id;
      toast.success(`项目「${name}」已创建`);
      setShowNewForm(false);
      await refresh();
      if (newId) switchProject(newId);
    } catch {
      toast.error('网络错误，请重试');
    } finally {
      setCreating(false);
    }
  }, [form, refresh, switchProject]);

  const cancelNew = () => { setShowNewForm(false); };

  // 加载中只显示占位
  if (loading && !project) {
    return (
      <div className="sps-root">
        <div className="sps-toggle sps-placeholder">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/>
          </svg>
          <span>加载中…</span>
        </div>
      </div>
    );
  }

  return (
    <div className="sps-root">
      <button
        className={`sps-toggle ${expanded ? 'sps-toggle--open' : ''}`}
        onClick={toggleDropdown}
        title={project?.description || ''}
        disabled={projects.length <= 1 && !showNewForm}
      >
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/>
        </svg>
        <span className="sps-name">{project?.name || '选择项目'}</span>
        {projects.length > 1 && (
          <svg className="sps-chevron" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
            <path d={expanded ? 'M3 8l3-3 3 3' : 'M3 4l3 3 3-3'} />
          </svg>
        )}
      </button>

      {expanded && (
        <div className="sps-dropdown">
          {projects.map(p => (
            <button
              key={p.id}
              className={`sps-option ${p.id === project?.id ? 'sps-option--active' : ''}`}
              onClick={() => selectProject(p)}
            >
              <span className="sps-option-name">{p.name}</span>
              {p.description && <span className="sps-option-desc">{p.description}</span>}
            </button>
          ))}
          <button className="sps-option sps-option--new" onClick={startNewProject}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
            </svg>
            <span>{t('nav.newProject')}</span>
          </button>
        </div>
      )}

      {showNewForm && (
        <div className="sps-new-form">
          <div className="sps-new-form-title">{t('nav.newProject')}</div>
          <input
            className="sps-new-input"
            value={form.name}
            onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
            placeholder="项目名称（必填）"
            autoFocus
          />
          <input
            className="sps-new-input"
            value={form.slug}
            onChange={e => setForm(f => ({ ...f, slug: e.target.value }))}
            placeholder="英文标识（可选，如 keyboard-benchmark）"
          />
          <input
            className="sps-new-input"
            value={form.description}
            onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
            placeholder="简述（可选）"
          />
          <div className="sps-new-actions">
            <button className="sps-new-btn sps-new-btn--primary" onClick={createProject} disabled={creating}>
              {creating ? '创建中…' : '创建'}
            </button>
            <button className="sps-new-btn" onClick={cancelNew}>取消</button>
          </div>
        </div>
      )}
    </div>
  );
}
