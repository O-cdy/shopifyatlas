/**
 * P1（#634）：站点注册表健康探针
 * --------------------------------------------------
 * 周期性探测各活跃站点的 /products.json：
 *   - 301/302/404/410 → 死链（health_status='dead'）
 *   - 200 + JSON      → 健康（health_status='ok'）
 *   - 其他（429/超时/CF 挑战页）→ 不判死（health_status='unknown'），避免限流误杀
 *
 * 仅设置信号，不自动停用站点（人工停用仍保留）。resolveSite 据此让死链排最后，
 * 根治「is_primary 死链被选中 → 整品牌 0 产品」的旧坑。
 */
import { getDb } from '../database/db.js';

export interface SiteHealthResult {
  checked: number;
  ok: number;
  dead: number;
  unknown: number;
}

export async function runSiteHealthProbe(): Promise<SiteHealthResult> {
  const db = getDb();
  const sites = db.prepare("SELECT id, site_url FROM brand_sites WHERE is_active = 1").all() as Array<{ id: number; site_url: string }>;
  const result: SiteHealthResult = { checked: 0, ok: 0, dead: 0, unknown: 0 };

  for (const s of sites) {
    const url = (s.site_url || '').replace(/\/$/, '') + '/products.json';
    let status = 'unknown';
    try {
      const resp = await fetch(url, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      });
      const code = resp.status;
      const ct = resp.headers.get('content-type') || '';
      if (code === 301 || code === 302 || code === 404 || code === 410) status = 'dead';
      else if (resp.ok && ct.includes('json')) status = 'ok';
      else status = 'unknown';
    } catch {
      status = 'unknown';
    }
    db.prepare(
      "UPDATE brand_sites SET health_status = ?, last_health_check_at = datetime('now') WHERE id = ?"
    ).run(status, s.id);
    result.checked++;
    if (status === 'ok') result.ok++;
    else if (status === 'dead') result.dead++;
    else result.unknown++;
    await new Promise((r) => setTimeout(r, 400)); // 礼貌间隔，避免触发限流
  }
  return result;
}
