/**
 * L2 ↔ L3 桥接服务：行业适配器契约（S2）
 * ================================================================================
 * 职责单一：把「项目作用域」翻译成前端可直接消费的 IndustryAdapter 契约，
 * 并集中处理 no-p / 非法 p / 未知 key 的语义。路由层只做 HTTP 状态映射。
 *
 * 依赖纪律：
 * - 项目解析只走 L3 resolveScope，不在这里另拼 project SQL。
 * - 行业能力只走 AdapterRegistry / industry_configs 派生，不在路由/组件内联字段。
 * - DB 可注入，保持纯函数可测（沿用 queryScope.test.ts 的 :memory: 模式）。
 */
import { getDb } from '../database/db.js';
import type { IndustryAdapter, ProjectScope } from '@cia/shared';
import { fromIndustryConfig, industryAdapters } from './industryAdapter.js';
import { resolveScope } from './queryScope.js';
import { registerBuiltinAdapters } from './adapters/index.js';

export class AdapterScopeRequired extends Error {
  constructor() {
    super('行业适配器查询需要项目作用域：请提供 ?p=<slug|id>');
    this.name = 'AdapterScopeRequired';
  }
}

/** 去掉 adapter 后的作用域元数据（避免响应里同一份能力出现两次） */
export type AdapterScopeMeta = Omit<ProjectScope, 'adapter'>;

export interface IndustryAdapterContract {
  data: IndustryAdapter;
  scope: AdapterScopeMeta;
}

/**
 * 按行业 key 取适配器：显式注册优先 → industry_configs 派生 → null（诚实 404）。
 */
export function findAdapterForKey(key: string, db?: any): IndustryAdapter | null {
  registerBuiltinAdapters();
  const raw = String(key || '').trim();
  if (!raw) return null;

  const registered = industryAdapters.get(raw);
  if (registered) return registered;

  const d = db ?? getDb();
  const row = d.prepare('SELECT * FROM industry_configs WHERE industry_key = ?').get(raw) as any;
  return row ? fromIndustryConfig(row) : null;
}

/**
 * 按项目作用域取适配器契约。
 * - 无 p：抛 AdapterScopeRequired（legacy 全库视图没有行业身份，不猜 adapter）
 * - 非法 p：由 resolveScope 抛 ScopeNotFound
 * - 有效 p：返回 scope.adapter（由 L3 解析，与数据过滤同一真相源）
 */
export function adapterContractForScope(p: unknown, db?: any): IndustryAdapterContract {
  registerBuiltinAdapters();
  const scope = resolveScope(p, db);
  if (!scope.scoped || !scope.adapter) throw new AdapterScopeRequired();

  const { adapter, ...meta } = scope;
  return { data: adapter, scope: meta };
}
