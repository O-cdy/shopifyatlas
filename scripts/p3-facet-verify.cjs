/**
 * P3 / #461 实证守卫：quality 分面计数与实际筛选结果的口径一致性。
 *
 * 守的是什么风险：quality 不是单列枚举（quality_flags 多值 JSON + image_urls 空形态叠加），
 * 分面计数走 SUM(CASE WHEN ...) 条件聚合，而列表筛选走 WHERE。两者一旦判据或占位符顺序失配，
 * 【不会抛异常，只会算错数】——下拉显示 N 条、点进去筛出 M 条。这是最难被发现的失败类，故固化守卫。
 *
 * 断言方式：对每个候选值 v，断言 facets.quality[v] === GET /api/products?quality=v 的 total。
 * 覆盖两种条件：① 无其他筛选；② 叠加 brand 筛选（使 whereSQL 自带参数，专门压 SELECT/WHERE 的
 * 占位符绑定顺序——SQLite 按 ? 在 SQL 文本中的出现次序绑定，SELECT 子句在 WHERE 之前）。
 *
 * 自建临时库，不污染生产库；结尾清理 temp 文件。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const TMP_DB = path.join(__dirname, '.p3-facet-verify-tmp.db');
process.env.DATABASE_PATH = TMP_DB;

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; console.log(`  ❌ ${name} ${extra}`); }
}

/** 候选值必须与 server/src/database/productQuality.ts 的 QUALITY_FACET_VALUES 一致 */
const QUALITY_VALUES = ['clean', 'missing_price', 'missing_image', 'missing_capacity', 'missing_specs'];

async function main() {
  for (const suffix of ['', '-wal', '-shm']) {
    const f = TMP_DB + suffix;
    try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch (_) {}
  }
  fs.writeFileSync(TMP_DB, '');

  const { createApp } = require(path.join(ROOT, 'server/dist/app.js'));
  const { getDb, initializeDatabase } = require(path.join(ROOT, 'server/dist/database/db.js'));
  getDb();
  initializeDatabase(); // 全量迁移；迁移 001 播种 brands，id=1=Bluetti
  const db = getDb();

  const app = createApp();
  const server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  // ========== 构造覆盖全部判据分支的样本 ==========
  // 关键：让「标记」与「列空形态」故意不一致，压出 missing_image 的 OR 双判据；
  // 再让同一行带多个 flag，压出多值语义（GROUP BY 做不到的部分）。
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
    // 第二品牌：用于验证叠加 brand 筛选后分面仍与筛选一致
    ['他牌-干净',       2, null,                                    '["https://x/h.jpg"]', 'EU'],
    ['他牌-缺容量',     2, '["missing_capacity"]',                  '["https://x/i.jpg"]', 'EU'],
    ['他牌-缺图列空',   2, '[]',                                    null,                  'EU'],
  ];
  const ins = db.prepare(
    `INSERT INTO products (brand_id, name, category, sub_category, type, quality_flags, image_urls, region, is_active)
     VALUES (?, ?, '储能', '1度电(≤1kWh)', '单品', ?, ?, ?, 1)`
  );
  for (const [name, brandId, flags, imgs, region] of rows) ins.run(brandId, name, flags, imgs, region);
  console.log(`\n[准备] 已插入 ${rows.length} 行样本（含标记/列空形态故意不一致的边界行）`);

  const brandRow = db.prepare('SELECT name FROM brands WHERE id = 1').get();
  const brandName = brandRow && brandRow.name;
  check('临时库品牌种子可用', !!brandName, JSON.stringify(brandRow));

  // ========== 断言：分面数 == 该值筛选后的 total ==========
  async function assertConsistent(label, extraQS) {
    console.log(`\n[${label}]`);
    const fRes = await fetch(`${base}/api/products/facets${extraQS ? '?' + extraQS : ''}`);
    const fBody = await fRes.json().catch(() => ({}));
    check('GET /facets → 200', fRes.status === 200, `status=${fRes.status}`);

    const facetArr = fBody && fBody.data && fBody.data.quality;
    check('响应含 quality 维度（P3 补齐项）', Array.isArray(facetArr), JSON.stringify(fBody && fBody.data && Object.keys(fBody.data)));
    if (!Array.isArray(facetArr)) return;

    const facetMap = Object.fromEntries(facetArr.map(x => [x.value, x.count]));
    check(
      `quality 候选值完整（${QUALITY_VALUES.length} 项，含零命中）`,
      QUALITY_VALUES.every(v => typeof facetMap[v] === 'number'),
      JSON.stringify(facetMap),
    );

    for (const v of QUALITY_VALUES) {
      const qs = `pageSize=1&quality=${encodeURIComponent(v)}${extraQS ? '&' + extraQS : ''}`;
      const lRes = await fetch(`${base}/api/products?${qs}`);
      const lBody = await lRes.json().catch(() => ({}));
      const total = lBody && lBody.total;
      check(
        `分面数 == 筛选 total：${v}（facet=${facetMap[v]}, filtered=${total}）`,
        facetMap[v] === total,
      );
    }
  }

  await assertConsistent('无其他筛选', '');
  await assertConsistent('叠加 brand 筛选（压占位符绑定顺序）', `brand=${encodeURIComponent(brandName)}`);
  await assertConsistent('叠加 brand + region（多参数）', `brand=${encodeURIComponent(brandName)}&region=US`);

  // ========== 语义抽查：钉死判据本身，而不只是"两边一致" ==========
  // 必要性：若有人整体删掉 image_urls 的 OR 分支，分面与筛选会「一致地一起错」，
  // 上面的 facet==filtered 断言仍会全绿。故这里用固定样本钉死每个维度的期望值。
  console.log('\n[语义抽查] 判据本身（非仅一致性）');
  const imgRes = await fetch(`${base}/api/products/facets`);
  const imgBody = await imgRes.json().catch(() => ({}));
  const qmap = Object.fromEntries(((imgBody.data || {}).quality || []).map(x => [x.value, x.count]));
  // 缺图 = 1 行仅标记(缺图-仅标记) + 4 行仅列空(NULL/''/'[]'/'null') + 1 行他牌列空 = 6
  // 若只按 quality_flags 标记算会是 1，只按 image_urls 列空算会是 5 —— 两侧都能被本断言抓住
  check('缺图覆盖「标记」与「列空」两侧（期望 6）', qmap.missing_image === 6, `实际=${qmap.missing_image}`);
  // clean = 四种空形态各 1 行 + 他牌干净 + 他牌'[]' = 6
  check('clean 覆盖 NULL/空串/[]/字面null 四形态（期望 6）', qmap.clean === 6, `实际=${qmap.clean}`);
  // 多值：missing_capacity 出现在 4 行（含 2 行是同行多标记）
  check('多值语义：同行多标记被各维度分别计入（missing_capacity 期望 4）', qmap.missing_capacity === 4, `实际=${qmap.missing_capacity}`);
  check('多值语义：missing_specs 期望 2', qmap.missing_specs === 2, `实际=${qmap.missing_specs}`);
  check('missing_price 期望 3', qmap.missing_price === 3, `实际=${qmap.missing_price}`);
  // 语义重叠是真实存在的（「他牌-缺图列空」flags='[]' 但 image_urls=NULL → 同时算 clean 与 missing_image）。
  // 这不是 bug：clean 描述「无缺陷标记」，missing_image 叠加了列空兜底判据，二者本就非互斥分区。
  // 钉死它，避免后人误以为分面应当加总等于总数而"顺手修正"。
  check(
    '各维度之和 > 总行数（证明分面为非互斥计数，非分区）',
    QUALITY_VALUES.reduce((s, v) => s + (qmap[v] || 0), 0) > rows.length,
    `sum=${QUALITY_VALUES.reduce((s, v) => s + (qmap[v] || 0), 0)}, rows=${rows.length}`,
  );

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
