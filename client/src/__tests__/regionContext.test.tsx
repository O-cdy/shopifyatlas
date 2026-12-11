// @vitest-environment jsdom
import React from 'react';
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../services/api', () => ({
  getRegions: vi.fn(async () => ({ data: [] })),
}));

describe('RegionContext', () => {
  it('模块重载后 Provider 与 useRegion 仍共享同一 Context 实例（HMR 单例守卫）', async () => {
    const specifier = '../context/RegionContext';
    const first = await import(specifier);
    vi.resetModules(); // 模拟 Vite HMR / 重复求值：生成第二份模块实例
    const second = await import(specifier);

    expect(second.RegionContextInstance).toBe(first.RegionContextInstance);

    // 故意用第一份 Provider + 第二份 useRegion：旧实现会抛 "useRegion 必须在 RegionProvider 内使用"
    const wrapper = ({ children }: { children: React.ReactNode }) =>
      React.createElement(first.RegionProvider, null, children);
    const { result } = renderHook(() => second.useRegion(), { wrapper });

    expect(result.current.region).toBe('US');
    expect(Array.isArray(result.current.regions)).toBe(true);
  });
});
