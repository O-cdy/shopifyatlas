/**
 * SchemaInference.ts — 通用行业字段启发式推断引擎（G2 核心）
 *
 * 消费 G1 充盈的 `specs` JSON（options / metafields / spec_table / variant_opts），
 * 跨产品样本聚合，识别「参数 title」并推断类型/单位/枚举/置信度，
 * 输出可落库为 industry_configs 行的 InferredIndustry。
 *
 * 纯函数：无 DB、无网络 —— 可被 Vitest / verify 脚本独立测试（通用性证明）。
 */

export type FieldType = 'number' | 'enum' | 'text' | 'boolean';
export type FieldSource = 'options' | 'metafields' | 'spec_table' | 'variant_opts' | 'flat';

export interface InferredField {
  key: string;            // 规范化键，如 "capacity_kwh" / "Color"
  label: string;          // 展示名（原 title 或美化）
  source: FieldSource;     // 最高优先级的来源
  type: FieldType;
  unit?: string;          // 数值单位（kWh/W/kg/months...）
  enumOptions?: string[]; // 枚举候选值（按出现频次降序，截断至 30）
  frequency: number;      // 含该字段的产品数
  sampleSize: number;     // 样本总数
  confidence: number;     // 0-1 启发式置信度
}

export interface InferredIndustry {
  industryKey: string;       // 由域名根推导，如 "ankersolix"
  displayName: string;       // 用户可改名
  fields: InferredField[];
  categories: string[];       // 来自 product_type/tags 去重
  sampleSize: number;
}

/** 单产品的 specs 载体（兼容 DB 行 / 爬取产物） */
export interface SpecsCarrier {
  specs?: {
    options?: string[];
    metafields?: Record<string, any>;
    spec_table?: Record<string, any>;
    variant_opts?: Record<string, any>;
    product_type?: string;
    tags?: string[] | string;
  };
  category?: string;
  sub_category?: string;
  product_type?: string;
  tags?: string[] | string;
}

export interface InferOptions {
  /** 枚举候选值最大数（默认 30） */
  maxEnumOptions?: number;
  /** 枚举判定：不同值数 ≤ 此阈值才视为枚举（默认 20） */
  enumCardinality?: number;
  /** 最小覆盖率：字段出现产品数 / 样本 ≥ 此值才纳入（默认 0） */
  minCoverage?: number;
  /** 数值单位正则（可覆盖默认单位集） */
  unitPattern?: RegExp;
}

const DEFAULT_UNIT = /^(-?\d+\.?\d*)\s*(kWh|Wh|kW|W|kg|g|mg|cm|mm|m|ml|L|inch|"|lb|oz|months?|years?|°C|°F|mAh|Ah|V|Hz|rpm|MP|px|cm²|m²)$/i;
const BOOL_VALUES = new Set(['true', 'false', 'yes', 'no', 'y', 'n', '0', '1']);

const slugify = (s: string): string =>
  String(s).trim().toLowerCase()
    .replace(/[()【】[\]]/g, ' ')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');

const prettify = (s: string): string =>
  String(s).trim()
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();

/** 从 label 或值中探测单位 */
function detectUnit(label: string, value: string, custom?: RegExp): string | undefined {
  const re = custom || DEFAULT_UNIT;
  const m = value.match(re);
  if (m && m[2]) return m[2].toLowerCase();
  // label 后缀单位，如 "Capacity (kWh)"
  const lm = label.match(/\(([^()]+)\)/i);
  if (lm && /(kWh|Wh|W|kW|kg|g|cm|mm|ml|L|inch|lb|months?|years?|V|Ah|mAh)/i.test(lm[1])) {
    return lm[1].toLowerCase();
  }
  return undefined;
}

interface CandAccum {
  key: string;
  label: string;
  sources: Set<FieldSource>;
  values: string[];       // 跨样本收集的原始值
  products: Set<number>; // 含该字段的产品索引
}

/**
 * 主入口：从产品样本推断行业字段配置。
 * @param products 产品样本（specs 由 G1 充盈）
 * @param industryKey 行业键（通常由站点域名根推导）
 * @param displayName 展示名（用户可覆盖）
 */
export function inferSchema(
  products: SpecsCarrier[],
  industryKey: string,
  displayName?: string,
  opts: InferOptions = {},
): InferredIndustry {
  const maxEnum = opts.maxEnumOptions ?? 30;
  const enumCard = opts.enumCardinality ?? 20;
  const minCov = opts.minCoverage ?? 0;
  const unitRe = opts.unitPattern;

  const cands = new Map<string, CandAccum>();
  const categories = new Map<string, Set<number>>();
  const n = products.length;

  const touchCand = (rawKey: string, label: string, source: FieldSource, value: any, idx: number) => {
    if (!rawKey || typeof rawKey !== 'string') return;
    const key = slugify(rawKey);
    if (!key) return;
    let c = cands.get(key);
    if (!c) {
      c = { key, label: label || prettify(rawKey), sources: new Set(), values: [], products: new Set() };
      cands.set(key, c);
    }
    c.sources.add(source);
    c.products.add(idx);
    if (value != null && String(value).trim()) c.values.push(String(value).trim());
    // 以最权威来源命名：options > metafields > spec_table > variant_opts
    if (source === 'options' && label) c.label = label;
  };

  products.forEach((p, idx) => {
    const sp = p.specs || {};
    // 1) options[]：Shopify 选项声明，最权威（label=选项名）
    (Array.isArray(sp.options) ? sp.options : []).forEach((o) => {
      touchCand(String(o), String(o), 'options', undefined, idx);
    });
    // 2) metafields：结构化键值
    if (sp.metafields && typeof sp.metafields === 'object') {
      for (const [k, v] of Object.entries(sp.metafields)) {
        if (v != null) touchCand(k, prettify(k), 'metafields', v, idx);
      }
    }
    // 3) spec_table：描述挖出的 label:value
    if (sp.spec_table && typeof sp.spec_table === 'object') {
      for (const [k, v] of Object.entries(sp.spec_table)) {
        if (v != null) touchCand(k, prettify(k), 'spec_table', v, idx);
      }
    }
    // 4) variant_opts：变体选项名 → 值数组
    if (sp.variant_opts && typeof sp.variant_opts === 'object') {
      for (const [k, vals] of Object.entries(sp.variant_opts)) {
        const arr = Array.isArray(vals) ? vals : [vals];
        touchCand(k, prettify(k), 'variant_opts', undefined, idx);
        arr.filter((x: any) => x != null).forEach((v) => touchCand(k, prettify(k), 'variant_opts', v, idx));
      }
    }
    // 5) 扁平顶层键兜底（F1/#348）：当上述 4 个结构化源均无数据时，
    //     将 specs 的其他扁平键（如 product_type / tags / capacity_kwh 等）也作为字段候选。
    //     这确保仅有 Shopify 原始字段（options 缺失）的站点也能推断出有意义的字段集。
    const legacyKeys = new Set(['options', 'metafields', 'spec_table', 'variant_opts']);
    for (const [k, v] of Object.entries(sp)) {
      if (legacyKeys.has(k)) continue;
      if (v == null) continue;
      if (typeof v === 'object' && Object.keys(v).length === 0) continue;
      if (Array.isArray(v) && (v as any[]).length === 0) continue;
      // product_type / tags 已在下方归入 categories，此处仍注册为字段候选
      // （调用方可在 fields 输出中按需过滤）
      touchCand(k, prettify(k), 'flat', v, idx);
    }
    // 品类候选：product_type / tags（非字段）
    const pt = sp.product_type || p.product_type;
    if (pt) (categories.get(pt) ?? categories.set(pt, new Set()).get(pt)!).add(idx);
    const tagsRaw = sp.tags || p.tags;
    const tagsArr = Array.isArray(tagsRaw) ? tagsRaw : (typeof tagsRaw === 'string' ? tagsRaw.split(',') : []);
    tagsArr.map((t: any) => String(t).trim()).filter(Boolean).forEach((t) => {
      (categories.get(t) ?? categories.set(t, new Set()).get(t)!).add(idx);
    });
  });

  const sourceRank: FieldSource[] = ['options', 'metafields', 'spec_table', 'variant_opts', 'flat'];
  const bestSource = (s: Set<FieldSource>): FieldSource =>
    sourceRank.find((r) => s.has(r)) || 'flat';

  const fields: InferredField[] = [];
  for (const c of cands.values()) {
    const freq = c.products.size;
    const coverage = n > 0 ? freq / n : 0;
    if (coverage < minCov) continue;

    const values = c.values;
    const distinct = [...new Set(values)];
    const source = bestSource(c.sources);

    // 类型推断
    let type: FieldType = 'text';
    let unit: string | undefined;
    let enumOptions: string[] | undefined;

    const numericVals = values.filter((v) => DEFAULT_UNIT.test(v) || /^-?\d+\.?\d*$/.test(v.trim()));
    const boolVals = distinct.filter((v) => BOOL_VALUES.has(v.toLowerCase()));
    const nonEmpty = values.filter((v) => v && v.trim());

    if (nonEmpty.length > 0 && boolVals.length === distinct.length && distinct.length <= 2) {
      type = 'boolean';
    } else if (nonEmpty.length > 0 && (numericVals.length === nonEmpty.length)) {
      type = 'number';
      // 取首个命中单位的
      const u = detectUnit(c.label, nonEmpty.find((v) => DEFAULT_UNIT.test(v)) || '', unitRe);
      unit = u;
    } else if (distinct.length > 0 && distinct.length <= enumCard && coverage >= 0.3) {
      type = 'enum';
      enumOptions = distinct
        .sort((a, b) => values.filter((v) => v === b).length - values.filter((v) => v === a).length)
        .slice(0, maxEnum);
    } else {
      type = 'text';
    }

    // 置信度：覆盖率 × 类型清晰度 × 来源权威
    let conf = coverage;
    if (type === 'number') conf = Math.min(1, coverage * 1.1);
    else if (type === 'enum') conf = Math.min(1, coverage * (distinct.length >= 2 ? 1.0 : 0.7));
    else if (type === 'boolean') conf = Math.min(1, coverage * 1.05);
    else conf = coverage * 0.8; // text 最不确定
    if (source === 'options') conf = Math.min(1, conf * 1.05); // 选项声明最权威
    conf = Math.max(0, Math.min(0.98, conf));

    fields.push({
      key: c.key,
      label: c.label,
      source,
      type,
      unit,
      enumOptions,
      frequency: freq,
      sampleSize: n,
      confidence: Number(conf.toFixed(2)),
    });
  }

  // 按置信度降序，次按覆盖率
  fields.sort((a, b) => b.confidence - a.confidence || b.frequency - a.frequency);

  // 品类：出现 ≥ 2 次或覆盖率 ≥ 20%
  const catList = [...categories.entries()]
    .filter(([, set]) => set.size >= 2 || (n > 0 && set.size / n >= 0.2))
    .map(([k]) => k)
    .slice(0, 50);

  return {
    industryKey,
    displayName: displayName || prettify(industryKey),
    fields,
    categories: catList,
    sampleSize: n,
  };
}
