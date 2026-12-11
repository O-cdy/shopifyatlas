/**
 * 修复「handle/MPN 被当成 source_product_id」的历史脏行（P0 残留 · 根因级修复）
 *
 * 背景：
 *   ProductParser 的 HTML/LD-JSON 回退路径（productParser.ts:430,435,436）把
 *   ldMpn / handleFromUrl 写进 source_product_id。该字段语义上是 Shopify 数字 ID，
 *   于是 dedup_key 落成 `P:canvas-bag`，与真 ID 的 `P:9610080911690` 不在同一命名空间
 *   → UNIQUE(brand_id, dedup_key) 形同虚设 → 同一商品并存两行。
 *   实测：Anker 941 条脏行 100% 是已有真 ID 行的重复副本（另 Bluetti 3 条）。
 *
 * 处置（逐条按实测结果分类，禁止一刀切删除）：
 *   MERGE      解析到真 ID 且真 ID 行已存在 → 子记录(变体/价格历史/博客)迁移到真行后删脏行
 *   ENRICH     解析到真 ID 但真 ID 行不存在 → 原地补全 ID 与 dedup_key
 *   DEACTIVATE 所有候选 host 均 404（确证下架）→ spid 置 NULL、dedup_key 归一 H:<handle>、is_active=0
 *   SKIP       被反爬拦截/网络异常/命名空间碰撞 → 原样保留，绝不自作主张判死
 *
 * 用法：
 *   node scripts/repair_handle_as_spid.mjs --limit=20          # 试跑（默认 dry-run）
 *   node scripts/repair_handle_as_spid.mjs                     # 全量 dry-run
 *   node scripts/repair_handle_as_spid.mjs --apply             # 真写（单事务）
 *   node scripts/repair_handle_as_spid.mjs --apply --no-net    # 复用缓存不联网
 */
import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';

const ROOT = process.cwd();
const DB_PATH = path.join(ROOT, 'data/db/intelligence.db');
const CACHE_PATH = path.join(ROOT, 'data/db/.spid_resolve_cache.json');
const REPORT_PATH = path.join(ROOT, 'repair_handle_as_spid.report.json');

const argv = process.argv.slice(2);
const APPLY = argv.includes('--apply');
const NO_NET = argv.includes('--no-net');
const LIMIT = Number((argv.find((a) => a.startsWith('--limit=')) || '').split('=')[1] || 0) || 0;
const CONCURRENCY = 6;
const HOST_DELAY_MS = 200;

/** Shopify 数字产品 ID：6 位以上纯数字。handle / MPN 均不满足。 */
const NUMERIC_ID = /^\d{6,}$/;
const isNumericId = (v) => typeof v === 'string' && NUMERIC_ID.test(v.trim());

const UA = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Accept: 'application/json,text/javascript,*/*',
};

const db = new Database(DB_PATH);
db.pragma('busy_timeout = 15000');

/* ---------------- 1) 读取脏行 ---------------- */
const dirtyRows = db
  .prepare(
    // ⚠️ price 必须一并取出：置信度闸门要用脏行价格算偏离度。漏选会让 dirtyPrice 恒为 0、
    // priceDelta 恒为 100%，把绝大多数正常对误判为低置信（曾因此误杀 61 条）。
    `SELECT p.id, p.brand_id, p.name, p.region, p.price, p.currency, p.source_product_id, p.source_handle, p.url, p.is_active
       FROM products p
      WHERE p.source_product_id IS NOT NULL
        AND p.source_handle IS NOT NULL
        AND p.source_handle <> ''
      ORDER BY p.brand_id, p.id`
  )
  .all()
  .filter((r) => !isNumericId(r.source_product_id));

const targets = LIMIT ? dirtyRows.slice(0, LIMIT) : dirtyRows;
console.log(`[plan] 非数字 source_product_id 行：${dirtyRows.length}，本次处理 ${targets.length}`);

/* ---------------- 2) handle → 真 ID 解析 ----------------
 * ⚠️ 关键教训（实测）：候选 host 不能只取前几个。Anker 实测 12 条「前 4 站全 404」
 *    的 handle 中有 7 条在 de/fr/nl 站仍在线；且不同区域站是独立 Shopify 店铺，
 *    ID 空间不同（de 14 位 / nl 13 位）。故：① 用全站候选；② 记录命中站的 region，
 *    仅当与脏行 region 一致才认定同一商品（防跨区域错并、防混币种污染价格序列）。
 */
const siteHosts = {};
for (const s of db.prepare('SELECT brand_id, site_url, region FROM brand_sites').all()) {
  try {
    const h = new URL(s.site_url).host;
    (siteHosts[s.brand_id] ||= []);
    if (!siteHosts[s.brand_id].some((x) => x.host === h)) {
      siteHosts[s.brand_id].push({ host: h, region: s.region });
    }
  } catch {}
}

let cache = {};
if (fs.existsSync(CACHE_PATH)) {
  try {
    cache = JSON.parse(fs.readFileSync(CACHE_PATH, 'utf8'));
  } catch {
    cache = {};
  }
}

/** 候选 host 顺序：行自身 url 的 host → 同 region 的站点 → 其余站点（全站，不截断） */
const hostCandidates = (row) => {
  const list = [];
  const seen = new Set();
  const push = (h, region) => {
    if (!h || seen.has(h)) return;
    seen.add(h);
    list.push({ host: h, region });
  };
  try {
    push(new URL(row.url).host, row.region);
  } catch {}
  const all = siteHosts[row.brand_id] || [];
  for (const s of all) if (s.region && s.region === row.region) push(s.host, s.region);
  for (const s of all) push(s.host, s.region);
  return list;
};

async function resolveOne(row) {
  const key = `${row.brand_id}:${row.source_handle}`;
  if (cache[key] && cache[key].v === 2) return cache[key];
  if (NO_NET) return { status: 'skipped' };

  let sawBlock = false;
  for (const { host, region } of hostCandidates(row)) {
    let res;
    try {
      res = await fetch(`https://${host}/products/${row.source_handle}.js`, { headers: UA });
    } catch {
      sawBlock = true;
      await new Promise((s) => setTimeout(s, HOST_DELAY_MS));
      continue;
    }
    if (res.status === 200) {
      try {
        const j = await res.json();
        const rawId = j && (j.id ?? j.product?.id);
        if (rawId != null && isNumericId(String(rawId))) {
          return (cache[key] = { v: 2, status: 'resolved', spid: String(rawId), host, hostRegion: region });
        }
      } catch {
        /* 非 JSON：换 host */
      }
      sawBlock = true;
    } else if (res.status === 404) {
      await new Promise((s) => setTimeout(s, HOST_DELAY_MS));
      continue;
    } else {
      sawBlock = true; // 403/429/5xx：反爬或站点异常，不可判死
      break;
    }
    await new Promise((s) => setTimeout(s, HOST_DELAY_MS));
  }
  // 全站均 404 → 确证下架；出现任何拦截/异常 → 存疑，保留待人工
  return (cache[key] = { v: 2, status: sawBlock ? 'blocked' : 'notfound' });
}

async function pool(items, worker, n) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (i < items.length) {
        const idx = i++;
        out[idx] = await worker(items[idx]);
      }
    })
  );
  return out;
}

const t0 = Date.now();
const resolved = await pool(targets, resolveOne, CONCURRENCY);
console.log(`[resolve] 用时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);
fs.writeFileSync(CACHE_PATH, JSON.stringify(cache, null, 0));

/* ---------------- 3) 分类 ---------------- */
const findByDedup = db.prepare('SELECT id FROM products WHERE brand_id=? AND dedup_key=?');
const findBySpid = db.prepare('SELECT id FROM products WHERE brand_id=? AND source_product_id=?');

const plan = { merge: [], enrich: [], deactivate: [], normalize: [], skip: [], collide: [] };
/** 合并候选：收集完整后统一过闸门（闸门需要簇级信息，无法在单条循环内判定） */
const mergeCandidates = [];

/** 目标 dedup_key 是否已被别的行占用（用于归一前的碰撞检查） */
const dedupClash = (brandId, key, selfRowId) => {
  const hit = findByDedup.get(brandId, key);
  return hit && hit.id !== selfRowId ? hit.id : null;
};

/* ---------------- 3.0 合并置信度闸门 ----------------
 * 判据不是拍脑袋定的，全部来自对 437 组候选对的实测：
 *
 *  ① 市场闸门：脏行 URL 带 /au/ /ca/ /uk/ /nl/ … 市场前缀，而真行不带 → 内容取自区域店
 *     页面（币种与定价体系完全不同）。实测 7 条，价格偏离 10%~165%（如 row621 加拿大站
 *     4099 vs 美国站 1548.99）。并进去等于往美元价格序列里塞加元数据。
 *
 *  ② 歧义簇闸门：若 ≥2 条脏行的 (名称, 价格) 完全相同却解析到 ≥2 个不同的真行，说明这个
 *     「名称+价格」不具区分度 —— 典型是 DOM 抓取把通用页的标题与价格套到了多个捆绑包变体上。
 *     实测最严重的是 E10：6 条不同 handle 的脏行都叫「E10 Whole-Home Backup」@4299，
 *     却分别指向 6599/6299/4599/5799/14098 五个不同配置。若合并，4299 会同时注入
 *     5 个真商品的价格序列。故簇内要求更严：名称覆盖 ≥0.8 且价格偏离 ≤15%。
 *
 *  ③ 兜底：非歧义簇内，名称覆盖 <0.34 且价格偏离 >35% → 判为异商品。
 *
 * 被闸门拦下的行不是丢弃，而是降级为 normalize（把 handle 清出 P: 通道、恢复不变式），
 * 数据原样保留不动，后续可人工复核。宁可留下可查的重复行，也不制造静默的价格污染。
 */
const MARKETS = ['au', 'ca', 'uk', 'de', 'fr', 'nl', 'it', 'eu', 'jp'];
/** URL 首段路径若命中已知市场前缀，说明内容是该区域店的页面 */
const marketOf = (u) => {
  try {
    const seg = (new URL(u).pathname.split('/').filter(Boolean)[0] || '').toLowerCase();
    return MARKETS.includes(seg) ? seg : '';
  } catch {
    return '';
  }
};

const NAME_STOP = new Set([
  'the', 'a', 'an', 'and', 'or', 'with', 'for', 'of', 'to', 'in', 'on', 'by', 'de', 'la',
]);
/** 名称词元化：先解 &amp; 等实体，再按非字母数字切词、去停用词与单字符 */
const nameTokens = (s) =>
  (s || '')
    .toLowerCase()
    .replace(/&amp;/g, '&')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t && t.length > 1 && !NAME_STOP.has(t));

const rowById = db.prepare('SELECT id, name, price, url, brand_id, source_handle FROM products WHERE id=?');

/**
 * 计算一对（脏行 → 真行）的相似度指标。
 * covReal = |A∩B| / |B_real|：真行的名称有多大比例被脏行解释。
 *   用「覆盖真行」而不是「被真行覆盖」，是因为脏行名称常是通用短标题（E10 系列），
 *   用反向指标会被判成满分 —— 那正是要拦的情况。
 */
const similarity = (dirtyRow, realRow) => {
  const A = new Set(nameTokens(dirtyRow.name));
  const B = new Set(nameTokens(realRow.name));
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  const covReal = B.size ? inter / B.size : 1;
  const realPrice = Number(realRow.price) || 0;
  const dirtyPrice = Number(dirtyRow.price) || 0;
  const priceDelta = realPrice > 0 ? Math.abs(dirtyPrice - realPrice) / realPrice : 0;
  return {
    covReal: Number(covReal.toFixed(3)),
    priceDelta: Number(priceDelta.toFixed(3)),
    dirtyPrice,
    realPrice,
  };
};

/** 目标 dedup_key 归一到 H:<handle> 前的碰撞检查 + 记录降级原因 */
const downgrade = (plan, rowId, rec, reason) => {
  const row = rowById.get(rowId);
  const clash = dedupClash(row.brand_id, `H:${row.source_handle ?? rec.handle}`, rowId);
  rec.action = clash ? 'collide' : 'normalize';
  rec.reason = reason;
  if (clash) rec.clashRowId = clash;
  (clash ? plan.collide : plan.normalize).push(rec);
};

targets.forEach((row, i) => {
  const r = resolved[i] || { status: 'skipped' };
  // 注意：row.id 是 products 主键，r.spid 是解析出的 Shopify ID，二者不可混用
  const rec = {
    rowId: row.id,
    brand_id: row.brand_id,
    name: row.name,
    region: row.region,
    handle: row.source_handle,
    ...r,
  };

  if (r.status === 'resolved') {
    // 区域闸门：命中站的 region 必须与脏行 region 一致，否则属跨店铺，禁止合并
    // （实测 125/542 曾跨区：把 US 脏行并进 UK 行，会污染 UK 行的币种与价格序列）
    const sameRegion = !row.region || !r.hostRegion || row.region === r.hostRegion;
    if (!sameRegion) {
      const clash = dedupClash(row.brand_id, `H:${row.source_handle}`, row.id);
      rec.action = clash ? 'collide' : 'normalize';
      rec.reason = `cross-region(host=${r.hostRegion} row=${row.region})`;
      (clash ? plan.collide : plan.normalize).push(rec);
      if (clash) rec.clashRowId = clash;
      return;
    }
    const byDedup = findByDedup.get(row.brand_id, `P:${r.spid}`);
    const bySpid = byDedup ? null : findBySpid.get(row.brand_id, r.spid);
    const real = byDedup || bySpid;
    // 库内尚无此真 ID 行 → 原地补全（此前误并入 skip，致 Bluetti 等无法修复）
    if (!real) {
      rec.action = 'enrich';
      plan.enrich.push(rec);
      return;
    }
    // 真 ID 行就是自己 → 无需处理
    if (real.id === row.id) {
      rec.action = 'self';
      plan.skip.push(rec);
      return;
    }
    // 先只收集候选与相似度指标；是否真合并由 3.1 的统一闸门决定
    // （闸门需要「同名同价映射到几个不同真行」这类簇级信息，单条循环内拿不到）
    rec.realRowId = real.id;
    rec.action = 'merge';
    Object.assign(rec, similarity(row, rowById.get(real.id)));
    mergeCandidates.push(rec);
    return;
  }

  if (r.status === 'notfound') {
    // 全站 404 → 确证下架：归一到 H:<handle> 并停用（碰撞则只归一、不停用）
    const clash = dedupClash(row.brand_id, `H:${row.source_handle}`, row.id);
    if (clash) {
      rec.action = 'collide';
      rec.clashRowId = clash;
      plan.collide.push(rec);
      return;
    }
    rec.action = 'deactivate';
    plan.deactivate.push(rec);
    return;
  }

  // blocked / skipped：无法判定。仍把 spid 清出 P: 命名空间（保证不变式），但不动 is_active。
  const clash = dedupClash(row.brand_id, `H:${row.source_handle}`, row.id);
  if (clash) {
    rec.action = 'collide';
    rec.clashRowId = clash;
    plan.collide.push(rec);
    return;
  }
  rec.action = 'normalize';
  rec.reason = r.status;
  plan.normalize.push(rec);
});

/* ---------------- 3.1 统一闸门：候选 → merge / normalize ---------------- */
/** (品牌, 脏行名称, 脏行价格) 相同的签名 → 命中的不同真行集合。用于识别「不具区分度」的通用页数据 */
const sigClusters = new Map();
for (const rec of mergeCandidates) {
  const sig = `${rec.brand_id}|${(rec.name || '').trim().toLowerCase()}|${rec.dirtyPrice}`;
  if (!sigClusters.has(sig)) sigClusters.set(sig, new Set());
  sigClusters.get(sig).add(rec.realRowId);
}

/** 单对判定：返回 { ok, why } —— why 写进报告，便于事后复核每一条被拦下的原因 */
const mergeConfidence = (rec) => {
  const dirty = rowById.get(rec.rowId);
  const real = rowById.get(rec.realRowId);

  // ① 市场闸门：脏行内容取自另一区域店的页面（币种/定价体系不同），禁止并入
  const dm = marketOf(dirty.url);
  const rm = marketOf(real.url);
  if (dm && dm !== rm) {
    return { ok: false, why: `market-mismatch(dirty=/${dm}/ real=/${rm || 'us'}/)` };
  }

  // ② 歧义簇闸门：同一「名称+价格」指向多个不同真行 → 该组合不具区分度，按更严阈值收口
  const sig = `${rec.brand_id}|${(rec.name || '').trim().toLowerCase()}|${rec.dirtyPrice}`;
  const reals = sigClusters.get(sig) || new Set([rec.realRowId]);
  if (reals.size > 1) {
    if (rec.covReal < 0.8 || rec.priceDelta > 0.15) {
      return {
        ok: false,
        why: `ambiguous(cov=${rec.covReal} dp=${(rec.priceDelta * 100).toFixed(0)}% reals=${reals.size})`,
      };
    }
  }

  // ③ 兜底：名称与价格双双大幅背离
  if (rec.covReal < 0.34 && rec.priceDelta > 0.35) {
    return {
      ok: false,
      why: `divergent(cov=${rec.covReal} dp=${(rec.priceDelta * 100).toFixed(0)}%)`,
    };
  }

  return { ok: true, why: 'ok' };
};

for (const rec of mergeCandidates) {
  const conf = mergeConfidence(rec);
  if (conf.ok) {
    rec.confidence = conf;
    plan.merge.push(rec);
  } else {
    downgrade(plan, rec.rowId, rec, `low-confidence: ${conf.why}`);
  }
}

console.log(
  `[plan] merge=${plan.merge.length} enrich=${plan.enrich.length} deactivate=${plan.deactivate.length} ` +
    `normalize=${plan.normalize.length} skip=${plan.skip.length} collide=${plan.collide.length}`
);

/* ---------------- 4) 执行（单事务） ---------------- */
const stats = {
  merged: 0,
  variantsMoved: 0,
  variantsDropped: 0,
  vphMoved: 0,
  vphDroppedInvalid: 0,
  priceHistMoved: 0,
  priceHistDropped: 0,
  priceHistDroppedInvalid: 0,
  blogsMoved: 0,
  productsDeleted: 0,
  enriched: 0,
  deactivated: 0,
  normalized: 0,
};

const apply = db.transaction(() => {
  const variantsOf = db.prepare('SELECT * FROM product_variants WHERE product_id=?');
  // 与 UNIQUE 索引 idx_pv_unique(product_id, COALESCE(source_variant_id, sku, title)) 同语义：
  // SQL COALESCE 只跳过 NULL，空串 '' 不跳过 —— 故此处不能用 JS 的 ||（会把 '' 当假值）
  const variantKeyOf = (v) =>
    v.source_variant_id != null ? v.source_variant_id : v.sku != null ? v.sku : v.title;
  const findVariantByKey = db.prepare(
    `SELECT id FROM product_variants WHERE product_id=? AND COALESCE(source_variant_id, sku, title) IS ?`
  );
  const moveVariant = db.prepare(
    `UPDATE product_variants SET product_id=?, source_product_id=?, updated_at=datetime('now') WHERE id=?`
  );
  const delVariant = db.prepare('DELETE FROM product_variants WHERE id=?');
  const vphOf = db.prepare('SELECT * FROM variant_price_history WHERE variant_id=?');
  const vphDupOf = db.prepare(
    'SELECT id FROM variant_price_history WHERE variant_id=? AND price IS ? AND crawled_at IS ?'
  );
  const moveVphRow = db.prepare('UPDATE variant_price_history SET product_id=?, variant_id=? WHERE id=?');
  const delVphRow = db.prepare('DELETE FROM variant_price_history WHERE id=?');
  const delVphByVariant = db.prepare('DELETE FROM variant_price_history WHERE variant_id=?');
  const moveVphByVariant = db.prepare('UPDATE variant_price_history SET product_id=? WHERE variant_id=?');
  const priceOf = db.prepare('SELECT * FROM price_history WHERE product_id=?');
  const priceDupOf = db.prepare(
    'SELECT id FROM price_history WHERE product_id=? AND price IS ? AND crawled_at IS ?'
  );
  const movePriceRow = db.prepare('UPDATE price_history SET product_id=? WHERE id=?');
  const delPriceRow = db.prepare('DELETE FROM price_history WHERE id=?');
  const blogsOf = db.prepare('SELECT * FROM product_blogs WHERE product_id=?');
  const insertBlog = db.prepare(
    'INSERT OR IGNORE INTO product_blogs (product_id, blog_id, reason, created_at) VALUES (?,?,?,?)'
  );
  const delBlogs = db.prepare('DELETE FROM product_blogs WHERE product_id=?');
  const delProduct = db.prepare('DELETE FROM products WHERE id=?');
  const doEnrich = db.prepare(
    `UPDATE products SET source_product_id=?, dedup_key=?, updated_at=datetime('now') WHERE id=?`
  );
  const doDeact = db.prepare(
    `UPDATE products SET source_product_id=NULL, dedup_key=?, is_active=0, updated_at=datetime('now') WHERE id=?`
  );
  const doNormalize = db.prepare(
    `UPDATE products SET source_product_id=NULL, dedup_key=?, updated_at=datetime('now') WHERE id=?`
  );

  for (const rec of plan.merge) {
    const dirtyId = rec.rowId;
    const realId = rec.realRowId;

    // 4.1 变体 + 变体价格历史
    for (const v of variantsOf.all(dirtyId)) {
      const key = variantKeyOf(v);
      const target = findVariantByKey.get(realId, key ?? null);
      if (target) {
        // 真行已有同键变体：只搬不重复的价格历史，脏变体连同其残留历史删除
        for (const h of vphOf.all(v.id)) {
          // 与产品级历史同一纪律：0/NULL 的无效价格点不迁移
          if (h.price == null || h.price === 0) {
            delVphRow.run(h.id);
            stats.vphDroppedInvalid++;
            continue;
          }
          if (vphDupOf.get(target.id, h.price ?? null, h.crawled_at ?? null)) {
            delVphRow.run(h.id);
          } else {
            moveVphRow.run(realId, target.id, h.id);
            stats.vphMoved++;
          }
        }
        delVphByVariant.run(v.id);
        delVariant.run(v.id);
        stats.variantsDropped++;
      } else {
        moveVariant.run(realId, rec.spid, v.id);
        moveVphByVariant.run(realId, v.id);
        stats.variantsMoved++;
      }
    }

    // 4.2 产品级价格历史（按 price+crawled_at 去重迁移）
    //     ⚠️ 实测：437 条待合并脏行的 1516 条价格历史中，286 条（18.9%）price 为 0 或 NULL
    //     —— 抓取失败写入的无效点；而真行侧 437 条历史 0 条为 0。若一并迁移，这些 0 值会
    //     进入真商品价格序列，直接击穿最低价/最大降幅类分析。故就地丢弃，不迁移。
    for (const h of priceOf.all(dirtyId)) {
      if (h.price == null || h.price === 0) {
        delPriceRow.run(h.id);
        stats.priceHistDroppedInvalid++;
        continue;
      }
      if (priceDupOf.get(realId, h.price ?? null, h.crawled_at ?? null)) {
        delPriceRow.run(h.id);
        stats.priceHistDropped++;
      } else {
        movePriceRow.run(realId, h.id);
        stats.priceHistMoved++;
      }
    }

    // 4.3 博客关联（UNIQUE(product_id, blog_id)，用 INSERT OR IGNORE）
    for (const b of blogsOf.all(dirtyId)) {
      insertBlog.run(realId, b.blog_id, b.reason ?? null, b.created_at ?? null);
      stats.blogsMoved++;
    }
    delBlogs.run(dirtyId);

    delProduct.run(dirtyId);
    stats.productsDeleted++;
    stats.merged++;
  }

  for (const rec of plan.enrich) {
    doEnrich.run(rec.spid, `P:${rec.spid}`, rec.rowId);
    stats.enriched++;
  }

  for (const rec of plan.deactivate) {
    doDeact.run(`H:${rec.handle}`, rec.rowId);
    stats.deactivated++;
  }

  // 跨区域 / 被拦截：只把 handle 清出 P: 命名空间（恢复不变式），不动 is_active、不删任何数据
  for (const rec of plan.normalize) {
    doNormalize.run(`H:${rec.handle}`, rec.rowId);
    stats.normalized++;
  }
});

if (APPLY) {
  apply();
  console.log(`[apply] ${JSON.stringify(stats)}`);
} else {
  console.log('[dry-run] 未写入。加 --apply 执行。');
}

/* ---------------- 5) 校验 ---------------- */
const q = (s) => db.prepare(s).get().c;
const verify = {
  products_total: q('SELECT COUNT(*) c FROM products'),
  anker_total: q('SELECT COUNT(*) c FROM products WHERE brand_id=4'),
  anker_us: q("SELECT COUNT(*) c FROM products WHERE brand_id=4 AND region='US'"),
  remain_non_numeric_spid: q(
    "SELECT COUNT(*) c FROM products WHERE source_product_id IS NOT NULL AND NOT (source_product_id GLOB '[0-9]*' AND source_product_id NOT GLOB '*[^0-9]*')"
  ),
  null_dedup: q('SELECT COUNT(*) c FROM products WHERE dedup_key IS NULL'),
  dup_pairs: db
    .prepare('SELECT brand_id, dedup_key, COUNT(*) n FROM products GROUP BY brand_id, dedup_key HAVING n>1 LIMIT 5')
    .all(),
  orphan_variants: q(
    'SELECT COUNT(*) c FROM product_variants v LEFT JOIN products p ON p.id=v.product_id WHERE p.id IS NULL'
  ),
  orphan_price_history: q(
    'SELECT COUNT(*) c FROM price_history h LEFT JOIN products p ON p.id=h.product_id WHERE p.id IS NULL'
  ),
  orphan_vph: q(
    'SELECT COUNT(*) c FROM variant_price_history h LEFT JOIN products p ON p.id=h.product_id WHERE p.id IS NULL'
  ),
  orphan_blogs: q(
    'SELECT COUNT(*) c FROM product_blogs b LEFT JOIN products p ON p.id=b.product_id WHERE p.id IS NULL'
  ),
  price_history_total: q('SELECT COUNT(*) c FROM price_history'),
  variants_total: q('SELECT COUNT(*) c FROM product_variants'),
};
console.log('[verify] ' + JSON.stringify(verify, null, 1));

fs.writeFileSync(
  REPORT_PATH,
  JSON.stringify({ at: new Date().toISOString(), apply: APPLY, plan, stats, verify }, null, 1)
);
console.log(`[report] ${REPORT_PATH}`);
db.close();
