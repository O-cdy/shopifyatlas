/**
 * P4 / #462 实证守卫：仪表盘数据质量计数 与 质量筛选实际结果 的口径一致性。
 *
 * 守的是什么风险：阶段2(#461) 已让质量筛选侧（products.ts）与 facets 分面复用
 * productQuality.ts 的单源谓词。但仪表盘 DashboardRepository.countByQualityFlag 仍手抄
 * `quality_flags LIKE ?`，会漏掉「标记漏打但 image_urls 确为空」的缺图行——
 * 表现为「仪表盘说缺图 0 条，点质量筛选『缺图』却筛出 1 条」。真库已量化差值=1。
 * 本阶段让 DashboardRepository 也复用 qualityPredicate，此守卫固化「跨视图数字必须一致」。
 *
 * 断言方式：
 *   对无 region 与 region=US 两种上下文，分别取 /api/dashboard/data-quality 的各 missing_* 字段，
 *   断言它 === GET /api/products?quality=X 的 total（即筛选侧实际条数）。
 *   并对无 region 钉死语义期望值（missing_image=6 / clean=6 等），防「两边一致地一起错」。
 *
 * 自建临时库，不污染生产库；结尾清理 temp 文件。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const TMP_DB = path.join(__dirname, '.p4-dashboard-quality-tmp.db');
process.env.DATABASE_PATH = TMP_DB;

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; console.log(`  ❌ ${name} ${extra}`); }
}

/** 候选值必须与 server/src/database/productQuality.ts 的 QUALITY_FACET_VALUES 一致 */
const ALL_VALUES = ['clean', 'missing_price', 'missing_image', 'missing_capacity', 'missing_specs'];
const FLAGS = ALL_VALUES.filter(v => v !== 'clean');

async function main() {
  for (const suffix of ['', '-wal', '-shm']) {
    const f = TMP_DB + suffix;
    try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch (_) {}
  }
  fs.writeFileSync(TMP_DB, '');

  const { createApp } = require(path.join(ROOT, 'server/dist/app.js'));
  const { getDb, initializeDatabase } = require(path.join(ROOT, 'server/dist/database/db.js'));
  getDb();
  initializeDatabase(); // 全量迁移；迁移 001 播种 brands，id=1=Bluetti, id=2=第二品牌
  const db = getDb();

  const app = createApp();
  const server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  // ========== 与 p3 守卫一致的边界样本（标记/列空形态故意不一致） ==========
  const rows = [
    // [name, brand_id, quality_flags, image_urls, region]
    ['干净品-1',        1, null,                                    '["https://x/a.jpg"]', 'US'],
    ['干净品-2',        1, '[]',                                    '["https://x/b.jpg"]', 'US'],
    ['干净品-3',        1, '',                                      '["https://x/c.jpg"]', 'US'],
    ['干净品-4',        1, 'null',                                  '["https://x/d.jpg"]', 'US'],
    ['缺价',            1, '["missing_price"]',                     '["https://x/e.jpg"]', 'US'],
    ['缺图-仅标记',     1, '["missing_image"]',                     '["https://x/f.jpg"]', 'US'],
    ['缺图-仅列空NULL', 1, '["missing_price"]',                     null,                  'US'],
    ['缺图-仅列空空串', 1, '["missing_capacity"]',                  '',                    'US'],
    ['缺图-仅列空[]',   1, '["missing_specs"]',                     '[]',                  'US'],
    ['缺图-仅列空null', 1, '["missing_capacity","missing_specs"]',  'null',                'US'],
    ['多缺陷行',        1, '["missing_price","missing_capacity"]',  '["https://x/g.jpg"]', 'US'],
    ['他牌-干净',       2, null,                                    '["https://x/h.jpg"]', 'EU'],
    ['他牌-缺容量',     2, '["missing_capacity"]',                  '["https://x/i.jpg"]', 'EU'],
    ['他牌-缺图列空',   2, '[]',                                    null,                  'EU'],
  ];
  const ins = db.prepare(
    `INSERT INTO products (brand_id, name, category, sub_category, type, quality_flags, image_urls, region, is_active)
     VALUES (?, ?, '储能', '1度电(≤1kWh)', '单品', ?, ?, ?, 1)`
  );
  for (const [name, brandId, flags, imgs, region] of rows) ins.run(brandId, name, flags, imgs, region);
  console.log(`\n[准备] 已插入 ${rows.length} 行样本（标记/列空形态故意不一致的边界行）`);

  async function getJson(url) {
    const res = await fetch(url);
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
  }

  // ========== 断言：仪表盘 missing_X == 质量筛选 total（跨视图一致） ==========
  async function assertAligned(label, regionQS) {
    console.log(`\n[${label}]`);
    const dq = await getJson(`${base}/api/dashboard/data-quality${regionQS ? '?' + regionQS : ''}`);
    check('GET /dashboard/data-quality → 200', dq.status === 200, `status=${dq.status}`);
    if (dq.status !== 200) return;
    const d = dq.body;
    console.log(`  仪表盘 total=${d.total} clean=${d.clean} ` +
      `missing_price=${d.missing_price} missing_image=${d.missing_image} ` +
      `missing_capacity=${d.missing_capacity} missing_specs=${d.missing_specs}`);

    for (const flag of FLAGS) {
      const qs = `pageSize=1&quality=${encodeURIComponent(flag)}${regionQS ? '&' + regionQS : ''}`;
      const lRes = await getJson(`${base}/api/products?${qs}`);
      const total = lRes.body && lRes.body.total;
      check(
        `仪表盘 missing_${flag.replace('missing_', '')} == 筛选 total（dash=${d[flag]}, filtered=${total}）`,
        d[flag] === total,
      );
    }
    // clean 维度同理
    const cleanRes = await getJson(`${base}/api/products?pageSize=1&quality=clean${regionQS ? '&' + regionQS : ''}`);
    const cleanTotal = cleanRes.body && cleanRes.body.total;
    check(`仪表盘 clean == 筛选 clean（dash=${d.clean}, filtered=${cleanTotal}）`, d.clean === cleanTotal);
    return d;
  }

  const noRegion = await assertAligned('无 region（全量）', '');
  const usRegion = await assertAligned('region=US（验证 rFilter 透传）', 'region=US');

  // ========== 语义钉死：无 region 下钉死绝对期望值，防「两边一致地一起错」 ==========
  console.log('\n[语义钉死] 无 region 判据绝对期望值');
  check('无 region 总行数=14', noRegion.total === 14, `实际=${noRegion.total}`);
  // 缺图 = 1 行仅标记 + 4 行仅列空(NULL/''/'[]'/'null') + 1 行他牌列空(EU) = 6
  check('缺图覆盖「标记」与「列空」两侧（期望 6）', noRegion.missing_image === 6, `实际=${noRegion.missing_image}`);
  check('clean 覆盖四空形态（期望 6）', noRegion.clean === 6, `实际=${noRegion.clean}`);
  check('missing_price 期望 3', noRegion.missing_price === 3, `实际=${noRegion.missing_price}`);
  check('missing_capacity 期望 4', noRegion.missing_capacity === 4, `实际=${noRegion.missing_capacity}`);
  check('missing_specs 期望 2', noRegion.missing_specs === 2, `实际=${noRegion.missing_specs}`);

  // ========== 语义钉死：region=US 下验证 rFilter 透传后的绝对期望值 ==========
  console.log('\n[语义钉死] region=US 判据绝对期望值');
  check('region=US 总行数=11', usRegion.total === 11, `实际=${usRegion.total}`);
  // US 缺图 = 仅标记(1) + 仅列空 4 行 = 5
  check('region=US 缺图期望 5', usRegion.missing_image === 5, `实际=${usRegion.missing_image}`);
  check('region=US clean 期望 4', usRegion.clean === 4, `实际=${usRegion.clean}`);

  // ========== 反向守卫：若 countByQualityFlag 仍手抄 LIKE（漏列空），本断言必失败 ==========
  // 证明守卫有效：仅按 quality_flags 标记算缺图应为 1（US）/ 1（无 region 仅标记行），
  // 而真实期望是 5 / 6。若有人把谓词退化回 LIKE-only，钉死值会失配 → 守卫捕获。
  console.log('\n[反向证据] 期望已含列空兜底（非仅标记计数）');
  check('缺图计数包含列空兜底（> 仅标记行数）', noRegion.missing_image > 1, `missing_image=${noRegion.missing_image}`);

  server.close();
  try { db.close(); } catch (_) {}
  for (const suffix of ['', '-wal', '-shm']) {
    const f = TMP_DB + suffix;
    try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch (_) {}
  }

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  if (fail > 0) process.exitCode = 1;
}

main().catch(err => { console.error(err); process.exitCode = 1; });
