/**
 * ProjectContextHeader · 项目上下文头（Linear 上下文头 + GitHub 面包屑模式）
 *
 * 放在内容区顶部，让用户在任意页面都看得到「我正处在哪个项目的哪个模块」。
 * 解决上一版「假层级」问题：项目选择器只在侧栏，内容区完全无项目感知。
 *
 * - 项目名可点击 → 打开项目切换下拉（与侧栏选择器共享同一 Context）
 * - 显示当前页面名（面包屑末级不可点，符合 NN/g 准则）
 * - 项目未配置品牌时显示「待配置」提示，点击直达品牌绑定
 */
import { useState } from 'react';
import { useProject } from '../context/ProjectContext';
import { isProjectEmpty, isProjectMissingPrimary } from '../context/projectScope';
import { useI18n } from '../config/i18n';
import type { I18nKey } from '../config/presets';
import './ProjectContextHeader.css';

interface Props {
  currentPage: I18nKey;
  onNavigate: (page: 'brands') => void;
}

export function ProjectContextHeader({ currentPage, onNavigate }: Props) {
  const { project, brands, switchProject, projects, loading } = useProject();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);

  if (loading || !project) return null;

  const needsSetup = isProjectEmpty(brands) || isProjectMissingPrimary(brands);

  return (
    <div className="pctx-header">
      <div className="pctx-left">
        <div className="pctx-project-wrap">
          <button
            className="pctx-project"
            onClick={() => setOpen(!open)}
            aria-expanded={open}
            title="切换项目（不影响当前页面）"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/>
            </svg>
            <span>{project.name}</span>
            <svg className={`pctx-chevron ${open ? 'pctx-chevron--up' : ''}`} width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
              <path d="M3 4l3 3 3-3" />
            </svg>
          </button>
          {open && (
            <div className="pctx-dropdown">
              {projects.map(p => (
                <button
                  key={p.id}
                  className={`pctx-option ${p.id === project.id ? 'pctx-option--active' : ''}`}
                  onClick={() => { setOpen(false); if (p.id !== project.id) switchProject(p.id); }}
                >
                  <span>{p.name}</span>
                  <span className="pctx-option-industry">{p.industry_key}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <span className="pctx-sep">/</span>
        <span className="pctx-page">{t(currentPage)}</span>
      </div>

      {needsSetup && (
        <button className="pctx-setup" onClick={() => onNavigate('brands')} title="当前项目尚未完成品牌配置">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>
          </svg>
          待配置 · 去绑定品牌
        </button>
      )}
    </div>
  );
}
