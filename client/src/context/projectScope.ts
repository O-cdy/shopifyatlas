/**
 * projectScope · 项目作用域纯函数（零 React / 零 DOM 依赖）
 *
 * 从 ProjectContext 抽出的可单测逻辑：
 *  - 选择哪个项目作为当前项目（持久化 id 优先，失效回退第一个）
 *  - 项目品牌是否为空（空项目引导配置使用）
 *
 * 设计意图（Linear / Vercel 模式）：
 *  项目选择是用户上下文，刷新后应保持；失效（项目被删）时优雅回退，不阻断应用。
 */
import type { ProjectInfo, ProjectBrandInfo } from './ProjectContext';

/** localStorage key：当前项目 id（与 ci:lastPage / ci:theme 命名族一致） */
export const STORAGE_KEY_ACTIVE_PROJECT = 'ci:activeProjectId';

/**
 * 从项目列表中选择当前项目 id。
 * 规则：storedId 命中 → 用它；否则回退第一个项目；列表为空 → null。
 */
export function resolveActiveProjectId(projects: ProjectInfo[], storedId: number | null): number | null {
  if (projects.length === 0) return null;
  if (storedId !== null && projects.some(p => p.id === storedId)) return storedId;
  return projects[0].id;
}

/** 项目是否尚未配置任何品牌（用于空状态引导） */
export function isProjectEmpty(brands: ProjectBrandInfo[]): boolean {
  return brands.length === 0;
}

/** 项目是否缺少主品牌（有对比品牌但无主品牌，属于半配置态） */
export function isProjectMissingPrimary(brands: ProjectBrandInfo[]): boolean {
  return brands.length > 0 && !brands.some(b => b.role === 'primary');
}
