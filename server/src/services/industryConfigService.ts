/**
 * 行业配置持久化服务。
 *
 * 把字段推断结果落库为「每行一个行业」的 industry_configs 配置，
 * 支持：站点采样 → 字段推断 → 行业匹配/合并 → 保存；列表/详情/人工覆盖；爬取后自动播种。
 * 行业配置以「行业」为维度，不与站点或品牌绑定；推断结果会先匹配已有行业再决定是否新建。
 * 所有失败路径均防御（不抛），不阻断调用方（尤其爬取完成钩子）。
 */
import { getDb } from '../database/db.js';
import { inferSchema, InferredIndustry, SpecsCarrier, InferredField } from '../analyzer/SchemaInference.js';

const MIN_SAMPLE = 5; // 少于此样本不自动播种（避免置信度虚高，R-G2-3）

/** 行业匹配阈值：Top-N 字段重叠率 ≥ 此值则归入已有行业 */
const INDUSTRY_MATCH_THRESHOLD = 0.5;
/** 匹配时比较的 Top 字段数 */
const MATCH_TOP_N = 5;

/**
 * 为候选字段匹配已有行业键。
 *
 * 1. 取候选字段的 Top-N；
 * 2. 与已有 industry_configs 逐行计算 Top-N 字段重叠率；
 * 3. 重叠率 ≥ 阈值 → 返回已有行业 key（合并）；
 * 4. 无匹配或重叠不足 → 返回 null（由调用方决定是否新建）。
 */
function findMatchingIndustryKey(candidateFields: InferredField[]): string | null {
  try {
    const db = getDb();
    const configs = db.prepare('SELECT industry_key, display_columns FROM industry_configs').all() as any[];
    if (configs.length === 0) return null;

    const candidateKeys = candidateFields.slice(0, MATCH_TOP_N).map(f => f.key);
    if (candidateKeys.length === 0) return null;

    let bestKey: string | null = null;
    let bestScore = 0;

    for (const cfg of configs) {
      let cols: InferredField[];
      try { cols = JSON.parse(cfg.display_columns || '[]'); } catch { continue; }
      if (!Array.isArray(cols) || cols.length === 0) continue;

      const existingKeys = cols.slice(0, MATCH_TOP_N).map((c: any) => c.key);
      const intersection = candidateKeys.filter(k => existingKeys.includes(k)).length;
      const union = new Set([...candidateKeys, ...existingKeys]).size;
      const score = union > 0 ? intersection / union : 0;

      if (score >= INDUSTRY_MATCH_THRESHOLD && score > bestScore) {
        bestScore = score;
        bestKey = cfg.industry_key;
      }
    }

    return bestKey;
  } catch {
    return null;
  }
}

/** 兜底：无匹配时从域名/品牌派生新键（仅用于真正的新行业） */
function deriveNewIndustryKey(siteUrl: string | undefined, brandName: string | undefined): string {
  const base = (brandName || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  if (base) return base;
  if (siteUrl) {
    try {
      const h = new URL(siteUrl).hostname.replace(/^www\./, '');
      const parts = h.split('.');
      if (parts.length > 2 && parts[parts.length - 2].length <= 3) return parts.slice(-2).join('_');
      return h.replace(/[^a-z0-9]+/g, '_');
    } catch { /* ignore */ }
  }
  return 'unknown';
}

/** 采样某站点的产品 specs（仅取 G1 已充盈的样本） */
export function sampleProductsForSite(siteId: number, limit = 50): SpecsCarrier[] {
  try {
    const db = getDb();
    const site = db.prepare('SELECT brand_id, region, site_url FROM brand_sites WHERE id = ?').get(siteId) as any;
    if (!site) return [];
    const rows = db.prepare(
      `SELECT specs FROM products
       WHERE brand_id = ? AND region = ?
         AND specs IS NOT NULL AND specs != '{}' AND specs != '[]'
       LIMIT ?`,
    ).all(site.brand_id, site.region || 'US', limit) as any[];
    return rows
      .map((r) => {
        try { return { specs: JSON.parse(r.specs) }; } catch { return { specs: {} }; }
      })
      .filter((p) => {
        const sp = p.specs || {};
        // F1(#348) 修复：放宽样本有效性判定。
        // 原逻辑只认 options/metafields/spec_table/variant_opts 四个 legacy 结构化键，
        // 导致仅有 {product_type, tags} 等 Shopify 扁平字段的站点（如 Bluetti US）全部被过滤。
        // 现策略：任一 legacy 键存在 OR specs 含任意其他有意义的扁平键 → 视为有效样本。
        const hasLegacyShape =
          (Array.isArray(sp.options) && sp.options.length) ||
          (sp.metafields && Object.keys(sp.metafields).length) ||
          (sp.spec_table && Object.keys(sp.spec_table).length) ||
          (sp.variant_opts && Object.keys(sp.variant_opts).length);
        if (hasLegacyShape) return true;
        // 兜底：specs 至少含一个非空扁平键（如 product_type / tags / capacity_kwh 等）
        const flatKeys = Object.keys(sp).filter(
          (k) => sp[k] != null &&
            !(Array.isArray(sp[k]) && (sp[k] as any[]).length === 0) &&
            !(typeof sp[k] === 'object' && Object.keys(sp[k]).length === 0),
        );
        return flatKeys.length > 0;
      });
  } catch {
    return [];
  }
}

/** InferredIndustry → industry_configs 行 */
function toConfigRow(ind: InferredIndustry, auto: boolean) {
  const displayColumns = ind.fields.map((f) => ({
    key: f.key, label: f.label, type: f.type, unit: f.unit, enumOptions: f.enumOptions,
  }));
  const filterFields = ind.fields
    .filter((f) => f.type === 'enum' || f.type === 'number' || f.type === 'boolean')
    .map((f) => ({ key: f.key, label: f.label, type: f.type, unit: f.unit, enumOptions: f.enumOptions }));
  const categoryMap = Object.fromEntries(ind.categories.map((c) => [c, c]));
  const specSchema = Object.fromEntries(
    ind.fields.map((f) => [f.key, { type: f.type, unit: f.unit, label: f.label, enumOptions: f.enumOptions }]),
  );
  return {
    industry_key: ind.industryKey,
    display_name: ind.displayName,
    display_columns: JSON.stringify(displayColumns),
    filter_fields: JSON.stringify(filterFields),
    category_map: JSON.stringify(categoryMap),
    spec_schema: JSON.stringify(specSchema),
    auto_generated: auto ? 1 : 0,
  };
}

/** 仅推断（预览，不落库）—— P4: 先匹配已有行业，不盲目按品牌新建 */
export function inferForSite(siteId: number): InferredIndustry | null {
  const db = getDb();
  const site = db.prepare('SELECT brand_id, site_url, region FROM brand_sites WHERE id = ?').get(siteId) as any;
  if (!site) return null;
  const brand = db.prepare('SELECT name FROM brands WHERE id = ?').get(site.brand_id) as any;
  const samples = sampleProductsForSite(siteId);
  if (samples.length < 1) return null;

  // 1) 先用品牌名做临时 key 推断（获取候选字段集）
  const tempKey = deriveNewIndustryKey(site.site_url, brand?.name);
  const tempDisplayName = brand?.name ? `${brand.name} 行业配置` : `行业 ${tempKey}`;
  const inferred = inferSchema(samples, tempKey, tempDisplayName);

  // 2) 行业匹配：与已有 configs 做 Top-N 字段重叠
  const matchedKey = findMatchingIndustryKey(inferred.fields);
  if (matchedKey) {
    // 归入已有行业：覆盖 industryKey 和 displayName
    const matchedCfg = db.prepare('SELECT display_name FROM industry_configs WHERE industry_key = ?').get(matchedKey) as any;
    inferred.industryKey = matchedKey;
    inferred.displayName = matchedCfg?.display_name || matchedKey;
    return inferred;
  }

  // 3) 无匹配：返回推断结果（调用方决定是否新建）
  return inferred;
}

/** 推断 + 落库（upsert，auto_generated=1） */
export function inferAndPersistForSite(siteId: number): InferredIndustry | null {
  const ind = inferForSite(siteId);
  if (!ind || ind.fields.length === 0) return ind; // 空不落库
  if (ind.sampleSize < MIN_SAMPLE) {
    // 样本过小：仍预览但不自动播种（避免置信度虚高）
    return ind;
  }
  try {
    const db = getDb();
    const row = toConfigRow(ind, true);
    const exists = db.prepare('SELECT 1 FROM industry_configs WHERE industry_key = ?').get(ind.industryKey);
    if (exists) {
      db.prepare(
        `UPDATE industry_configs SET display_name=?, display_columns=?, filter_fields=?,
           category_map=?, spec_schema=?, auto_generated=1, updated_at=datetime('now')
         WHERE industry_key = ?`,
      ).run(row.display_name, row.display_columns, row.filter_fields, row.category_map, row.spec_schema, ind.industryKey);
    } else {
      db.prepare(
        `INSERT INTO industry_configs (industry_key, display_name, display_columns, filter_fields, category_map, spec_schema, auto_generated)
         VALUES (?, ?, ?, ?, ?, ?, 1)`,
      ).run(row.industry_key, row.display_name, row.display_columns, row.filter_fields, row.category_map, row.spec_schema);
    }
  } catch (e) {
    console.error('[industryConfig] 自动播种失败 site=', siteId, e);
  }
  return ind;
}

/** 列表 */
export function listConfigs(): any[] {
  const db = getDb();
  return db.prepare('SELECT industry_key, display_name, auto_generated, created_at, updated_at FROM industry_configs ORDER BY updated_at DESC').all();
}

/** 详情 */
export function getConfig(key: string): any | null {
  const db = getDb();
  const row = db.prepare('SELECT * FROM industry_configs WHERE industry_key = ?').get(key) as any;
  if (!row) return null;
  return {
    ...row,
    display_columns: JSON.parse(row.display_columns || '[]'),
    filter_fields: JSON.parse(row.filter_fields || '[]'),
    category_map: JSON.parse(row.category_map || '{}'),
    spec_schema: JSON.parse(row.spec_schema || '{}'),
  };
}

/** 手动覆盖 / 确认保存（auto_generated=0） */
export function upsertConfig(key: string, body: any): any {
  const db = getDb();
  const exists = db.prepare('SELECT 1 FROM industry_configs WHERE industry_key = ?').get(key);
  const displayName = body.display_name || key;
  const displayColumns = JSON.stringify(body.display_columns || []);
  const filterFields = JSON.stringify(body.filter_fields || []);
  const categoryMap = JSON.stringify(body.category_map || {});
  const specSchema = JSON.stringify(body.spec_schema || {});
  if (exists) {
    db.prepare(
      `UPDATE industry_configs SET display_name=?, display_columns=?, filter_fields=?, category_map=?, spec_schema=?, auto_generated=0, updated_at=datetime('now') WHERE industry_key = ?`,
    ).run(displayName, displayColumns, filterFields, categoryMap, specSchema, key);
  } else {
    db.prepare(
      `INSERT INTO industry_configs (industry_key, display_name, display_columns, filter_fields, category_map, spec_schema, auto_generated) VALUES (?, ?, ?, ?, ?, ?, 0)`,
    ).run(key, displayName, displayColumns, filterFields, categoryMap, specSchema);
  }
  return getConfig(key);
}

/**
 * 清理自动推断产生的孤儿行业配置。
 *
 * 比对范围包含所有其他配置（含人工确认行），但只删除自动推断行，人工确认行永不删除。
 * 判定条件：字段集重叠率 ≥ 阈值，或与所有其他配置零重叠且库中已有其他配置。
 * 返回被删除的 key 列表。
 */
export function cleanupOrphanConfigs(): string[] {
  const deleted: string[] = [];
  try {
    const db = getDb();
    const configs = db.prepare('SELECT industry_key, display_columns FROM industry_configs WHERE auto_generated = 1').all() as any[];
    for (const cfg of configs) {
      let cols: InferredField[];
      try { cols = JSON.parse(cfg.display_columns || '[]'); } catch { continue; }
      if (!Array.isArray(cols) || cols.length === 0) continue;

      // 比对人工确认行，使其能作为归并目标。
      const others = db.prepare(
        "SELECT industry_key, display_columns FROM industry_configs WHERE industry_key != ?"
      ).all(cfg.industry_key) as any[];

      for (const other of others) {
        let otherCols: InferredField[];
        try { otherCols = JSON.parse(other.display_columns || '[]'); } catch { continue; }
        if (!Array.isArray(otherCols) || otherCols.length === 0) continue;

        const keysA = cols.slice(0, MATCH_TOP_N).map((c: any) => c.key);
        const keysB = otherCols.slice(0, MATCH_TOP_N).map((c: any) => c.key);
        const intersection = keysA.filter(k => keysB.includes(k)).length;
        const union = new Set([...keysA, ...keysB]).size;
        const score = union > 0 ? intersection / union : 0;

        if (score >= INDUSTRY_MATCH_THRESHOLD) {
          // 删除重叠度高的那个（保留先创建的 / display_name 更通用的）
          db.prepare('DELETE FROM industry_configs WHERE industry_key = ?').run(cfg.industry_key);
          deleted.push(cfg.industry_key);
          console.log(`[industryConfig] 清理孤儿配置「${cfg.industry_key}」（与「${other.industry_key}」重叠 ${Math.round(score * 100)}%）`);
          break; // 只删一次，进入下一个 cfg
        }
      }

      // 零重叠规则：与所有其他配置的 Top-N 字段均无重叠，且库中已有其他配置，
      // 视为遗留的完全孤立行，直接删除。
      if (!deleted.includes(cfg.industry_key) && others.length > 0) {
        const keysA = cols.slice(0, MATCH_TOP_N).map((c: any) => c.key);
        let maxScore = 0;
        for (const other of others) {
          let oCols: InferredField[];
          try { oCols = JSON.parse(other.display_columns || '[]'); } catch { continue; }
          if (!Array.isArray(oCols) || oCols.length === 0) continue;
          const keysB = oCols.slice(0, MATCH_TOP_N).map((c: any) => c.key);
          const inter = keysA.filter(k => keysB.includes(k)).length;
          const uni = new Set([...keysA, ...keysB]).size;
          maxScore = Math.max(maxScore, uni > 0 ? inter / uni : 0);
        }
        if (maxScore === 0 && (db.prepare('SELECT COUNT(*) as cnt FROM industry_configs').get() as any).cnt > 1) {
          db.prepare('DELETE FROM industry_configs WHERE industry_key = ?').run(cfg.industry_key);
          deleted.push(cfg.industry_key);
          console.log(`[industryConfig] 清理零重叠孤儿「${cfg.industry_key}」（与所有其他配置无共同字段，旧 per-brand 遗留）`);
        }
      }
    }
  } catch (e) {
    console.error('[industryConfig] cleanupOrphanConfigs 失败', e);
  }
  return deleted;
}
