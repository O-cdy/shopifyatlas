import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import type { Page } from '../router/routeState';
import {
  isProjectEmpty,
  isProjectMissingPrimary,
  STORAGE_KEY_ACTIVE_PROJECT,
} from './projectScope';
import {
  findStoredProjectId,
  readScopeParam,
  resolveProjectScope,
  writeScopeParam,
} from '../lib/scopeUrl';

// ── 类型 ──

export interface ProjectInfo {
  id: number;
  name: string;
  slug: string;
  industry_key: string;
  description: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProjectBrandInfo {
  project_id: number;
  brand_id: number;
  role: 'primary' | 'competitor';
  sort_order: number;
  brand_name: string;
  brand_website: string;
  brand_key: string | null;
}

export interface UnassignedBrand {
  id: number;
  name: string;
  brand_key: string | null;
  website: string;
}

// ── Context 契约 ──

interface ProjectCtxValue {
  /** 当前项目（null = 未处于项目作用域 / 尚未加载） */
  project: ProjectInfo | null;
  /** 项目列表 */
  projects: ProjectInfo[];
  /** 当前项目品牌 */
  brands: ProjectBrandInfo[];
  /** 项目品牌加载中（防止上下文头在加载完成前误报「待配置」） */
  brandsLoading: boolean;
  /** 未归属品牌 */
  unassignedBrands: UnassignedBrand[];
  /** 切换项目（写 URL ?p=slug，智能落点） */
  switchProject: (id: number) => void;
  /** 退出项目作用域，回到 legacy 全库视图（清除 ?p） */
  exitScope: () => void;
  /** 显式恢复上次项目（只在用户主动点击时生效） */
  resumeStoredProject: () => void;
  /** 上次访问的项目 id（仅用于「恢复上次项目」入口） */
  lastProjectId: number | null;
  /** URL 中的 p 非法（项目不存在/已删除） */
  scopeError: string | null;
  /** 是否处于有效项目作用域 */
  scopeActive: boolean;
  /** 刷新列表与品牌 */
  refresh: () => void;
  /** 加载中 */
  loading: boolean;
}

// ── HMR / 重复 import 稳定单例（同 RegionContext 铁律） ──

type ProjectContextInstanceType = React.Context<ProjectCtxValue | null>;
type Registry = { __shopifyatlasProjectContext?: ProjectContextInstanceType };
const registry = globalThis as typeof globalThis & Registry;
export const ProjectContextInstance: ProjectContextInstanceType =
  registry.__shopifyatlasProjectContext ?? createContext<ProjectCtxValue | null>(null);
registry.__shopifyatlasProjectContext = ProjectContextInstance;

// ── API 调用内联（避免循环依赖：context → api 可引入，api 不应依赖 context） ──

const API_BASE = '/api';

async function apiGet<T = any>(url: string): Promise<T> {
  const r = await fetch(`${API_BASE}${url}`);
  if (!r.ok) throw new Error(`API ${url} ${r.status}`);
  return r.json();
}

// ── Provider ──

interface ProjectProviderProps {
  children: React.ReactNode;
  /** 智能落点：空项目/缺主品牌时由 App 注入的页面导航回调（须 replace，保证一次切换一条历史） */
  onNavigate?: (page: Page, options?: { replace?: boolean }) => void;
}

export function ProjectProvider({ children, onNavigate }: ProjectProviderProps) {
  const [project, setProject] = useState<ProjectInfo | null>(null);
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [brands, setBrands] = useState<ProjectBrandInfo[]>([]);
  const [brandsLoading, setBrandsLoading] = useState(false);
  const [unassignedBrands, setUnassignedBrands] = useState<UnassignedBrand[]>([]);
  const [scopeError, setScopeError] = useState<string | null>(null);
  const [lastProjectId, setLastProjectId] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);

  const projectsRef = useRef<ProjectInfo[]>([]);
  const brandSeqRef = useRef(0);
  useEffect(() => { projectsRef.current = projects; }, [projects]);

  /** localStorage 失败时 no-op，不阻断 UI */
  const readStoredProjectId = useCallback((): number | null => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_ACTIVE_PROJECT);
      if (!raw) return null;
      const id = parseInt(raw, 10);
      return isNaN(id) ? null : id;
    } catch { return null; }
  }, []);

  const writeStoredProjectId = useCallback((id: number) => {
    setLastProjectId(id);
    try { localStorage.setItem(STORAGE_KEY_ACTIVE_PROJECT, String(id)); } catch { /* no-op */ }
  }, []);

  /** 品牌加载带序号守卫，防止快速切项目时旧响应覆盖新项目品牌 */
  const loadBrands = useCallback(async (id: number | null): Promise<ProjectBrandInfo[]> => {
    const seq = ++brandSeqRef.current;
    if (id === null) { setBrands([]); setBrandsLoading(false); return []; }
    setBrandsLoading(true);
    try {
      const br = await apiGet<{ data: ProjectBrandInfo[] }>(`/projects/${id}/brands`);
      const list = br.data || [];
      if (seq === brandSeqRef.current) setBrands(list);
      return list;
    } catch {
      if (seq === brandSeqRef.current) setBrands([]);
      return [];
    } finally {
      if (seq === brandSeqRef.current) setBrandsLoading(false);
    }
  }, []);

  /**
   * 按 URL 作用域同步项目状态。
   * 严格 opt-in：无 ?p → project=null（legacy 全库），不冒充项目；
   * 非法 ?p → scopeError，不静默回退；数字 id → 规范化为 slug。
   */
  const syncFromUrl = useCallback(async (list: ProjectInfo[]) => {
    const raw = readScopeParam();
    const r = resolveProjectScope(list, raw);

    if (raw && r.invalid) {
      setProject(null);
      setBrands([]);
      setScopeError(`项目「${raw}」不存在或已删除`);
      return;
    }

    if (r.projectId === null) {
      setProject(null);
      setBrands([]);
      setScopeError(null);
      return;
    }

    const p = list.find(x => x.id === r.projectId)!;
    if (raw !== r.canonicalSlug) writeScopeParam(r.canonicalSlug, 'replace');
    setProject(p);
    setScopeError(null);
    writeStoredProjectId(p.id);
    await loadBrands(p.id);
  }, [loadBrands, writeStoredProjectId]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [projRes, unassRes] = await Promise.all([
        apiGet<{ data: ProjectInfo[] }>('/projects'),
        apiGet<{ data: UnassignedBrand[] }>('/projects/-/unassigned-brands'),
      ]);
      const list = projRes.data || [];
      setProjects(list);
      projectsRef.current = list;
      setUnassignedBrands(unassRes.data || []);
      setLastProjectId(findStoredProjectId(list, readStoredProjectId()));
      await syncFromUrl(list);
    } catch {
      /* 项目加载失败不阻断整个应用 */
    } finally {
      setLoading(false);
    }
  }, [readStoredProjectId, syncFromUrl]);

  useEffect(() => { load(); }, [load]);

  /** 浏览器前进/后退：URL 是项目作用域唯一真相源 */
  useEffect(() => {
    const sync = () => { void syncFromUrl(projectsRef.current); };
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, [syncFromUrl]);

  const switchProject = useCallback(async (id: number) => {
    const p = projects.find((x) => x.id === id);
    if (!p) return;
    writeScopeParam(p.slug, 'push');
    setProject(p);
    setScopeError(null);
    writeStoredProjectId(p.id);
    const list = await loadBrands(p.id);
    // 智能落点：同构/异构项目都保留当前视图（S2 已按 adapter 重渲染维度）；
    // 只有空项目/缺主品牌跳到品牌绑定引导，避免让用户面对空表猜原因。
    if (isProjectEmpty(list) || isProjectMissingPrimary(list)) onNavigate?.('brands', { replace: true });
  }, [projects, loadBrands, writeStoredProjectId, onNavigate]);

  const exitScope = useCallback(() => {
    writeScopeParam(null, 'push');
    setProject(null);
    setBrands([]);
    setScopeError(null);
  }, []);

  const resumeStoredProject = useCallback(() => {
    const id = findStoredProjectId(projects, readStoredProjectId());
    if (id !== null) void switchProject(id);
  }, [projects, readStoredProjectId, switchProject]);

  return (
    <ProjectContextInstance.Provider value={{
      project, projects, brands, brandsLoading, unassignedBrands,
      switchProject, exitScope, resumeStoredProject, lastProjectId,
      scopeError, scopeActive: project !== null,
      refresh: load, loading,
    }}>
      {children}
    </ProjectContextInstance.Provider>
  );
}

export function useProject(): ProjectCtxValue {
  const c = useContext(ProjectContextInstance);
  if (!c) throw new Error('useProject 必须在 ProjectProvider 内使用');
  return c;
}
