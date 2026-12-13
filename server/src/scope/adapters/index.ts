/**
 * 内置行业适配器注册表（S2）
 * ================================================================================
 * 热插拔边界：新增行业只做两件事——
 *   1. 在本目录新增 `xxx.ts`，导出一个 IndustryAdapter；
 *   2. 在下方 BUILTIN_ADAPTERS 数组加一行。
 *
 * L3 QueryScope / L4 状态层 / L5 组件层 / L6 布局层均不需改动。
 * 显式注册优先于 industry_configs 派生配置（见 industryAdapter.ts）。
 */
import type { IndustryAdapter } from '@cia/shared';
import { industryAdapters } from '../industryAdapter.js';
import { PORTABLE_POWER_ADAPTER } from './portablePower.js';
import { KEYCHRON_ADAPTER } from './keychron.js';

export const BUILTIN_ADAPTERS: IndustryAdapter[] = [
  PORTABLE_POWER_ADAPTER,
  KEYCHRON_ADAPTER,
];

/** 幂等注册：服务启动调用；测试 clear() 后可再次调用恢复内置集。 */
export function registerBuiltinAdapters(): void {
  for (const adapter of BUILTIN_ADAPTERS) {
    industryAdapters.register(adapter);
  }
}
