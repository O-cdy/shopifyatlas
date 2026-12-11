/**
 * P1-1 实证：补手动 CRUD 端点（R-总-7）
 * 启动完整 createApp()（真实装配 app.ts 中间件链），鉴权默认关闭（不污染 dev），
 * 用自建临时库跑全量迁移（同 p1/p2/p4/p0-2 模式），验证：
 *   1. POST /api/products            手动创建产品 → 201
 *   2. POST /api/products/:id/variants 手动创建变体 → 201（含初始价史）
 *   3. PUT  /api/products/:id/variants/:vid 编辑变体 → 200
 *   4. DELETE /api/products/:id/variants/:vid 删除变体 → 200
 *   5. POST /api/blogs             手动创建博客 → 201
 *   6. POST /api/analysis          手动创建分析（不触发 Analyzer）→ 201
 *   7. POST /api/reports           手动创建报告 → 201
 *   8. PUT  /api/reports/:id      编辑报告 → 200
 * 使用自建临时库，不污染生产库；结尾清理 temp 文件。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const TMP_DB = path.join(__dirname, '.p1-1-verify-tmp.db');
// 鉴权保持默认关闭（不设置 ENABLE_AUTH），模拟本地 dev 不被锁死。

process.env.DATABASE_PATH = TMP_DB;

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; console.log(`  ❌ ${name} ${extra}`); }
}
async function j(res) { try { return await res.json(); } catch { return {}; } }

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
  initializeDatabase(); // 跑全量迁移，建空表（迁移 001 播种 brands，id=1=Bluetti）

  const app = createApp();
  const server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const P = (p, o, b) => fetch(`${base}${p}`, { method: o, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });

  // ---- 1. 创建产品 ----（品牌 id=1 应为迁移 001 播种的 Bluetti）
  console.log('\n[创建] POST /api/products');
  const pRes = await P('/api/products', 'POST', {
    brandId: 1, name: 'P1-1 Test Product', category: '便携电源', sub_category: '交流逆变器',
    type: '单品', price: 199.0, original_price: 249.0, capacity_kwh: 1.0, power_watt: 1000,
    region: 'US', spec_type: '交流逆变器', url: 'https://example.com/p/p1-1-test',
  });
  const pBody = await j(pRes);
  check('创建产品 → 201', pRes.status === 201, `status=${pRes.status}`);
  const productId = pBody?.product?.id;
  check('返回新建产品 id', typeof productId === 'number' && productId > 0, JSON.stringify(pBody)?.slice?.(0, 120));
  check('产品名正确落库', pBody?.product?.name === 'P1-1 Test Product');

  // ---- 2. 创建变体 ----
  console.log('\n[创建] POST /api/products/:id/variants');
  let variantId = null;
  if (productId) {
    const vRes = await P(`/api/products/${productId}/variants`, 'POST', {
      title: 'P1-1 Variant A', sku: 'SKU-A', price: 199.0, compare_at_price: 249.0, currency: 'USD', available: 1, option1: 'Black',
    });
    const vBody = await j(vRes);
    check('创建变体 → 201', vRes.status === 201, `status=${vRes.status}`);
    variantId = vBody?.variant?.id;
    check('返回变体 id', typeof variantId === 'number' && variantId > 0, JSON.stringify(vBody)?.slice?.(0, 120));

    // 初始价史应已写入（前端价史视图非空）
    const hRes = await fetch(`${base}/api/products/${productId}/variants/${variantId}/price-history`);
    const hBody = await j(hRes);
    check('变体初始价史 ≥1 条', (hBody?.count ?? 0) >= 1, JSON.stringify(hBody)?.slice?.(0, 120));

    // ---- 3. 编辑变体 ----
    console.log('\n[编辑] PUT /api/products/:id/variants/:vid');
    const eRes = await P(`/api/products/${productId}/variants/${variantId}`, 'PUT', { price: 179.0, available: 0 });
    const eBody = await j(eRes);
    check('编辑变体 → 200', eRes.status === 200, `status=${eRes.status}`);
    check('变体价格已更新', eBody?.variant?.price === 179.0, JSON.stringify(eBody)?.slice?.(0, 120));

    // ---- 4. 删除变体 ----
    console.log('\n[删除] DELETE /api/products/:id/variants/:vid');
    const dRes = await fetch(`${base}/api/products/${productId}/variants/${variantId}`, { method: 'DELETE' });
    const dBody = await j(dRes);
    check('删除变体 → 200', dRes.status === 200, `status=${dRes.status}`);
    check('变体标记已删除', dBody?.data?.deleted === true, JSON.stringify(dBody)?.slice?.(0, 120));
  } else {
    check('创建变体（依赖产品创建）', false, 'productId 缺失');
  }

  // ---- 5. 创建博客 ----
  console.log('\n[创建] POST /api/blogs');
  const bRes = await P('/api/blogs', 'POST', {
    brand_id: 1, region: 'US', language: 'en', url: 'https://example.com/blog/p1-1-unique',
    title: 'P1-1 Test Blog', excerpt: 'excerpt', published_at: '2026-07-28',
  });
  const bBody = await j(bRes);
  check('创建博客 → 201', bRes.status === 201, `status=${bRes.status}`);
  check('返回博客 id', typeof bBody?.data?.id === 'number' && bBody?.data?.id > 0, JSON.stringify(bBody)?.slice?.(0, 120));
  check('博客语言已小写归一', bBody?.data?.language === 'en', JSON.stringify(bBody?.data?.language));

  // 重复 url → 409
  const bDup = await P('/api/blogs', 'POST', { brand_id: 1, region: 'US', language: 'en', url: 'https://example.com/blog/p1-1-unique' });
  check('重复 url 博客 → 409', bDup.status === 409, `status=${bDup.status}`);

  // ---- 6. 创建分析（不触发 Analyzer）----
  console.log('\n[创建] POST /api/analysis');
  const aRes = await P('/api/analysis', 'POST', { matrix: [{ x: 1 }], insights: ['i1'], recommendations: 'manual' });
  const aBody = await j(aRes);
  check('创建分析 → 201', aRes.status === 201, `status=${aRes.status}`);
  check('返回分析 id', typeof aBody?.data?.id === 'number' && aBody?.data?.id > 0, JSON.stringify(aBody)?.slice?.(0, 120));
  check('matrix 原样回显', JSON.stringify(aBody?.data?.matrix) === '[{"x":1}]', JSON.stringify(aBody?.data?.matrix));

  // ---- 7. 创建报告 ----
  console.log('\n[创建] POST /api/reports');
  const rRes = await P('/api/reports', 'POST', { title: 'P1-1 Manual Report', format: 'md', status: 'manual', analysis_id: aBody?.data?.id });
  const rBody = await j(rRes);
  check('创建报告 → 201', rRes.status === 201, `status=${rRes.status}`);
  const reportId = rBody?.data?.id;
  check('返回报告 id', typeof reportId === 'number' && reportId > 0, JSON.stringify(rBody)?.slice?.(0, 120));
  check('报告溯源 analysis_id 已关联', rBody?.data?.analysis_id === aBody?.data?.id, JSON.stringify(rBody?.data?.analysis_id));

  // ---- 8. 编辑报告 ----
  console.log('\n[编辑] PUT /api/reports/:id');
  const eR = await P(`/api/reports/${reportId}`, 'PUT', { title: 'P1-1 Manual Report (edited)', status: 'completed' });
  const eRBody = await j(eR);
  check('编辑报告 → 200', eR.status === 200, `status=${eR.status}`);
  check('报告标题已更新', eRBody?.data?.title === 'P1-1 Manual Report (edited)', JSON.stringify(eRBody?.data?.title));

  // 参数校验：缺 title → 400
  const noTitle = await P('/api/reports', 'POST', { format: 'md' });
  check('报告缺 title → 400', noTitle.status === 400, `status=${noTitle.status}`);
  // 参数校验：非法 format → 400
  const badFmt = await P('/api/reports', 'POST', { title: 'x', format: 'docx' });
  check('报告非法 format → 400', badFmt.status === 400, `status=${badFmt.status}`);

  server.close();
  try { getDb().close(); } catch (_) {}
  for (const suffix of ['', '-wal', '-shm']) {
    const f = TMP_DB + suffix;
    try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch (_) {}
  }

  console.log(`\n==== P1-1 实证结果：PASS ${pass} / FAIL ${fail} ====`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch(e => { console.error('p1-1-verify 异常:', e); process.exit(3); });
