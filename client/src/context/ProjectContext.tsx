import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';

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
  /** 当前项目（null = 未加载中） */
  project: ProjectInfo | null;
  /** 项目列表 */
  projects: ProjectInfo[];
  /** 当前项目品牌 */
  brands: ProjectBrandInfo[];
  /** 未归属品牌 */
  unassignedBrands: UnassignedBrand[];
  /** 切换项目 */
  switchProject: (id: number) => void;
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

export function ProjectProvider({ children }: { children: React.ReactNode }) {
  const [project, setProject] = useState<ProjectInfo | null>(null);
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [brands, setBrands] = useState<ProjectBrandInfo[]>([]);
  const [unassignedBrands, setUnassignedBrands] = useState<UnassignedBrand[]>([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [projRes, unassRes] = await Promise.all([
        apiGet<{ data: ProjectInfo[] }>('/projects'),
        apiGet<{ data: UnassignedBrand[] }>('/projects/-/unassigned-brands'),
      ]);
      const list = projRes.data || [];
      setProjects(list);
      setUnassignedBrands(unassRes.data || []);

      if (list.length > 0) {
        // 默认选第一个项目（portable-power-benchmark）
        const p = list[0];
        setProject(p);
        try {
          const br = await apiGet<{ data: ProjectBrandInfo[] }>(`/projects/${p.id}/brands`);
          setBrands(br.data || []);
        } catch { /* 品牌加载失败不影响项目展示 */ }
      }
    } catch {
      /* 项目加载失败不阻断整个应用 */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const switchProject = useCallback(async (id: number) => {
    const p = projects.find((x) => x.id === id);
    if (!p) return;
    setProject(p);
    try {
      const br = await apiGet<{ data: ProjectBrandInfo[] }>(`/projects/${p.id}/brands`);
      setBrands(br.data || []);
    } catch {
      setBrands([]);
    }
  }, [projects]);

  return (
    <ProjectContextInstance.Provider value={{ project, projects, brands, unassignedBrands, switchProject, refresh: load, loading }}>
      {children}
    </ProjectContextInstance.Provider>
  );
}

export function useProject(): ProjectCtxValue {
  const c = useContext(ProjectContextInstance);
  if (!c) throw new Error('useProject 必须在 ProjectProvider 内使用');
  return c;
}
