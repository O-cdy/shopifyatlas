/**
 * projectScope · 项目作用域纯函数（零 React / 零 DOM 依赖）
 *
 * 从 ProjectContext 抽出的可单测逻辑：
 *  - 项目品牌是否为空 / 是否缺主品牌（空项目引导配置使用）
 *
 * S3 起「当前项目」由 URL ?p= 决定（见 lib/scopeUrl.ts）。
 * localStorage 只保存「上次项目 id」，且仅在用户显式点击「返回上次项目」时生效，
 * 不再自动恢复到某个项目——否则会与 URL 真相源打架，并把未归属品牌藏起来。
 */
import type { ProjectBrandInfo } from './ProjectContext';

/** localStorage key：上次访问的项目 id（与 ci:lastPage / ci:theme 命名族一致） */
export const STORAGE_KEY_ACTIVE_PROJECT = 'ci:activeProjectId';

/** 项目是否尚未配置任何品牌（用于空状态引导） */
export function isProjectEmpty(brands: ProjectBrandInfo[]): boolean {
  return brands.length === 0;
}

/** 项目是否缺少主品牌（有对比品牌但无主品牌，属于半配置态） */
export function isProjectMissingPrimary(brands: ProjectBrandInfo[]): boolean {
  return brands.length > 0 && !brands.some(b => b.role === 'primary');
}
