/**
 * projectScope · 项目作用域纯函数单测
 *
 * 守卫三条产品级不变量：
 *  1. 刷新后恢复上次项目（持久化 id 命中）
 *  2. 上次项目被删后优雅回退第一个，不阻断应用
 *  3. 空项目 / 半配置项目的判定（供上下文头引导配置）
 *
 * 纯函数零 React / 零 DOM 依赖，直接测逻辑，无需 render。
 */
import { describe, expect, it } from 'vitest';
import type { ProjectInfo, ProjectBrandInfo } from '../context/ProjectContext';
import {
  STORAGE_KEY_ACTIVE_PROJECT,
  resolveActiveProjectId,
  isProjectEmpty,
  isProjectMissingPrimary,
} from '../context/projectScope';

function project(id: number, name = `项目${id}`): ProjectInfo {
  return {
    id,
    name,
    slug: `project-${id}`,
    industry_key: 'portable_power',
    description: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
}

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

describe('resolveActiveProjectId · 当前项目解析', () => {
  it('storedId 命中项目列表时恢复该项目（刷新后上下文保持）', () => {
    const list = [project(1), project(2), project(3)];
    expect(resolveActiveProjectId(list, 2)).toBe(2);
  });

  it('storedId 失效（项目被删）时优雅回退第一个项目', () => {
    const list = [project(1), project(3)];
    expect(resolveActiveProjectId(list, 2)).toBe(1);
  });

  it('storedId 为 null（首次访问）时回退第一个项目', () => {
    const list = [project(1), project(2)];
    expect(resolveActiveProjectId(list, null)).toBe(1);
  });

  it('项目列表为空时返回 null（新建第一个项目前的空态）', () => {
    expect(resolveActiveProjectId([], 1)).toBeNull();
    expect(resolveActiveProjectId([], null)).toBeNull();
  });

  it('只有一个项目且 storedId 不匹配时仍返回该项目', () => {
    expect(resolveActiveProjectId([project(7)], 999)).toBe(7);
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
