// @vitest-environment jsdom
/**
 * S3：页面 hash 与项目作用域 ?p= 必须正交。
 * 智能落点用 replace 模式，保证「一次项目切换 = 一条历史记录」，
 * 否则浏览器后退只会回到同一项目的上一页，而不是上一个项目。
 */
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useRoute } from '../router/routeState';

describe('routeState — 与项目作用域正交', () => {
  beforeEach(() => {
    window.history.replaceState({}, '', '/?p=portable-power-benchmark#/products');
  });

  it('navigate 切页保留 ?p 与 pathname', () => {
    const { result } = renderHook(() => useRoute());
    act(() => result.current[1]('brands'));
    expect(window.location.search).toBe('?p=portable-power-benchmark');
    expect(window.location.hash).toBe('#/brands');
    expect(result.current[0]).toBe('brands');
  });

  it('replace 模式不新增历史条目（智能落点）', () => {
    const { result } = renderHook(() => useRoute());
    const before = window.history.length;
    act(() => result.current[1]('brands', { replace: true }));
    expect(window.history.length).toBe(before);
    expect(window.location.search).toBe('?p=portable-power-benchmark');
    expect(window.location.hash).toBe('#/brands');
  });
});
