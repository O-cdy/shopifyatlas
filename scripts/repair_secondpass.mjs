/**
 * 第二遍修复：市场感知（market-aware）重新解析 + 合并
 *
 * 为什么需要第二遍：
 *   第一遍的 resolveOne 构造候选 URL 时丢掉了行 URL 里的市场路径前缀 ——
 *   对 `https://www.ankersolix.com/it/products/camping-mat`，它请求的是
 *   `https://www.ankersolix.com/products/camping-mat.js`（美国店），而美国店没有该 handle，
 *   于是顺着 brand_sites 列表落到 uk 站，拿回英国站的 product id。
 *   再叠加「区域闸门用 region 元数据列」这一错误（该列对这批行恒为 US，与 URL 市场矛盾，
 *   全库 3020 行里 461 行 = 15.3% 存在此矛盾），383 条被误判为「跨区」而拒绝合并。
 *   实测：383 条中 306 条的 URL 市场与解析命中站一致，369 条在库内本就存在对应真行。
 *
 * 本遍的修法：
 *   ① 候选 URL 保留市场路径前缀（www.ankersolix.com/it/products/<handle>.js）；
 *   ② 市场身份一律由 URL 推导（路径前缀 → 子域名 → us），不再相信 region 元数据列；
 *   ③ 沿用第一遍已被验证的三道置信闸门（市场闸门 / 歧义簇闸门 / 背离兜底）。
 *
 * 处置分类与第一遍一致：MERGE / ENRICH / DEACTIVATE / NORMALIZE / SKIP / COLLIDE。
 *
 * 用法：
 *   node scripts/repair_secondpass.mjs                # 全量 dry-run（联网解析）
 *   node scripts/repair_secondpass.mjs --apply        # 真写（单事务）
 *   node scripts/repair_secondpass.mjs --no-net       # 复用缓存不联网
 */
import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';

const ROOT = process.cwd();
const DB_PATH = path.join(ROOT, 'data/db/intelligence.db');
const CACHE_PATH = path.join(ROOT, 'data/db/.spid_resolve_market_cache.json');
const REPORT_PATH = path.join(ROOT, 'repair_secondpass.report.json');
const FIRST_PASS_REPORT = path.join(ROOT, 'repair_handle_as_spid.report.json');

const argv = process.argv.slice(2);
const APPLY = argv.includes('--apply');
const NO_NET = argv.includes('--no-net');
const LIMIT = Number((argv.find((a) => a.startsWith('--limit=')) || '').split('=')[1] || 0) || 0;
const CONCURRENCY = 6;
const HOST_DELAY_MS = 200;

const NUMERIC_ID = /^\d{6,}$/;
const isNumericId = (v) => typeof v === 'string' && NUMERIC_ID.test(v.trim());

const UA = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Accept: 'application/json,text/javascript,*/*',
};

const db = new Database(DB_PATH);
db.pragma('busy_timeout = 15000');

/* ---------------- 1) 目标行：第一遍被 normalize 的行 ----------------
 * 以第一遍报告为准；报告缺失时退化为「dedup_key 为 H: 且 source_product_id 为空」的行。
 */
let targetIds = [];
if (fs.existsSync(FIRST_PASS_REPORT)) {
  try {
    const first = JSON.parse(fs.readFileSync(FIRST_PASS_REPORT, 'utf8'));
    targetIds = (first.plan?.normalize || []).map((x) => x.rowId);
  } catch {
    targetIds = [];
  }
}
if (!targetIds.length) {
  targetIds = db
    .prepare(
      `SELECT id FROM products
        WHERE source_product_id IS NULL
          AND dedup_key LIKE 'H:%'
          AND source_handle IS NOT NULL AND source_handle <> ''`
    )
    .all()
    .map((r) => r.id);
}

const rows = [];
for (const id of targetIds) {
  const r = db
    .prepare(
      `SELECT id, brand_id, name, region, price, currency, source_handle, url, is_active
         FROM products WHERE id=?`
    )
    .get(id);
  if (r) rows.push(r);
}
const targets = LIMIT ? rows.slice(0, LIMIT) : rows;
console.log(`[plan] 待重判行：${rows.length}，本次处理 ${targets.length}`);

/* ---------------- 2) 市场感知解析 ---------------- */
const MARKETS = ['au', 'ca', 'uk', 'de', 'fr', 'nl', 'it', 'eu', 'jp'];

/** 从 URL 推导市场：路径前缀（/it/…）→ 子域名（it.example.com）→ us */
const marketOf = (u) => {
  try {
    const url = new URL(u);
    const seg = (url.pathname.split('/').filter(Boolean)[0] || '').toLowerCase();
    if (MARKETS.includes(seg)) return seg;
    const m = url.host.toLowerCase().match(/^([a-z]{2})\./);
    if (m && MARKETS.includes(m[1])) return m[1];
    return 'us';
  } catch {
    return 'us';
  }
};

const siteRows = db.prepare('SELECT brand_id, site_url, region FROM brand_sites').all();
const siteHosts = {};
for (const s of siteRows) {
  try {
    const h = new URL(s.site_url).host;
    (siteHosts[s.brand_id] ||= []);
    if (!siteHosts[s.brand_id].some((x) => x.host === h)) {
      siteHosts[s.brand_id].push({ host: h, region: marketOf(s.site_url) });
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

/**
 * 候选 URL：保留市场路径前缀，并按「行自身市场 → 同市场其它站 → 其余站」排序。
 * ⚠️ 这是与第一遍的关键差异：第一遍把所有候选都拼成 https://<host>/products/<handle>.js，
 *    丢掉了 /it/ /de/ 这类前缀，导致意大利站的行跑去查美国店。
 */
const urlCandidates = (row) => {
  const list = [];
  const seen = new Set();
  const push = (base, market) => {
    const key = base + '|' + market;
    if (seen.has(key)) return;
    seen.add(key);
    list.push({ base, market });
  };

  const rowMarket = marketOf(row.url);
  try {
    const u = new URL(row.url);
    const seg = (u.pathname.split('/').filter(Boolean)[0] || '').toLowerCase();
    const marketPath = MARKETS.includes(seg) ? `/${seg}` : '';
    push(`${u.protocol}//${u.host}${marketPath}`, rowMarket);
  } catch {}

  // 行自身市场对应的子域名站点（it.ankersolix.com 之类）
  for (const s of siteHosts[row.brand_id] || []) {
    if (s.region === rowMarket) push(`https://${s.host}`, s.region);
  }
  for (const s of siteHosts[row.brand_id] || []) {
    if (s.region !== rowMarket) push(`https://${s.host}`, s.region);
  }
  return list;
};

async function resolveOne(row) {
  const key = `${row.brand_id}:${marketOf(row.url)}:${row.source_handle}`;
  if (cache[key] && cache[key].v === 3) return cache[key];
  if (NO_NET) return { status: 'skipped' };

  let sawBlock = false;
  for (const { base, market } of urlCandidates(row)) {
    let res;
    try {
      res = await fetch(`${base}/products/${row.source_handle}.js`, { headers: UA });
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
          return (cache[key] = {
            v: 3,
            status: 'resolved',
            spid: String(rawId),
            base,
            hostRegion: market,
          });
        }
      } catch {
        /* 非 JSON：换下一个候选 */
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
  return (cache[key] = { v: 3, status: sawBlock ? 'blocked' : 'notfound' });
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

/* ---------------- 3) 分类（沿用第一遍已验证的三道闸门） ---------------- */
const findByDedup = db.prepare('SELECT id FROM products WHERE brand_id=? AND dedup_key=?');
const findBySpid = db.prepare('SELECT id FROM products WHERE brand_id=? AND source_product_id=?');
const rowById = db.prepare('SELECT id, name, price, url, brand_id, source_handle FROM products WHERE id=?');

const plan = { merge: [], enrich: [], deactivate: [], normalize: [], skip: [], collide: [] };
const mergeCandidates = [];

const NAME_STOP = new Set([
  'the', 'a', 'an', 'and', 'or', 'with', 'for', 'of', 'to', 'in', 'on', 'by', 'de', 'la',
]);
const nameTokens = (s) =>
  (s || '')
    .toLowerCase()
    .replace(/&amp;/g, '&')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t && t.length > 1 && !NAME_STOP.has(t));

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

const dedupClash = (brandId, key, selfRowId) => {
  const hit = findByDedup.get(brandId, key);
  return hit && hit.id !== selfRowId ? hit.id : null;
};

const downgrade = (rowId, rec, reason) => {
  const row = rowById.get(rowId);
  const clash = dedupClash(row.brand_id, `H:${row.source_handle ?? rec.handle}`, rowId);
  rec.action = clash ? 'collide' : 'normalize';
  rec.reason = reason;
  if (clash) rec.clashRowId = clash;
  (clash ? plan.collide : plan.normalize).push(rec);
};

targets.forEach((row, i) => {
  const r = resolved[i] || { status: 'skipped' };
  const rec = {
    rowId: row.id,
    brand_id: row.brand_id,
    name: row.name,
    region: row.region,
    handle: row.source_handle,
    urlMarket: marketOf(row.url),
    ...r,
  };

  if (r.status === 'resolved') {
    const byDedup = findByDedup.get(row.brand_id, `P:${r.spid}`);
    const bySpid = byDedup ? null : findBySpid.get(row.brand_id, r.spid);
    const real = byDedup || bySpid;
    if (!real) {
      rec.action = 'enrich';
      plan.enrich.push(rec);
      return;
    }
    if (real.id === row.id) {
      rec.action = 'self';
      plan.skip.push(rec);
      return;
    }
    rec.realRowId = real.id;
    rec.action = 'merge';
    Object.assign(rec, similarity(row, rowById.get(real.id)));
    mergeCandidates.push(rec);
    return;
  }

  if (r.status === 'notfound') {
    // 市场感知下全站 404 → 确证下架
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

/* ---------------- 3.1 统一闸门 ---------------- */
const sigClusters = new Map();
const sigOf = (brandId, name, price) =>
  `${brandId}|${(name || '').trim().toLowerCase()}|${price ?? ''}`;
const addToCluster = (brandId, name, price, realRowId) => {
  const sig = sigOf(brandId, name, price);
  if (!sigClusters.has(sig)) sigClusters.set(sig, new Set());
  if (realRowId != null) sigClusters.get(sig).add(realRowId);
};
for (const rec of mergeCandidates) {
  addToCluster(rec.brand_id, rec.name, rec.dirtyPrice, rec.realRowId);
}

/**
 * ⚠️ 必须把第一遍的历史映射并入簇，否则会推翻第一遍的正确判定。
 *    实测反例：row1613「2× F3800 Plus + Double Power Hub」@5398.99，第一遍因同名同价的
 *    row1632 指向另一个真行（real3016 Plus @5398.99）而判为歧义、拒绝合并（正确）。
 *    第二遍时 row1632 已被合并删除，簇里只剩 row1613 → reals.size=1 → 歧义闸门失效，
 *    于是把它并进了「非 Plus 版」real3009（4598.99），等于复活了第一遍否掉的错并。
 *    故：第一遍的 merge（已落地的真行）与 low-confidence 拒绝项，都要参与构簇。
 */
let seededFromPass1 = 0;
if (fs.existsSync(FIRST_PASS_REPORT)) {
  try {
    const first = JSON.parse(fs.readFileSync(FIRST_PASS_REPORT, 'utf8'));
    for (const rec of first.plan?.merge || []) {
      addToCluster(rec.brand_id, rec.name, rec.dirtyPrice ?? rec.price, rec.realRowId);
      seededFromPass1++;
    }
    for (const rec of first.plan?.normalize || []) {
      if ((rec.reason || '').includes('low-confidence')) {
        addToCluster(rec.brand_id, rec.name, rec.dirtyPrice ?? rec.price, rec.realRowId);
        seededFromPass1++;
      }
    }
  } catch {
    /* 报告不可用则仅用本遍候选构簇 */
  }
}
console.log(`[gate] 已并入第一遍历史映射 ${seededFromPass1} 条用于构簇`);

const mergeConfidence = (rec) => {
  const dirty = rowById.get(rec.rowId);
  const real = rowById.get(rec.realRowId);

  // ① 市场闸门：URL 推导的市场必须一致（不再用 region 元数据列）
  const dm = marketOf(dirty.url);
  const rm = marketOf(real.url);
  if (dm !== rm) {
    return { ok: false, why: `market-mismatch(dirty=/${dm}/ real=/${rm}/)` };
  }

  // ② 歧义簇闸门
  const sig = `${rec.brand_id}|${(rec.name || '').trim().toLowerCase()}|${rec.dirtyPrice}`;
  const reals = sigClusters.get(sig) || new Set([rec.realRowId]);
  if (reals.size > 1 && (rec.covReal < 0.8 || rec.priceDelta > 0.15)) {
    return {
      ok: false,
      why: `ambiguous(cov=${rec.covReal} dp=${(rec.priceDelta * 100).toFixed(0)}% reals=${reals.size})`,
    };
  }

  // ③ 兜底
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
    downgrade(rec.rowId, rec, `low-confidence: ${conf.why}`);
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

  for (const rec of plan.merge) {
    const dirtyId = rec.rowId;
    const realId = rec.realRowId;

    for (const v of variantsOf.all(dirtyId)) {
      const key = variantKeyOf(v);
      const target = findVariantByKey.get(realId, key ?? null);
      if (target) {
        for (const h of vphOf.all(v.id)) {
          // 与第一遍同一纪律：0/NULL 的无效价格点不迁移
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
  remain_non_numeric_spid: q(
    "SELECT COUNT(*) c FROM products WHERE source_product_id IS NOT NULL AND NOT (source_product_id GLOB '[0-9]*' AND source_product_id NOT GLOB '*[^0-9]*' AND length(source_product_id)>=6)"
  ),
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
