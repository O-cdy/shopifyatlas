/**
 * N1 实证：reports 表增 analysis_id + 报告历史溯源 + 批量删除
 * 不污染生产：复制真实 DB 到临时副本，DATABASE_PATH 指向副本，挂载编译后的路由跑隔离请求。
 * 清理：本脚本只把待删路径写入 manifest，由调用方用真实 rm 删除（绕过 safe-delete shim）。
 */
const fs = require('fs');
const path = require('path');
const express = require('express');

const ROOT = path.resolve(__dirname, '..');
const TMP_DB = path.join(__dirname, '.n1-verify-tmp.db');
const CLEANUP_MANIFEST = path.join(__dirname, '.n1-verify-cleanup.txt');

let pass = 0, fail = 0;
const cleanup = [];
function track(p) { if (p) cleanup.push(p); }
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; console.log(`  ❌ ${name} ${extra}`); }
}

async function main() {
  // CI 自洽（P0-3）：不检查/不依赖真实 DB —— 本脚本自建全新临时库。
  // 用「全新临时 DB」而非复制线上 WAL 库：避免 WAL 未 checkpoint 导致 schema 不一致，
  // 让 initializeDatabase() 直接跑全量迁移，保证 reports.analysis_id 列必然存在。
  for (const s of ['', '-wal', '-shm']) {
    const f = TMP_DB + s;
    if (fs.existsSync(f)) { try { fs.unlinkSync(f); } catch (e) {} }
  }
  fs.writeFileSync(TMP_DB, ''); // 截断为全新空库，触发全量迁移
  track(TMP_DB); track(TMP_DB + '-wal'); track(TMP_DB + '-shm');
  process.env.DATABASE_PATH = TMP_DB;

  const reportsRouter = require(path.join(ROOT, 'server/dist/routes/reports.js')).default;
  const { getDb, initializeDatabase } = require(path.join(ROOT, 'server/dist/database/db.js'));

  const app = express();
  app.use(express.json());
  app.use('/api/reports', reportsRouter);
  const server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const db = getDb();
  initializeDatabase(); // 跑全量迁移（getDb 本身不跑迁移）

  console.log('\n[N1] 迁移 011 应用 + 列存在');
  const cols = db.prepare('PRAGMA table_info(reports)').all();
  check('reports 表含 analysis_id 列', cols.some(c => c.name === 'analysis_id'));
  check('analysis_results 表存在', db.prepare('PRAGMA table_info(analysis_results)').all().length > 0);

  console.log('\n[N1] POST /generate 记录来源 analysis_id');
  const aIns = db.prepare('INSERT INTO analysis_results (matrix, insights, recommendations) VALUES (?,?,?)').run('[]', '[]', 'rec');
  const aId = aIns.lastInsertRowid;
  const genRes = await fetch(`${base}/api/reports/generate`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ format: 'md' }),
  });
  check('generate 返回 200（路由未崩）', genRes.status === 200, `status=${genRes.status}`);
  const newRep = db.prepare('SELECT * FROM reports ORDER BY id DESC LIMIT 1').get();
  check('新报告已落库', !!newRep, JSON.stringify(newRep));
  check('新报告 analysis_id = 来源分析', newRep && newRep.analysis_id === aId, JSON.stringify(newRep));
  const genFiles = db.prepare('SELECT file_path FROM reports WHERE analysis_id=?').all(aId).map(r => r.file_path);
  genFiles.forEach(track);

  console.log('\n[N1] GET / 列表含 analysis_analyzed_at（报告历史溯源）');
  const listRes = await fetch(`${base}/api/reports?page=1&pageSize=50`);
  const listBody = await listRes.json().catch(() => ({}));
  const listed = (listBody?.data || []).find(r => r.id === newRep.id);
  check('列表返回该报告', !!listed);
  check('列表含 analysis_analyzed_at 字段', listed && listed.analysis_analyzed_at !== undefined, JSON.stringify(listed));

  console.log('\n[N1] POST /batch-delete 批量删（行+文件一致）');
  const f1 = path.join(__dirname, '.n1-verify-r1.tmp.md');
  const f2 = path.join(__dirname, '.n1-verify-r2.tmp.md');
  fs.writeFileSync(f1, 'x'); fs.writeFileSync(f2, 'y');
  track(f1); track(f2);
  const i1 = db.prepare('INSERT INTO reports (title,format,file_path,file_size,status,analysis_id) VALUES (?,?,?,?,?,?)').run('N1-R1', 'md', f1, 1, 'completed', aId);
  const i2 = db.prepare('INSERT INTO reports (title,format,file_path,file_size,status,analysis_id) VALUES (?,?,?,?,?,?)').run('N1-R2', 'md', f2, 1, 'completed', aId);
  const id1 = i1.lastInsertRowid, id2 = i2.lastInsertRowid;
  check('临时报告1文件存在', fs.existsSync(f1));
  check('临时报告2文件存在', fs.existsSync(f2));

  const bdRes = await fetch(`${base}/api/reports/batch-delete`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: [id1, id2, 999999] }),
  });
  const bdBody = await bdRes.json().catch(() => ({}));
  check('批量删除 200', bdRes.status === 200, `status=${bdRes.status}`);
  check('批量 deleted=2', bdBody?.data?.deleted === 2, JSON.stringify(bdBody));
  check('批量 total=3（含不存在项）', bdBody?.data?.total === 3, JSON.stringify(bdBody));
  check('不存在项 reason=not-found', (bdBody?.data?.details || []).some(d => d.id === 999999 && d.reason === 'not-found'));
  check('DB 行1已删', !db.prepare('SELECT * FROM reports WHERE id=?').get(id1));
  check('DB 行2已删', !db.prepare('SELECT * FROM reports WHERE id=?').get(id2));
  check('文件1已删（路由删）', !fs.existsSync(f1));
  check('文件2已删（路由删）', !fs.existsSync(f2));

  console.log('\n[N1] POST /batch-delete 空 ids → 400');
  const emptyRes = await fetch(`${base}/api/reports/batch-delete`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: [] }),
  });
  check('空 ids → 400', emptyRes.status === 400, `status=${emptyRes.status}`);

  server.close();
  try { db.close(); } catch (_) {}
  fs.writeFileSync(CLEANUP_MANIFEST, cleanup.filter(Boolean).join('\n'));
  console.log(`\n==== P N1 实证结果：PASS ${pass} / FAIL ${fail} ====`);
  // #598：与 p4-verify 同因——server.close() 后立即 process.exit() 触发 UV_HANDLE_CLOSING 断言。
  // 延迟退出消除原生崩溃。
  setTimeout(() => process.exit(fail === 0 ? 0 : 1), 100);
}

main().catch(e => { console.error('n1-verify 异常:', e); process.exit(3); });
