// 生产库一致性备份（数据操作前的安全网）
// 用 VACUUM INTO：以 readonly 打开源库产出完整一致性快照（含 WAL 中已提交的数据），
// 不干扰在线服务、不需要停机、不需要手动 checkpoint。
//
// 用法:
//   node scripts/backup_db.mjs                 # 默认 data/db/intelligence_bk_<ISO时间戳>.db
//   node scripts/backup_db.mjs pre021          # 生成 ..._pre021_<时间戳>.db
import Database from 'better-sqlite3';
import fs from 'fs';

const tag = process.argv[2] ? `_${process.argv[2]}` : '';
const SRC = process.argv[3] || 'data/db/intelligence.db';
const stamp = new Date().toISOString().slice(0, 19).replace(/[:]/g, '-');
const OUT = `data/db/intelligence_bk${tag}_${stamp}.db`;

if (!fs.existsSync(SRC)) {
  console.error(`源库不存在: ${SRC}`);
  process.exit(1);
}

const t0 = Date.now();
const src = new Database(SRC, { readonly: true, timeout: 30000 });
src.exec(`VACUUM INTO '${OUT.replace(/\\/g, '/')}'`);
const rows = src.prepare('SELECT count(*) c FROM products').get().c;
src.close();

const size = fs.statSync(OUT).size;
console.log(`✅ 备份完成: ${OUT}`);
console.log(`   大小 ${(size / 1048576).toFixed(1)} MB · products=${rows} · 耗时 ${Date.now() - t0}ms`);

// 校验：备份可打开且行数一致（防止产出半截文件）
const chk = new Database(OUT, { readonly: true });
const chkRows = chk.prepare('SELECT count(*) c FROM products').get().c;
chk.close();
if (chkRows !== rows) {
  console.error(`❌ 备份校验失败: 源 ${rows} 行 vs 备份 ${chkRows} 行`);
  process.exit(1);
}
console.log(`   校验通过: 备份 ${chkRows} 行 == 源 ${rows} 行`);
