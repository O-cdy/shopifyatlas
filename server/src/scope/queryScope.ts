/**
 * L3 作用域解析层：QueryScope —— 数据作用域的唯一真相源
 * ================================================================================
 * 所有读接口的作用域都从这里解析，杜绝「6 个页面各自拼 WHERE」的口径漂移。
 *
 * 向后兼容铁律（实证约束，勿删）：
 *   活库 Keychron(733 产品) 未归属任何项目；默认项目仅绑 4 个储能品牌(1219 产品)。
 *   若「无 p」默认到项目作用域，会隐藏未归属品牌并击穿 38 项 smoke → 故：
 *     - 无 p / 空 p  → scoped=false（legacy 全库视图，行为等价旧版）
 *     - 有效 p      → scoped=true（仅 brandIds + adapter 维度）
 *     - 非法 p      → 抛出 ScopeNotFound（路由转 400，绝不静默退回全库——防隔离泄漏）
 *
 * 依赖注入：getDb 通过参数传入（ctx），保持纯函数可测；生产由 scopeContext() 提供。
 */
import { getDb } from '../database/db.js';
import type { ProjectScope, IndustryAdapter } from '@cia/shared';
import { fromIndustryConfig, minimalAdapter, industryAdapters } from './industryAdapter.js';

export class ScopeNotFound extends Error {
  constructor(p: string) {
    super(`项目「${p}」不存在（slug 或数字 id）`);
    this.name = 'ScopeNotFound';
  }
}

/** 未指定项目的 legacy 作用域（全库、无 adapter） */
export function unscopedScope(): ProjectScope {
  return {
    scoped: false,
    projectId: null,
    slug: null,
    industryKey: null,
    brandIds: [],
    primaryBrandId: null,
    adapter: null,
  };
}

/**
 * 解析项目作用域。
 * @param p        查询参数 ?p=<slug|数字id>；undefined/空串 → legacy 全库
 * @param db       可选 DB 注入（测试用 :memory:）；缺省用生产 getDb()
 */
export function resolveScope(p: unknown, db?: any): ProjectScope {
  const raw = typeof p === 'string' ? p.trim() : '';
  if (!raw) return unscopedScope();

  const d = db ?? getDb();
  // slug 或数字 id 双通道；数字串先按 id 再按 slug 兜底
  let row: any = undefined;
  if (/^\d+$/.test(raw)) {
    row = d.prepare('SELECT * FROM projects WHERE id = ?').get(Number(raw));
  }
  if (!row) {
    row = d.prepare('SELECT * FROM projects WHERE slug = ?').get(raw);
  }
  if (!row) throw new ScopeNotFound(raw);

  const brandRows = d.prepare(
    `SELECT brand_id, role FROM project_brands WHERE project_id = ? ORDER BY sort_order`,
  ).all(row.id) as Array<{ brand_id: number; role: 'primary' | 'competitor' }>;

  const brandIds = brandRows.map(b => b.brand_id);
  const primaryRow = brandRows.find(b => b.role === 'primary');

  // 行业能力：显式注册优先 → industry_configs 派生 → 最小兜底
  let adapter: IndustryAdapter;
  const registered = industryAdapters.get(row.industry_key);
  if (registered) {
    adapter = registered;
  } else {
    const configRow = d.prepare('SELECT * FROM industry_configs WHERE industry_key = ?').get(row.industry_key) as any;
    adapter = configRow ? fromIndustryConfig(configRow) : minimalAdapter(row.industry_key);
  }

  return {
    scoped: true,
    projectId: row.id,
    slug: row.slug,
    industryKey: row.industry_key,
    brandIds,
    primaryBrandId: primaryRow?.brand_id ?? null,
    adapter,
  };
}

/**
 * 把作用域转成产品列表的 SQL 过滤片段（参数化，杜绝注入）。
 * 供 buildProductFilters / DashboardRepository 复用，保证列表/分面/导出/仪表盘同源。
 *
 * - scoped=false → 空片段（全库）
 * - scoped=true 且 brandIds 为空 → ' AND 1=0'（空项目，诚实返回空，不伪装成全库）
 * - scoped=true 且非空 → ' AND p.brand_id IN (?,?,...)'
 */
export function brandScopeClause(scope: ProjectScope): { sql: string; params: number[] } {
  if (!scope.scoped) return { sql: '', params: [] };
  if (scope.brandIds.length === 0) return { sql: ' AND 1=0', params: [] };
  return {
    sql: ` AND p.brand_id IN (${scope.brandIds.map(() => '?').join(',')})`,
    params: [...scope.brandIds],
  };
}

/**
 * 直接带 project_id 列的表（crawl_tasks / analysis_results / reports / daily_stats_snapshot）
 * 的作用域过滤片段。用于这类「项目事实表」而非通过品牌间接归属的产品表。
 *
 * - scoped=false → 空片段（legacy 全库）
 * - scoped=true  → ' AND <alias>.project_id = ?'
 */
export function projectScopeClause(scope: ProjectScope, alias = ''): { sql: string; params: number[] } {
  if (!scope.scoped) return { sql: '', params: [] };
  const col = alias ? `${alias}.project_id` : 'project_id';
  return { sql: ` AND ${col} = ?`, params: [scope.projectId as number] };
}

/**
 * Express 错误处理助手：把 ScopeNotFound 转成 400 响应。
 * 路由层统一调用，避免每个接口重复 try/catch 分支。
 */
export function isScopeNotFound(e: unknown): e is ScopeNotFound {
  return e instanceof ScopeNotFound;
}
