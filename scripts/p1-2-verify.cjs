/**
 * P1-2 / 1-3 实证：DAO 收口尾 + 快照抽共享（D-1 / D-2 / D-3）
 * 启动完整 createApp()（真实装配 app.ts 中间件链），鉴权默认关闭，
 * 用自建临时库跑全量迁移，验证：
 *   D-1  BrandRepository：品牌 CRUD 不再直写 db.prepare（列表/重命名/级联删）
 *   D-2  CrawlTaskRepository.delete(Cascade|BatchCascade)：任务级联清理走
 *        ProductRepository + Reports/Analysis Repository（产品断链、报告/分析删）
 *   D-3  SnapshotService.writeDaily()：cron 与手动 POST 共用单源（幂等）
 * 使用自建临时库，不污染生产库；结尾清理 temp 文件。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const TMP_DB = path.join(__dirname, '.p1-2-verify-tmp.db');
// 鉴权保持默认关闭（不设置 ENABLE_AUTH），模拟本地 dev 不被锁死。

process.env.DATABASE_PATH = TMP_DB;

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; console.log(`  ❌ ${name} ${extra}`); }
}
async function j(res) { try { return await res.json(); } catch { return {}; } }

async function main() {
  for (const suffix of ['', '-wal', '-shm']) {
    const f = TMP_DB + suffix;
    try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch (_) {}
  }
  fs.writeFileSync(TMP_DB, '');

  const { createApp } = require(path.join(ROOT, 'server/dist/app.js'));
  const { getDb, initializeDatabase } = require(path.join(ROOT, 'server/dist/database/db.js'));
  getDb();
  initializeDatabase(); // 跑全量迁移；迁移 001 播种 brands，id=1=Bluetti

  const app = createApp();
  const server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const db = getDb();
  const P = (p, o, b) => fetch(`${base}${p}`, { method: o, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });

  // ========== D-1：BrandRepository ==========
  console.log('\n[D-1] 品牌 CRUD（BrandRepository 收口）');

  const listRes = await fetch(`${base}/api/brands`);
  const listBody = await j(listRes);
  check('GET /api/brands → 200', listRes.status === 200, `status=${listRes.status}`);
  check('品牌列表含迁移种子（≥4）', Array.isArray(listBody?.data) && listBody.data.length >= 4, JSON.stringify(listBody)?.slice?.(0, 120));

  // 重命名 Bluetti（id=1），验证 Repository.update 走通
  const rename = await P('/api/brands/1', 'PUT', { name: 'Bluetti-VERIFY' });
  const renameBody = await j(rename);
  check('PUT /api/brands/1 重命名 → 200', rename.status === 200, `status=${rename.status}`);
  check('品牌名已更新', renameBody?.brand?.name === 'Bluetti-VERIFY', JSON.stringify(renameBody?.brand?.name));
  // 还原，避免临时库残留（虽会删除，仍保持整洁）
  await P('/api/brands/1', 'PUT', { name: 'Bluetti' });

  // 级联删除：插入无站点的测试品牌 + 其博客 + 发现告警，删品牌应级联清
  db.prepare("INSERT INTO brands (id, name, website, sort_order) VALUES (9999, 'VERIFY-BRAND', 'https://verify.test', 9999)").run();
  db.prepare("INSERT INTO blogs (brand_id, region, language, url, title) VALUES (9999, 'US', 'en', 'https://verify.test/blog/1', 'vb')").run();
  db.prepare("INSERT INTO site_discovery_alerts (brand_id, site_url, status) VALUES (9999, 'https://verify.test', 'pending')").run();
  const delBrand = await fetch(`${base}/api/brands/9999`, { method: 'DELETE' });
  check('DELETE /api/brands/9999 → 200', delBrand.status === 200, `status=${delBrand.status}`);
  check('品牌已删', !db.prepare('SELECT * FROM brands WHERE id=9999').get());
  check('级联：博客已删', !db.prepare("SELECT * FROM blogs WHERE brand_id=9999").get());
  check('级联：发现告警已删', !db.prepare('SELECT * FROM site_discovery_alerts WHERE brand_id=9999').get());

  // ========== D-2：任务级联走 Repository ==========
  console.log('\n[D-2] 任务级联清理（CrawlTaskRepository.deleteCascade）');

  db.prepare("INSERT INTO crawl_tasks (task_id, status, brands, config, started_at) VALUES ('verify-p12', 'completed', '[]', '{}', datetime('now'))").run();
  const taskId = db.prepare("SELECT id FROM crawl_tasks WHERE task_id='verify-p12'").get().id;
  // 产品：绑定该任务（crawl_result_id）
  db.prepare(`INSERT INTO products (brand_id, name, category, sub_category, type, crawl_result_id)
    VALUES (1, 'VP Product', '便携电源', '逆变器', '单品', ?)`).run(taskId);
  const productId = db.prepare("SELECT id FROM products WHERE name='VP Product'").get().id;
  // 报告：task_id 绑定（随任务消失）
  db.prepare(`INSERT INTO reports (title, format, file_path, status, task_id)
    VALUES ('VP Report', 'md', '/tmp/verify-nonexist.md', 'completed', ?)`).run(taskId);
  // 分析：crawl_task_id 绑定
  db.prepare(`INSERT INTO analysis_results (matrix, insights, recommendations, crawl_task_id)
    VALUES ('[1]', '[]', 'a', ?)`).run(taskId);
  const analysisId = db.prepare("SELECT id FROM analysis_results WHERE crawl_task_id=?").get(taskId).id;
  // 报告-only：仅经 analysis_id 关联（R-总-1 修复点，删分析前须先断链）
  db.prepare(`INSERT INTO reports (title, format, file_path, status, analysis_id)
    VALUES ('VP Report-Only', 'md', '/tmp/verify-nonexist2.md', 'completed', ?)`).run(analysisId);
  const reportOnlyId = db.prepare("SELECT id FROM reports WHERE title='VP Report-Only'").get().id;

  const delTask = await fetch(`${base}/api/crawl/tasks/verify-p12`, { method: 'DELETE' });
  check('DELETE /api/crawl/tasks/verify-p12 → 200', delTask.status === 200, `status=${delTask.status}`);
  check('产品已断链（crawl_result_id 置 NULL）', db.prepare('SELECT crawl_result_id FROM products WHERE id=?').get(productId)?.crawl_result_id === null,
    JSON.stringify(db.prepare('SELECT crawl_result_id FROM products WHERE id=?').get(productId)));
  check('任务生成的报告已删', !db.prepare("SELECT * FROM reports WHERE title='VP Report'").get());
  check('分析已删', !db.prepare('SELECT * FROM analysis_results WHERE id=?').get(analysisId));
  check('报告-only 的 analysis_id 已置 NULL（R-总-1 断链）',
    db.prepare('SELECT analysis_id FROM reports WHERE id=?').get(reportOnlyId)?.analysis_id === null,
    JSON.stringify(db.prepare('SELECT analysis_id FROM reports WHERE id=?').get(reportOnlyId)));
  check('任务记录已删', !db.prepare("SELECT * FROM crawl_tasks WHERE task_id='verify-p12'").get());

  // ========== D-3：快照抽共享单源 ==========
  console.log('\n[D-3] 每日快照（SnapshotService.writeDaily 单源）');

  const snap1 = await P('/api/dashboard/snapshot', 'POST');
  check('POST /api/dashboard/snapshot → 200', snap1.status === 200, `status=${snap1.status}`);
  const today = new Date().toISOString().slice(0, 10);
  check('快照行已写入（today）', !!db.prepare('SELECT * FROM daily_stats_snapshot WHERE snapshot_date=?').get(today));
  // 幂等：再写一次应为 OR REPLACE，不报错且仍只有一条
  const snap2 = await P('/api/dashboard/snapshot', 'POST');
  check('重复 POST 快照 → 200（幂等）', snap2.status === 200, `status=${snap2.status}`);
  const cnt = db.prepare('SELECT COUNT(*) c FROM daily_stats_snapshot WHERE snapshot_date=?').get(today).c;
  check('快照当天仅 1 行（无重复）', cnt === 1, `count=${cnt}`);

  server.close();
  try { getDb().close(); } catch (_) {}
  for (const suffix of ['', '-wal', '-shm']) {
    const f = TMP_DB + suffix;
    try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch (_) {}
  }

  console.log(`\n==== P1-2/1-3 实证结果：PASS ${pass} / FAIL ${fail} ====`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch(e => { console.error('p1-2-verify 异常:', e); process.exit(3); });
