/**
 * 区域常量（后端派生层）
 *
 * 【S1·跨栈单源】区域码白名单与中文名的唯一真相源已上移至 `@cia/shared`
 * （shared/src/domain-constants.ts 的 REGION_META / REGION_CODES）。本模块只负责
 * 把中立数据拼装成【后端展示格式】`中文 (码)`，并把 ALLOWED_REGIONS 转发出去。
 * 前端使用不同展示格式（`码 中文`），同样从 REGION_META 派生，互不干扰。
 *
 * 依赖方向：crawler 层与 routes 层均从此 import；_shared.ts 转发，现有 import 不变。
 */
import { REGION_META, REGION_CODES } from '@cia/shared';

/** 后端展示格式：`中文 (码)`，如 `美国 (US)`。由 REGION_META 单源派生。 */
export const REGION_LABELS: Record<string, string> = Object.fromEntries(
  REGION_META.map((r) => [r.code, `${r.zh} (${r.code})`])
);

/** 白名单 = 共享区域码集合（含 OTHER）。唯一派生入口，杜绝副本漂移。 */
export const ALLOWED_REGIONS = [...REGION_CODES];
