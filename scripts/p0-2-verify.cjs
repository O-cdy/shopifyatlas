/**
 * P0-2 实证：生产鉴权中间件（R-总-2）
 * 启动完整 createApp()（真实装配 app.ts 中间件链），以 ENABLE_AUTH=1 +
 * API_AUTH_TOKEN 开启鉴权，验证：
 *   - /api/health 始终放行（探活豁免）
 *   - 其余 /api/* 无令牌 → 401
 *   - 正确令牌（Bearer / ?token= 两种形态）→ 200
 *   - 错误令牌 → 401
 * 使用自建临时库（同 p1/p2/p4 模式），不污染生产库。
 *
 * 注意：ENABLE_AUTH / API_AUTH_TOKEN 必须在 require(app.js) 之前设置——
 * auth.ts 在模块加载期即据环境求值 AUTH_ENABLED。
 */
const fs = require('fs');
const path = require('path');

// ---- 必须在 require 之前设好环境 ----
process.env.ENABLE_AUTH = '1';
process.env.API_AUTH_TOKEN = 'p0-2-test-token';

const ROOT = path.resolve(__dirname, '..');
const TMP_DB = path.join(__dirname, '.p0-2-verify-tmp.db');
process.env.DATABASE_PATH = TMP_DB;

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; console.log(`  ❌ ${name} ${extra}`); }
}

async function main() {
  // 干净临时库
  for (const suffix of ['', '-wal', '-shm']) {
    const f = TMP_DB + suffix;
    try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch (_) {}
  }
  fs.writeFileSync(TMP_DB, '');

  const { createApp } = require(path.join(ROOT, 'server/dist/app.js'));
  const { getDb, initializeDatabase } = require(path.join(ROOT, 'server/dist/database/db.js'));
  getDb();
  initializeDatabase(); // 跑全量迁移，建空表

  const app = createApp();
  const server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const TOKEN = process.env.API_AUTH_TOKEN;

  // ---- 1. 健康检查豁免 ----
  console.log('\n[健康豁免] GET /api/health（无令牌）');
  const health = await fetch(`${base}/api/health`);
  check('health 无令牌 → 200', health.status === 200, `status=${health.status}`);

  // ---- 2. 受保护端点：无令牌 → 401 ----
  console.log('\n[拦截] GET /api/products（无令牌）');
  const noTok = await fetch(`${base}/api/products`);
  check('无令牌 → 401', noTok.status === 401, `status=${noTok.status}`);
  const noBody = await noTok.json().catch(() => ({}));
  check('401 含错误提示', !!noBody?.error, JSON.stringify(noBody));

  // ---- 3. 正确 Bearer 令牌 → 200 ----
  console.log('\n[放行] GET /api/products（Bearer 令牌）');
  const okTok = await fetch(`${base}/api/products`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
  });
  check('Bearer 令牌 → 200', okTok.status === 200, `status=${okTok.status}`);
  const okBody = await okTok.json().catch(() => ({}));
  check('返回产品列表结构', Array.isArray(okBody?.data) || Array.isArray(okBody), JSON.stringify(Object.keys(okBody || {})));

  // ---- 4. 错误令牌 → 401 ----
  console.log('\n[拦截] GET /api/products（错误令牌）');
  const badTok = await fetch(`${base}/api/products`, {
    headers: { Authorization: 'Bearer wrong-token' },
  });
  check('错误令牌 → 401', badTok.status === 401, `status=${badTok.status}`);

  // ---- 5. ?token= 查询形态 → 200 ----
  console.log('\n[放行] GET /api/products?token=...（查询形态）');
  const qTok = await fetch(`${base}/api/products?token=${TOKEN}`);
  check('?token= 令牌 → 200', qTok.status === 200, `status=${qTok.status}`);

  // ---- 6. 错误 ?token= → 401 ----
  console.log('\n[拦截] GET /api/products?token=wrong');
  const qBad = await fetch(`${base}/api/products?token=wrong`);
  check('错误 ?token= → 401', qBad.status === 401, `status=${qBad.status}`);

  server.close();
  try { getDb().close(); } catch (_) {}
  for (const suffix of ['', '-wal', '-shm']) {
    const f = TMP_DB + suffix;
    try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch (_) {}
  }

  console.log(`\n==== P0-2 实证结果：PASS ${pass} / FAIL ${fail} ====`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch(e => { console.error('p0-2-verify 异常:', e); process.exit(3); });
