/**
 * site_extract_strategy 缓存读写 + 重探判定
 * ------------------------------------------------
 * 按 site 维度（brand_sites.id）缓存「通用 HTML 抽取」的框架识别结果与策略。
 * 任何禁用 /products.json 的站点都受益，而非 Anker 写死。
 *
 * 占位符走 utils/sql.ts buildInsert（R15 物理对齐，杜绝 ? 错位）。
 * 重探判定依据：未探测 / 标记失败(ok=0) / 字段缺失率超阈 / 超过缓存 TTL。
 */
import { getDb } from '../db.js';
import { buildInsert } from '../../utils/sql.js';

export type Framework = 'next' | 'nuxt' | 'jsonld' | 'html' | 'unknown';

/**
 * 功能总开关（env 门控，默认 off → 不触发任何新链路，行为与原版逐字节一致）。
 * 落地策略：加法式 + 默认 off 起步，待 fixture 单测 + 授权后再开。
 * 读取 process.env 不受 R13 约束（R13 仅约束 .env 写入路径）。
 */
export const HTML_FALLBACK_ENABLED = process.env.HTML_FALLBACK_ENABLED === 'true';

/** 由站点 URL 反查 brand_sites.id（缓存以 site_id 维度） */
export function getSiteIdByUrl(siteUrl: string): number | null {
  const row = getDb()
    .prepare('SELECT id FROM brand_sites WHERE site_url = ?')
    .get(siteUrl) as { id: number } | undefined;
  return row ? row.id : null;
}

export interface SiteExtractStrategy {
  site_id: number;
  framework: Framework;
  strategy_json: string | null;
  last_probed_at: number | null;
  ok: 0 | 1;
  miss_rate: number;
  notes: string | null;
}

const COLS: string[] = ['site_id', 'framework', 'strategy_json', 'last_probed_at', 'ok', 'miss_rate', 'notes'];

// 幂等 upsert：site_id 为 PK，冲突时以 excluded 列覆盖（不动 site_id 本身）。
const UPSERT_SQL =
  `${buildInsert('site_extract_strategy', COLS)} ` +
  `ON CONFLICT(site_id) DO UPDATE SET ` +
  COLS.filter((c) => c !== 'site_id')
    .map((c) => `${c} = excluded.${c}`)
    .join(', ');

// 重探阈值（§4 miss_rate 漂移告警 / §0 持续发现）
export const REPROBE_MISS_RATE_THRESHOLD = 0.5; // 缺失率 ≥ 50% 触发重探
export const REPROBE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 策略缓存 7 天

export function getStrategy(siteId: number): SiteExtractStrategy | null {
  return (
    getDb()
      .prepare('SELECT * FROM site_extract_strategy WHERE site_id = ?')
      .get(siteId) as SiteExtractStrategy | null
  );
}

export function upsertStrategy(s: SiteExtractStrategy): void {
  getDb()
    .prepare(UPSERT_SQL)
    .run(s.site_id, s.framework, s.strategy_json, s.last_probed_at, s.ok, s.miss_rate, s.notes);
}

/** 记录一次成功的探测结果（ok=1，刷新 last_probed_at） */
export function saveProbeResult(opts: {
  siteId: number;
  framework: Framework;
  strategyJson: string | null;
  missRate?: number;
  notes?: string | null;
  now?: number;
}): void {
  upsertStrategy({
    site_id: opts.siteId,
    framework: opts.framework,
    strategy_json: opts.strategyJson,
    last_probed_at: opts.now ?? Date.now(),
    ok: 1,
    miss_rate: opts.missRate ?? 0,
    notes: opts.notes ?? null,
  });
}

/** 标记某 site 抽取失败，需重探（ok=0） */
export function markFailed(opts: { siteId: number; notes?: string | null; now?: number }): void {
  const existing = getStrategy(opts.siteId);
  upsertStrategy({
    site_id: opts.siteId,
    framework: existing?.framework ?? 'unknown',
    strategy_json: existing?.strategy_json ?? null,
    last_probed_at: opts.now ?? Date.now(),
    ok: 0,
    miss_rate: existing?.miss_rate ?? 1,
    notes: opts.notes ?? 'probe failed',
  });
}

/**
 * 重探判定：未探测 / 标记失败 / 缺失率超阈 / 超过 TTL 任一命中即需重探。
 * 由 autoProbe 在探测前调用，命中才重新跑框架识别，避免每次抓取都重探。
 */
export function shouldReprobe(strategy: SiteExtractStrategy | null, now: number = Date.now()): boolean {
  if (!strategy) return true;
  if (strategy.ok === 0) return true;
  if ((strategy.miss_rate ?? 0) >= REPROBE_MISS_RATE_THRESHOLD) return true;
  if (strategy.last_probed_at == null) return true;
  if (now - strategy.last_probed_at > REPROBE_TTL_MS) return true;
  return false;
}
