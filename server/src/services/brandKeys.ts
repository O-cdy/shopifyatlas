/**
 * 品牌身份解析 —— 单一真相源（brands 表 brand_key 字段，迁移 023）
 * ============================================================================
 * 根因修复：brands 表此前只有 name（展示名，可改名），缺稳定 key 字段。
 * 代码里出现 3 套静态映射模拟它（CANON / KNOWN_BRAND_KEYS / getBrandDisplayName
 * 内联表），改名即漂移（实测 'Anker SOLIX 2026'→'anker solix 2026'）。
 *
 * 现：brand_key 是 brands 表一等字段（name 可变、key 稳定）。本模块是
 * 服务端品牌身份归一化的唯一入口，静态种子仅在表空/异常时兜底。
 *
 * 层次：services 层，依赖 database(getDb) + crawler/types(种子)。
 * crawlService 单向依赖本模块（无循环）。
 */
import { getDb } from '../database/db.js';
import { DEFAULT_BRAND_KEYS } from '../crawler/types.js';

/** 静态种子（仅 fallback：brands 表空/查询异常时用，保持旧行为） */
export const CANON: Record<string, string> = {
  bluetti: 'Bluetti', jackery: 'Jackery', ecoflow: 'EcoFlow', anker: 'Anker Solix',
};

/** 品牌 key 的 slug 公式 —— 单源（小写 + 空格/斜杠转连字符）。
 *  与迁移 023/024 回填、BrandRepository.create、SiteDiscoverer 建行共用，避免多处公式漂移。 */
export function brandSlug(name: string): string {
  return String(name ?? '').trim().toLowerCase().replace(/[ /]/g, '-');
}

interface BrandIdentity {
  rows: Array<{ id: number; name: string; key: string; isCompetitor: boolean }>;
  byKey: Map<string, { name: string; isCompetitor: boolean }>;
  byName: Map<string, string>; // lower(trim(name)) → key
}

let cache: BrandIdentity | null = null;

/** 读 brands 表构建身份索引；表空/异常回落静态种子（防御式，迁移中途/测试库不崩） */
function identity(): BrandIdentity {
  if (cache) return cache;
  try {
    const rows = (getDb().prepare('SELECT id, name, brand_key, is_competitor FROM brands ORDER BY sort_order').all() as any[])
      // 防御层：brand_key 缺失的存量行（迁移 023 后经 SiteDiscoverer 隐式建行漏写）不能静默丢弃，
      // 否则 dispName 回落原样 → 大小写漂移 → scope mismatch。用 name slug 兜底，与迁移 024 回填同源。
      .filter((r) => r.name)
      .map((r) => ({
        id: r.id as number,
        name: String(r.name).trim(),
        key: String(r.brand_key || brandSlug(String(r.name))).trim(),
        isCompetitor: r.is_competitor === 1,
      }));
    if (rows.length) {
      const byKey = new Map<string, { name: string; isCompetitor: boolean }>();
      const byName = new Map<string, string>();
      for (const r of rows) {
        byKey.set(r.key, { name: r.name, isCompetitor: r.isCompetitor });
        byName.set(r.name.toLowerCase(), r.key);
      }
      cache = { rows, byKey, byName };
      return cache;
    }
  } catch { /* 回落种子 */ }
  const rows = DEFAULT_BRAND_KEYS.map((k, i) => ({
    id: i + 1, name: CANON[k] || k, key: k, isCompetitor: k !== 'bluetti',
  }));
  const byKey = new Map(rows.map((r) => [r.key, { name: r.name, isCompetitor: r.isCompetitor }]));
  const byName = new Map(rows.map((r) => [r.name.toLowerCase(), r.key]));
  cache = { rows, byKey, byName };
  return cache;
}

/** 品牌 CRUD 后调此失效缓存，改名/新增即时生效 */
export function invalidateBrandIdentity(): void {
  cache = null;
}

/** 任意品牌写法（展示名 / 已有 key）→ 稳定执行键；trim 消除空格漂移 */
export function toExecBrandKey(name: string): string {
  const t = String(name ?? '').trim();
  if (!t) return '';
  const id = identity();
  const lower = t.toLowerCase();
  const byName = id.byName.get(lower);
  if (byName) return byName;
  if (id.byKey.has(lower)) return lower;
  // 未知品牌：slug 生成稳定键（不静默丢弃）
  return brandSlug(t);
}

/** 稳定执行键 → 展示名（DB 驱动；未知键回落静态种子，最后原样返回） */
export const dispName = (b: string): string => {
  const t = String(b ?? '').trim();
  const id = identity();
  return id.byKey.get(t.toLowerCase())?.name ?? CANON[t.toLowerCase()] ?? t;
};

/** 运行期品牌执行键缺省集（brands 表驱动；空表/异常回落种子） */
export function getRuntimeBrandKeys(): string[] {
  return getRuntimeBrandPairs().map((p) => p.key);
}

export interface RuntimeBrandPair {
  key: string;
  display: string;
  /** 本品=false / 竞品=true */
  isCompetitor: boolean;
}

/** 运行期品牌 {执行键, 展示名, 本品/竞品} 对（brands 表驱动） */
export function getRuntimeBrandPairs(): RuntimeBrandPair[] {
  return identity().rows.map((r) => ({ key: r.key, display: r.name, isCompetitor: r.isCompetitor }));
}
