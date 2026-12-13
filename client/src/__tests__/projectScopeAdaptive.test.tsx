// @vitest-environment jsdom
/**
 * S3 L6 自适应布局守卫：
 *  - 多项目：侧栏完整切换器 + 上下文头可切换
 *  - 单项目：静态标签，chevron 消失，但新建/管理入口保留
 *  - 无 ?p：诚实显示全库视图，「返回上次项目」只在显式点击时生效
 *  - 非法 ?p：显式错误态 + 返回全库视图逃生口
 */
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

const ctx = vi.hoisted(() => ({ value: {} as any }));
vi.mock('../context/ProjectContext', () => ({
  useProject: () => ctx.value,
}));
vi.mock('../config/i18n', () => ({
  useI18n: () => ({ t: (k: string) => k, locale: 'zh' }),
}));
vi.mock('../components/toastStore', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { SidebarProjectSelector } from '../components/SidebarProjectSelector';
import { ProjectContextHeader } from '../components/ProjectContextHeader';

const p1 = {
  id: 1, name: '便携储能对标', slug: 'portable-power-benchmark',
  industry_key: 'portable_power', description: null,
  created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
};
const p2 = {
  id: 2, name: '键盘对标', slug: 'keyboard-benchmark',
  industry_key: 'keychron', description: null,
  created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
};
const configuredBrands = [{
  project_id: 1, brand_id: 1, role: 'primary' as const, sort_order: 0,
  brand_name: 'Bluetti', brand_website: '', brand_key: null,
}];

function baseCtx(overrides: Record<string, unknown> = {}) {
  return {
    project: p1,
    projects: [p1, p2],
    brands: configuredBrands,
    brandsLoading: false,
    unassignedBrands: [],
    scopeActive: true,
    scopeError: null,
    lastProjectId: 1,
    loading: false,
    switchProject: vi.fn(),
    exitScope: vi.fn(),
    resumeStoredProject: vi.fn(),
    refresh: vi.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  // 行业列表请求保持 pending：组件只依赖空列表兜底，避免卸载后异步 setState 触发 act 警告
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
});
afterEach(() => vi.unstubAllGlobals());

describe('SidebarProjectSelector — L6 自适应', () => {
  it('多项目：完整切换器保留 chevron 与列表', () => {
    ctx.value = baseCtx();
    render(<SidebarProjectSelector />);
    expect(screen.getByRole('button', { name: /便携储能对标/ })).toHaveAttribute('aria-haspopup', 'listbox');
    expect(document.querySelector('.sps-chevron')).not.toBeNull();
    expect(screen.queryByTestId('sps-scope-label')).toBeNull();
  });

  it('单项目：退化为静态标签，chevron 与切换列表隐藏', () => {
    ctx.value = baseCtx({ projects: [p1] });
    render(<SidebarProjectSelector compact />);
    expect(screen.getByTestId('sps-scope-label')).toHaveTextContent('便携储能对标');
    expect(document.querySelector('.sps-chevron')).toBeNull();
    expect(screen.queryByRole('button', { name: /便携储能对标/ })).toBeNull();
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('单项目：渐进隐藏不丢新建与管理入口', () => {
    ctx.value = baseCtx({ projects: [p1] });
    render(<SidebarProjectSelector compact />);
    fireEvent.click(screen.getByLabelText('新建项目'));
    expect(screen.getByText('nav.newProject')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('项目管理'));
    expect(screen.getByRole('listbox')).toBeInTheDocument();
  });

  it('无 ?p：显示全库视图，返回上次项目需显式点击', () => {
    const resumeStoredProject = vi.fn();
    ctx.value = baseCtx({ project: null, scopeActive: false, resumeStoredProject });
    render(<SidebarProjectSelector compact />);
    expect(screen.getByTestId('sps-scope-label')).toHaveTextContent('全库视图');
    expect(resumeStoredProject).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('返回上次项目'));
    expect(resumeStoredProject).toHaveBeenCalledTimes(1);
  });

  it('非法 ?p：侧栏不伪装项目，并提供退出作用域入口', () => {
    const exitScope = vi.fn();
    ctx.value = baseCtx({ project: null, scopeActive: false, scopeError: '项目「bad」不存在或已删除', exitScope });
    render(<SidebarProjectSelector compact />);
    expect(screen.getByTestId('sps-scope-label')).toHaveTextContent('作用域错误');
    fireEvent.click(screen.getByLabelText('返回全库视图'));
    expect(exitScope).toHaveBeenCalledTimes(1);
  });
});

describe('ProjectContextHeader — 作用域四态', () => {
  it('多项目：项目名可点，下拉提供全库视图出口', () => {
    ctx.value = baseCtx();
    render(<ProjectContextHeader currentPage="title.products" onNavigate={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /便携储能对标/ }));
    expect(screen.getByText('全库视图（未归属品牌）')).toBeInTheDocument();
  });

  it('单项目：项目名静态展示，无切换按钮', () => {
    ctx.value = baseCtx({ projects: [p1] });
    render(<ProjectContextHeader currentPage="title.products" onNavigate={vi.fn()} />);
    expect(screen.getByText('便携储能对标')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /便携储能对标/ })).toBeNull();
  });

  it('非法 ?p：显式错误上屏，退出按钮可用', () => {
    const exitScope = vi.fn();
    ctx.value = baseCtx({ project: null, scopeActive: false, scopeError: '项目「bad」不存在或已删除', exitScope });
    render(<ProjectContextHeader currentPage="title.products" onNavigate={vi.fn()} />);
    expect(screen.getByRole('alert')).toHaveTextContent('项目「bad」不存在或已删除');
    fireEvent.click(screen.getByRole('button', { name: '返回全库视图' }));
    expect(exitScope).toHaveBeenCalledTimes(1);
  });

  it('空项目：引导按钮导航到品牌绑定', () => {
    const onNavigate = vi.fn();
    ctx.value = baseCtx({ brands: [] });
    render(<ProjectContextHeader currentPage="title.products" onNavigate={onNavigate} />);
    fireEvent.click(screen.getByRole('button', { name: /待配置/ }));
    expect(onNavigate).toHaveBeenCalledWith('brands');
  });
});
