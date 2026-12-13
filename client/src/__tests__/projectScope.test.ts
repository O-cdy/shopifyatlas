/**
 * projectScope · 项目作用域纯函数单测
 *
 * 守卫：
 *  1. 持久化键保持在 ci: 命名族
 *  2. 空项目 / 半配置项目的判定（供上下文头引导配置）
 *
 * S3 起「当前项目」由 URL ?p= 决定（见 scopeUrl.test.ts）；
 * 这里不再测已被删除的 localStorage 自动恢复逻辑。
 * 纯函数零 React / 零 DOM 依赖，直接测逻辑，无需 render。
 */
import { describe, expect, it } from 'vitest';
import type { ProjectBrandInfo } from '../context/ProjectContext';
import {
  STORAGE_KEY_ACTIVE_PROJECT,
  isProjectEmpty,
  isProjectMissingPrimary,
} from '../context/projectScope';

function brand(role: 'primary' | 'competitor', brandId = 1): ProjectBrandInfo {
  return {
    project_id: 1,
    brand_id: brandId,
    role,
    sort_order: 0,
    brand_name: `品牌${brandId}`,
    brand_website: '',
    brand_key: null,
  };
}

describe('projectScope · 存储键', () => {
  it('使用 ci: 命名族，与 ci:lastPage / ci:theme 一致', () => {
    expect(STORAGE_KEY_ACTIVE_PROJECT).toBe('ci:activeProjectId');
  });
});

describe('品牌配置态判定 · 上下文头引导', () => {
  it('无品牌 → 空项目', () => {
    expect(isProjectEmpty([])).toBe(true);
    expect(isProjectMissingPrimary([])).toBe(false);
  });

  it('只有对比品牌、缺主品牌 → 半配置态', () => {
    const brands = [brand('competitor', 1), brand('competitor', 2)];
    expect(isProjectEmpty(brands)).toBe(false);
    expect(isProjectMissingPrimary(brands)).toBe(true);
  });

  it('含主品牌 → 配置完整，不触发引导', () => {
    const brands = [brand('primary', 1), brand('competitor', 2)];
    expect(isProjectEmpty(brands)).toBe(false);
    expect(isProjectMissingPrimary(brands)).toBe(false);
  });
});
