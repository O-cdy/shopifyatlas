/**
 * P4 实证：报告 / 分析结果 删除端点
 * CI 自洽（P0-3 / R-总-8）：不再复制 data/db/intelligence.db（.gitignore 忽略 data/）。
 * 自建全新临时库跑全量迁移（同 pN1 模式），测试数据均由本脚本自造。
 */
const fs = require('fs');
const path = require('path');
const express = require('express');

const ROOT = path.resolve(__dirname, '..');
const TMP_DB = path.join(__dirname, '.p4-verify-tmp.db');

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; console.log(`  ❌ ${name} ${extra}`); }
}

async function main() {
  // 全新空库 → initializeDatabase 跑全量迁移
  for (const suffix of ['', '-wal', '-shm']) {
    const f = TMP_DB + suffix;
    try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch (_) {}
  }
  fs.writeFileSync(TMP_DB, '');
  // 指向临时库，必须在 require 路由前设置（db.js 在 getDb() 时读取）
  process.env.DATABASE_PATH = TMP_DB;

  const reportsRouter = require(path.join(ROOT, 'server/dist/routes/reports.js')).default;
  const analysisRouter = require(path.join(ROOT, 'server/dist/routes/analysis.js')).default;
  const { getDb, initializeDatabase } = require(path.join(ROOT, 'server/dist/database/db.js'));
  getDb();
  initializeDatabase(); // 跑全量迁移（getDb 本身不跑迁移）

  const app = express();
  app.use(express.json());
  app.use('/api/reports', reportsRouter);
  app.use('/api/analysis', analysisRouter);

  const server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  // ---------- 报告删除 ----------
  console.log('\n[报告] DELETE /api/reports/:id');
  const db = getDb();
  // 造一条临时报告，指向一个真实临时文件
  const tmpFile = path.join(__dirname, '.p4-verify-report.tmp.html');
  fs.writeFileSync(tmpFile, '<html>p4-verify</html>');
  const ins = db.prepare(`INSERT INTO reports (title, format, file_path, file_size, status) VALUES (?,?,?,?,?)`)
    .run('P4-Verify-Report', 'html', tmpFile, 100, 'completed');
  const repId = ins.lastInsertRowid;
  check('插入临时报告', !!repId);
  check('临时文件已存在', fs.existsSync(tmpFile));

  const delRes = await fetch(`${base}/api/reports/${repId}`, { method: 'DELETE' });
  const delBody = await delRes.json().catch(() => ({}));
  check('删除返回 200', delRes.status === 200, `status=${delRes.status}`);
  check('返回 deleted=true', delBody?.data?.deleted === true, JSON.stringify(delBody));
  check('DB 行已删除', !db.prepare('SELECT * FROM reports WHERE id=?').get(repId));
  check('磁盘文件已删除', !fs.existsSync(tmpFile));

  // 404：不存在
  const nfRes = await fetch(`${base}/api/reports/999999`, { method: 'DELETE' });
  check('不存在→404', nfRes.status === 404, `status=${nfRes.status}`);

  // 文件已缺失时不报错（仍删行）
  const ins2 = db.prepare(`INSERT INTO reports (title, format, file_path, status) VALUES (?,?,?,?)`)
    .run('P4-Verify-NoFile', 'md', path.join(__dirname, '.p4-missing.md'), 'completed');
  const repId2 = ins2.lastInsertRowid;
  const del2 = await fetch(`${base}/api/reports/${repId2}`, { method: 'DELETE' });
  check('文件缺失仍删行 200', del2.status === 200, `status=${del2.status}`);
  check('缺失文件行已删', !db.prepare('SELECT * FROM reports WHERE id=?').get(repId2));

  // ---------- 分析结果删除 ----------
  console.log('\n[分析] DELETE /api/analysis/:id');
  const aIns = db.prepare(`INSERT INTO analysis_results (matrix, insights, recommendations) VALUES (?,?,?)`)
    .run('{"x":1}', '[]', 'test');
  const aId = aIns.lastInsertRowid;
  check('插入临时分析', !!aId);

  const aDel = await fetch(`${base}/api/analysis/${aId}`, { method: 'DELETE' });
  const aBody = await aDel.json().catch(() => ({}));
  check('分析删除返回 200', aDel.status === 200, `status=${aDel.status}`);
  check('分析返回 deleted=true', aBody?.data?.deleted === true, JSON.stringify(aBody));
  check('分析行已删除', !db.prepare('SELECT * FROM analysis_results WHERE id=?').get(aId));

  const aNf = await fetch(`${base}/api/analysis/999999`, { method: 'DELETE' });
  check('分析不存在→404', aNf.status === 404, `status=${aNf.status}`);

  // P0-1 回归（R-总-1）：被报告 analysis_id 引用的分析，删除不被 NO ACTION FK 阻断；
  // 报告保留、analysis_id 置 NULL（SET NULL 语义）。
  console.log('\n[分析] DELETE 被报告引用的分析（FK 解链）');
  const aIns2 = db.prepare(`INSERT INTO analysis_results (matrix, insights, recommendations) VALUES (?,?,?)`)
    .run('{"y":2}', '[]', 'fk-test');
  const aId2 = aIns2.lastInsertRowid;
  const rIns = db.prepare(`INSERT INTO reports (title, format, file_path, status, analysis_id) VALUES (?,?,?,?,?)`)
    .run('P0-1-FK-Report', 'md', path.join(__dirname, '.p0-1-nonexist.md'), 'completed', aId2);
  const rId = rIns.lastInsertRowid;
  const aDel2 = await fetch(`${base}/api/analysis/${aId2}`, { method: 'DELETE' });
  check('被引用分析删除返回 200（FK 未阻断）', aDel2.status === 200, `status=${aDel2.status}`);
  check('分析行已删除', !db.prepare('SELECT * FROM analysis_results WHERE id=?').get(aId2));
  const repAfter = db.prepare('SELECT * FROM reports WHERE id=?').get(rId);
  check('报告行保留', !!repAfter);
  check('报告 analysis_id 已置 NULL', repAfter && repAfter.analysis_id === null, JSON.stringify(repAfter));
  db.prepare('DELETE FROM reports WHERE id=?').run(rId); // 清理本测试行

  server.close();
  // 关闭 DB 连接，释放文件锁（Windows 下连接未关闭时 unlink 会 EBUSY）
  try { getDb().close(); } catch (_) {}
  // 清理临时 DB 副本
  for (const suffix of ['', '-wal', '-shm']) {
    const f = TMP_DB + suffix;
    try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch (_) {}
  }

  console.log(`\n==== P4 实证结果：PASS ${pass} / FAIL ${fail} ====`);
  // #598：Node 25 + better-sqlite3@13 下，server.close() 后句柄仍处 CLOSING 态，
  // 立即 process.exit() 会触发 libuv `UV_HANDLE_CLOSING` 断言（exit 3221226505，内部断言仍全过）。
  // 延迟退出让 libuv 完成句柄关闭，消除原生崩溃。
  setTimeout(() => process.exit(fail === 0 ? 0 : 1), 100);
}

main().catch(e => { console.error('p4-verify 异常:', e); process.exit(3); });
