/**
 * S3 URL 一等状态纯函数守卫：
 *  - 无 p 不猜项目（legacy 全库）
 *  - slug / 数字 id 解析，数字自动规范化为 slug
 *  - 非法 p 显式失败，不静默回退
 *  - 写 URL 必须保留 hash（页面路由）与其他 query
 */
import { describe, it, expect } from 'vitest';
import {
  buildScopeUrl,
  findStoredProjectId,
  readScopeParam,
  resolveProjectScope,
} from '../lib/scopeUrl';

const projects = [
  { id: 1, slug: 'portable-power-benchmark' },
  { id: 2, slug: 'keyboard-benchmark' },
];

describe('scopeUrl — 读取与解析', () => {
  it('readScopeParam 严格 opt-in', () => {
    expect(readScopeParam('')).toBeNull();
    expect(readScopeParam('?region=US#/products')).toBeNull();
    expect(readScopeParam('?p=keyboard-benchmark#/products')).toBe('keyboard-benchmark');
  });

  it('无 p 不猜项目', () => {
    expect(resolveProjectScope(projects, null)).toEqual({ projectId: null, canonicalSlug: null, invalid: false });
    expect(resolveProjectScope(projects, '   ')).toEqual({ projectId: null, canonicalSlug: null, invalid: false });
  });

  it('slug 与数字 id 都能解析，数字规范化为 slug', () => {
    expect(resolveProjectScope(projects, 'keyboard-benchmark')).toEqual({
      projectId: 2, canonicalSlug: 'keyboard-benchmark', invalid: false,
    });
    expect(resolveProjectScope(projects, '2')).toEqual({
      projectId: 2, canonicalSlug: 'keyboard-benchmark', invalid: false,
    });
  });

  it('非法 p 显式标记 invalid（UI 负责上屏，不静默回退）', () => {
    expect(resolveProjectScope(projects, 'not-exist')).toEqual({
      projectId: null, canonicalSlug: null, invalid: true,
    });
  });

  it('storedId 只在显式恢复时有效', () => {
    expect(findStoredProjectId(projects, 2)).toBe(2);
    expect(findStoredProjectId(projects, 999)).toBeNull();
    expect(findStoredProjectId(projects, null)).toBeNull();
  });
});

describe('scopeUrl — 写入保留正交路由', () => {
  const loc = { pathname: '/', search: '?region=US&p=old', hash: '#/products' };

  it('设置 p 时保留 hash 与其他 query', () => {
    expect(buildScopeUrl('keyboard-benchmark', loc)).toBe('/?region=US&p=keyboard-benchmark#/products');
  });

  it('清除 p 时仅删除作用域参数', () => {
    expect(buildScopeUrl(null, loc)).toBe('/?region=US#/products');
  });

  it('无 p 且无其他 query 时不产生多余问号', () => {
    expect(buildScopeUrl(null, { pathname: '/', search: '?p=old', hash: '' })).toBe('/');
  });
});
