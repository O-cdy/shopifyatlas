/**
 * ProjectContextHeader · 项目上下文头（Linear 上下文头 + GitHub 面包屑模式）
 *
 * S3 自适应：
 * - 多项目：项目名可点，下拉切换；显示当前页面（面包屑末级不可点）
 * - 单项目：项目名退化为静态标签，首屏只保留一处项目标识（侧栏切换器隐藏）
 * - 无 ?p：诚实显示「全库视图」，只在用户主动点击时恢复上次项目
 * - 非法 ?p：显式错误 + 一键回到全库视图，绝不静默伪装成某个项目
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
  const {
    project, brands, brandsLoading, switchProject, projects, loading,
    scopeError, exitScope, resumeStoredProject, lastProjectId,
  } = useProject();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);

  if (loading) return null;

  // 非法 p：不猜项目，显式错误 + 逃生口
  if (scopeError) {
    return (
      <div className="pctx-header pctx-header--error" role="alert">
        <div className="pctx-left">
          <span className="pctx-scope-label">作用域错误</span>
          <span className="pctx-error-text">{scopeError}</span>
        </div>
        <button className="pctx-setup" onClick={exitScope}>返回全库视图</button>
      </div>
    );
  }

  // 无 p：legacy 全库视图（S1 实证约束：未归属品牌仍可见）
  if (!project) {
    return (
      <div className="pctx-header pctx-header--legacy">
        <div className="pctx-left">
          <span className="pctx-scope-label">全库视图</span>
          <span className="pctx-sep">/</span>
          <span className="pctx-page">{t(currentPage)}</span>
        </div>
        {lastProjectId !== null && (
          <button className="pctx-setup" onClick={resumeStoredProject}>返回上次项目</button>
        )}
      </div>
    );
  }

  const needsSetup = isProjectEmpty(brands) || isProjectMissingPrimary(brands);
  const isMulti = projects.length > 1;

  return (
    <div className="pctx-header">
      <div className="pctx-left">
        <div className="pctx-project-wrap">
          {isMulti ? (
            <button
              className="pctx-project"
              onClick={() => setOpen(!open)}
              aria-expanded={open}
              title="切换项目（保留当前页面）"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/>
              </svg>
              <span>{project.name}</span>
              <svg className={`pctx-chevron ${open ? 'pctx-chevron--up' : ''}`} width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 4l3 3 3-3" />
              </svg>
            </button>
          ) : (
            <span className="pctx-project pctx-project--static" title="当前项目（单项目模式）">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/>
              </svg>
              <span>{project.name}</span>
            </span>
          )}
          {isMulti && open && (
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
              <button className="pctx-option pctx-option--exit" onClick={() => { setOpen(false); exitScope(); }}>
                <span>全库视图（未归属品牌）</span>
              </button>
            </div>
          )}
        </div>
        <span className="pctx-sep">/</span>
        <span className="pctx-page">{t(currentPage)}</span>
      </div>

      {needsSetup && !brandsLoading && (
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
