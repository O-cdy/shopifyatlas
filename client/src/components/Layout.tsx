/**
 * 布局组件
 */

import React from 'react';
import type { Page } from '../App';
import './Layout.css';
import {
  useCrawlProgressSocket,
  useWsStatus,
  useWsError,
  useWsAttempt,
} from '../store/crawlProgressStore';
import { WS_MAX_RECONNECT_ATTEMPTS, type WsStatus } from '../hooks/useWebSocket';
import { useCrawlCompletionToast } from '../hooks/useCrawlCompletionToast';
import { StatusBadge } from './StatusBadge';
import { SettingsPanel } from '../config/SettingsPanel';
import { useI18n } from '../config/i18n';
import { GITHUB_HOMEPAGE } from '../config/presets';
import { useIsMobile } from '../hooks/useMediaQuery';
import { SidebarProjectSelector } from './SidebarProjectSelector';
import { ProjectContextHeader } from './ProjectContextHeader';
import { useProject } from '../context/ProjectContext';

interface LayoutProps {
  currentPage: Page;
  onNavigate: (page: Page) => void;
  children: React.ReactNode;
}

import type { I18nKey } from '../config/presets';

const PROJECT_NAV_ITEMS: Array<{ key: Page; label: I18nKey; icon: string }> = [
  { key: 'dashboard', label: 'nav.dashboard', icon: 'dashboard' },
  { key: 'crawl', label: 'nav.crawl', icon: 'spider' },
  { key: 'products', label: 'nav.products', icon: 'package' },
  { key: 'analysis', label: 'nav.analysis', icon: 'chart-bar' },
  { key: 'reports', label: 'nav.reports', icon: 'file-text' },
  { key: 'brands', label: 'nav.brands', icon: 'tag' },
];

const SYSTEM_NAV_ITEMS: Array<{ key: Page; label: I18nKey; icon: string }> = [
  { key: 'system', label: 'nav.system', icon: 'settings' },
];

export function Layout({ currentPage, onNavigate, children }: LayoutProps) {
  const { t, locale } = useI18n();
  const [sidebarCollapsed, setSidebarCollapsed] = React.useState(false);
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const [moreOpen, setMoreOpen] = React.useState(false);
  // 响应式单一真相源：移动端抽屉恒为展开态（全宽 248px 显示图标+文字），
  // 但不能污染用户的桌面折叠偏好——切回桌面自动恢复原状态。
  const isMobile = useIsMobile();
  const effectiveCollapsed = !isMobile && sidebarCollapsed;
  // N17 修复：之前硬编码 useState(false)，顶栏 WS 状态永远显示"未连接"。
  // 阶段6(#433)：不再自建第二个 WS 连接，改为读取全局单连接状态（crawlProgressStore 单例），
  // 与 Dashboard/Crawl 共用同一 /ws，杜绝双连接漂移。
  // 阶段4(#438)：将唯一 WS 连接提升到 Layout 根级（常驻挂载），确保任意页面下连接均存活，
  // 顶栏指示灯反映真实连接态，消除"非爬取页恒显未连接"的误导。
  const { reconnect } = useCrawlProgressSocket();
  // M1-A1/A2/A3：WS 状态机（4 态）驱动顶栏指示灯具体文案 + 失败详情
  const wsStatus = useWsStatus();
  const wsError = useWsError();
  const wsAttempt = useWsAttempt();
  // 阶段1(#449)：全局爬取完成摘要通知（保持单连接纪律，store 仅作数据源）
  useCrawlCompletionToast();

  // M1-A1/A2/A3：根据 4 态状态机计算指示灯的 Badge 状态、文案与 tooltip（文案走 i18n）
  const wsIndicator = computeWsIndicator(wsStatus, wsError, wsAttempt, t);

  // S3 L6：单项目 / 全库态走渐进隐藏——侧栏只显示静态作用域标签与轻量动作，
  // 多项目态恢复完整切换器。项目数量与作用域都来自 URL 驱动的唯一真相源。
  const { projects, scopeActive } = useProject();
  const projectSelectorCompact = projects.length <= 1 || !scopeActive;

  return (
    <div className={`layout ${effectiveCollapsed ? 'sidebar-collapsed' : ''} ${mobileOpen ? 'mobile-open' : ''}`}>
      {/* 移动端抽屉遮罩 */}
      {mobileOpen && (
        <div className="sidebar-backdrop" onClick={() => setMobileOpen(false)} aria-hidden="true" />
      )}

      {/* 侧边栏 */}
      <aside className="layout-sidebar">
        <div className="sidebar-header">
          <span className="sidebar-logo">SA</span>
          {!effectiveCollapsed && (
            <span className="sidebar-title">ShopifyAtlas</span>
          )}
          <button
            className="sidebar-toggle"
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            aria-label={sidebarCollapsed ? '展开侧边栏' : '收起侧边栏'}
            title={sidebarCollapsed ? '展开侧边栏' : '收起侧边栏'}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              {sidebarCollapsed ? (
                <path d="M9 18l6-6-6-6" />
              ) : (
                <path d="M15 18l-6-6 6-6" />
              )}
            </svg>
          </button>
        </div>

        {/* P3: 项目选择器——放在 header 下方，视觉上第一级 */}
        {!effectiveCollapsed && (
          <div className="sidebar-project-selector">
            <SidebarProjectSelector compact={projectSelectorCompact} />
          </div>
        )}

        <nav className="sidebar-nav">
          {/* 项目空间标签 */}
          {!effectiveCollapsed && (
            <div className="sidebar-section-label">{t('nav.projectSpace')}</div>
          )}
          {PROJECT_NAV_ITEMS.map(item => (
            <button
              key={item.key}
              className={`nav-item ${currentPage === item.key ? 'active' : ''}`}
              onClick={() => { onNavigate(item.key); setMobileOpen(false); }}
              title={t(item.label)}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d={getIconPath(item.icon)} />
              </svg>
              {!effectiveCollapsed && <span>{t(item.label)}</span>}
            </button>
          ))}
          {/* 分割线：项目空间 vs 全局设置 */}
          <div className="sidebar-separator" />
          {SYSTEM_NAV_ITEMS.map(item => (
            <button
              key={item.key}
              className={`nav-item ${currentPage === item.key ? 'active' : ''}`}
              onClick={() => { onNavigate(item.key); setMobileOpen(false); }}
              title={t(item.label)}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d={getIconPath(item.icon)} />
              </svg>
              {!effectiveCollapsed && <span>{t(item.label)}</span>}
            </button>
          ))}
        </nav>

        {/* 更多设置：语言 / 主题色 / 字体 / 外观（参考 AIHOT 左下角弹出面板） */}
        <div className="sidebar-foot sidebar-foot--with-more">
          <SettingsPanel open={moreOpen} onClose={() => setMoreOpen(false)} />
          {/* GitHub 图标：参考 AIHOT 独立摆在侧栏底部外侧（非面板内） */}
          <a className="sidebar-github" href={GITHUB_HOMEPAGE} target="_blank" rel="noopener noreferrer" title={t('more.github')} aria-label={t('more.github')}>
            <svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor" aria-hidden="true">
              <path d="M12 .5C5.73.5.5 5.73.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.28-.01-1.22-.01-2.21-3.2.7-3.88-1.37-3.88-1.37-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.23-1.28-5.23-5.69 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11 11 0 015.79 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.42-2.69 5.39-5.25 5.68.41.36.78 1.06.78 2.14 0 1.55-.01 2.8-.01 3.18 0 .31.21.68.8.56A11.5 11.5 0 0023.5 12C23.5 5.73 18.27.5 12 .5z" />
            </svg>
          </a>
          <button
            className={`more-trigger ${moreOpen ? 'on' : ''}`}
            onClick={() => setMoreOpen(!moreOpen)}
            aria-expanded={moreOpen}
            aria-label="更多设置"
          >
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" />
            </svg>
            {!effectiveCollapsed && <span>{locale === 'zh' ? '更多' : 'More'}</span>}
          </button>
        </div>
      </aside>

      {/* 主内容区 */}
      <div className="layout-main">
        {/* 顶部栏 */}
        <header className="layout-header">
          <div className="header-left">
            <button
              className="header-menu-btn"
              onClick={() => setMobileOpen(true)}
              aria-label="打开导航菜单"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M3 12h18M3 6h18M3 18h18" />
              </svg>
            </button>
            <h1 className="header-title">{t(`title.${currentPage}` as I18nKey)}</h1>
          </div>
          <div className="header-right">
            <span
              className="ws-status-wrap"
              title={wsIndicator.title}
            >
              <StatusBadge status={wsIndicator.badge} text={wsIndicator.text} />
              {wsStatus === 'failed' && (
                <button
                  type="button"
                  className="ws-reconnect-btn"
                  onClick={() => reconnect()}
                >
                  重连
                </button>
              )}
            </span>
          </div>
        </header>

        {/* 页面内容 */}
        <main className="layout-content">
          {/* 项目上下文头：内容区顶部始终显示「当前项目 / 当前页面」，
              让项目层级在任意页面可见（Linear 上下文头 + GitHub 面包屑模式）。
              切项目只换上下文，不触碰路由——符合 Vercel projects-as-filters。 */}
          <ProjectContextHeader
            currentPage={`title.${currentPage}` as I18nKey}
            onNavigate={onNavigate as (page: 'brands') => void}
          />
          {children}
        </main>
      </div>
    </div>
  );
}

function getIconPath(icon: string): string {
  const paths: Record<string, string> = {
    dashboard: 'M3 13h8V3H3v10zm0 8h8v-6H3v6zm10 0h8V11h-8v10zm0-18v6h8V3h-8z',
    spider: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 17.93c-3.95-.49-7-3.85-7-7.93 0-.62.08-1.21.21-1.79L9 15v1c0 1.1.9 2 2 2v1.93zm6.9-2.54c-.26-.81-1-1.39-1.9-1.39h-1v-3c0-.55-.45-1-1-1H8v-2h2c.55 0 1-.45 1-1V7h2c1.1 0 2-.9 2-2v-.41c2.93 1.19 5 4.06 5 7.41 0 2.08-.8 3.97-2.1 5.39z',
    package: 'M21 16.5c0 .38-.21.71-.53.88l-7.9 4.44c-.16.12-.36.18-.57.18s-.41-.06-.57-.18l-7.9-4.44A.991.991 0 013 16.5v-9c0-.38.21-.71.53-.88l7.9-4.44c.16-.12.36-.18.57-.18s.41.06.57.18l7.9 4.44c.32.17.53.5.53.88v9zM12 4.15L6.04 7.5 12 10.85l5.96-3.35L12 4.15zM5 15.91l6 3.38v-6.71L5 9.21v6.7zM13 19.29l6-3.38v-6.7l-6 3.37v6.71z',
    eye: 'M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z',
    'chart-bar': 'M3 3v18h18v-2H5V3H3zm14.5 13H11V7h6.5v9z',
    'file-text': 'M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8l-6-6z',
    tag: 'M21.41 11.58l-9-9C12.05 2.22 11.55 2 11 2H4c-1.1 0-2 .9-2 2v7c0 .55.22 1.05.59 1.42l9 9c.36.36.86.58 1.41.58.55 0 1.05-.22 1.41-.59l7-7c.37-.36.59-.86.59-1.41 0-.55-.23-1.06-.59-1.42zM5.5 7C4.67 7 4 6.33 4 5.5S4.67 4 5.5 4 7 4.67 7 5.5 6.33 7 5.5 7z',
    settings: 'M12 15.5A3.5 3.5 0 0115.5 12a3.5 3.5 0 013.5 3.5 3.5 3.5 0 01-3.5 3.5A3.5 3.5 0 0112 15.5zm0 0L8 19m4-3.5l4 3.5M19 8h-3V5h3v3z',
  };
  return paths[icon] || '';
}

/**
 * M1-A1/A2/A3：把 WS 4 态状态机映射为顶栏指示灯的 Badge 状态 + 文案 + tooltip。
 * - connected    → 绿「已连接」
 * - connecting   → 蓝「连接中…」
 * - reconnecting → 琥珀「重连中(第 N/MAX 次)」
 * - failed       → 红「连接失败(code)」+ tooltip 展示完整错误详情
 */
function computeWsIndicator(
  status: WsStatus,
  error: string | null,
  attempt: number,
  t: (key: I18nKey) => string,
): { badge: 'online' | 'init' | 'parsing' | 'failed'; text: string; title: string } {
  switch (status) {
    case 'connected':
      return { badge: 'online', text: t('common.connected'), title: t('common.connected') };
    case 'connecting':
      return { badge: 'init', text: t('common.connecting'), title: t('common.connecting') };
    case 'reconnecting':
      return {
        badge: 'parsing',
        text: `${t('common.reconnecting')}(${attempt}/${WS_MAX_RECONNECT_ATTEMPTS})`,
        title: `${t('common.reconnecting')} ${attempt}/${WS_MAX_RECONNECT_ATTEMPTS}`,
      };
    case 'failed':
      return {
        badge: 'failed',
        text: t('common.failed'),
        title: error ? `${t('common.failed')}: ${error}` : t('common.failed'),
      };
    default:
      return { badge: 'init', text: t('common.connecting'), title: '' };
  }
}
