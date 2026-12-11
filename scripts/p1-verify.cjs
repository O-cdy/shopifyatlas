/* P1 实证：临时 express 挂载已编译 products 路由，真实打 DELETE / batch-delete / export。
 * CI 自洽（P0-3 / R-总-8）：不再依赖 data/db/intelligence.db（.gitignore 忽略 data/，
 * 干净 checkout 无此文件）。改为自建全新临时库跑全量迁移（同 pN1 模式），
 * 再用 ProductRepository.bulkInsert 播种合成数据，任何环境均可通过。
 */
const fs = require('fs');
const path = require('path');
const express = require('express');
const Database = require('better-sqlite3');

const ROOT = path.resolve(__dirname, '..');
const TMP_DB = path.join(ROOT, 'scripts/.p1-verify-tmp.db');

// 全新空库 → initializeDatabase 跑全量迁移（含 brands 播种，Bluetti=1）
for (const s of ['', '-wal', '-shm']) {
  try { if (fs.existsSync(TMP_DB + s)) fs.unlinkSync(TMP_DB + s); } catch {}
}
fs.writeFileSync(TMP_DB, '');
process.env.DATABASE_PATH = TMP_DB;

const { getDb, initializeDatabase } = require(path.join(ROOT, 'server/dist/database/db.js'));
getDb();
initializeDatabase(); // 跑全量迁移（getDb 本身不跑迁移）

// 播种 3 个合成产品（含变体 + 价史 + 博客），满足 DELETE / 批量删 / 导出全链路：
// 删 1（单删）+ 删 1（批量删）后仍剩 1，保证导出 CSV/JSON 有数据行。
const { ProductRepository } = require(path.join(ROOT, 'server/dist/database/repositories/ProductRepository.js'));
function seedProduct(id) {
  return {
    brandId: 1, brand_id: 1,
    sourceProductId: `p1v-${id}`, source_product_id: `p1v-${id}`,
    name: `P1 Verify Product ${id}`,
    url: `https://p1verify.example.com/p/${id}`,
    category: 'Power Station', subCategory: 'Portable', type: 'normal',
    region: 'US', currency: 'USD', capacityKwh: 1.0,
    price: 1000, originalPrice: 1200,
    specs: { outputPower: '1000W' }, description: 'verify',
    images: ['https://img/x.jpg'], seoKeywords: ['k1'], qualityFlags: [],
    blogs: [{ title: `B-${id}`, url: `https://p1verify.example.com/blog/${id}`, locale: 'en-US', summary: 's', publishDate: '2026-01-01' }],
    variants: [
      { sourceVariantId: `v-${id}-1`, title: `Var ${id} A`, sku: `SKU-${id}-A`, price: 1000, compareAtPrice: 1200, available: true, position: 1, option1: 'Black', sourceData: { x: 1 } },
    ],
  };
}
ProductRepository.bulkInsert([seedProduct('A'), seedProduct('B'), seedProduct('C')]);

const db = new Database(TMP_DB);

function childCounts(id) {
  return {
    variants: db.prepare('SELECT COUNT(*) c FROM product_variants WHERE product_id=?').get(id).c,
    priceHistory: db.prepare('SELECT COUNT(*) c FROM price_history WHERE product_id=?').get(id).c,
    variantPriceHistory: db.prepare('SELECT COUNT(*) c FROM variant_price_history WHERE product_id=?').get(id).c,
    productBlogs: db.prepare('SELECT COUNT(*) c FROM product_blogs WHERE product_id=?').get(id).c,
    blogs: db.prepare(`SELECT COUNT(*) c FROM blogs WHERE id IN (SELECT blog_id FROM product_blogs WHERE product_id=?)`).get(id).c,
  };
}

(async () => {
  const { default: productsRouter } = require(path.join(ROOT, 'server/dist/routes/products.js'));
  const app = express();
  app.use(express.json());
  app.use('/api/products', productsRouter);

  const server = app.listen(3939, async () => {
    const base = 'http://localhost:3939/api/products';
    const checks = [];
    const check = (n, p, d) => checks.push({ n, p: !!p, d });

    try {
      // 选一个真实有变体+价史的产品
      const target = db.prepare('SELECT p.id FROM products p JOIN product_variants v ON v.product_id=p.id WHERE p.is_active=1 GROUP BY p.id HAVING COUNT(v.id)>0 LIMIT 1').get();
      const id = target.id;
      const before = childCounts(id);
      check('目标产品有子表数据', before.variants > 0 && before.priceHistory > 0, JSON.stringify(before));

      // DELETE 单条 → 应级联清子表
      const delRes = await fetch(`${base}/${id}`, { method: 'DELETE' });
      const delJson = await delRes.json();
      check('DELETE 返回 deleted=true', delRes.ok && delJson?.data?.deleted === true, JSON.stringify(delJson));
      const after = childCounts(id);
      check('级联清 product_variants', after.variants === 0, `variants=${after.variants}`);
      check('级联清 price_history', after.priceHistory === 0, `ph=${after.priceHistory}`);
      check('级联清 variant_price_history', after.variantPriceHistory === 0, `vph=${after.variantPriceHistory}`);
      check('级联清 product_blogs', after.productBlogs === 0, `pb=${after.productBlogs}`);
      const stillExists = db.prepare('SELECT id FROM products WHERE id=?').get(id);
      check('产品行已删除', !stillExists, `exists=${!!stillExists}`);

      // 不存在的 ID → 404
      const miss = await fetch(`${base}/999999`, { method: 'DELETE' });
      check('删除不存在→404', miss.status === 404, `status=${miss.status}`);

      // 批量删除：含 1 个真实 + 1 个不存在
      const real2 = db.prepare('SELECT id FROM products WHERE is_active=1 LIMIT 1').get().id;
      const bdRes = await fetch(`${base}/batch-delete`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [real2, 999999] }),
      });
      const bdJson = await bdRes.json();
      check('批量删除 deleted=1', bdRes.ok && bdJson?.data?.deleted === 1, JSON.stringify(bdJson));
      check('批量删除明细含不存在原因', Array.isArray(bdJson?.data?.details) && bdJson.data.details.some(x => x.id === 999999 && x.ok === false), JSON.stringify(bdJson?.data?.details));
      const goneReal2 = db.prepare('SELECT id FROM products WHERE id=?').get(real2);
      check('批量删除真实行已删', !goneReal2, `exists=${!!goneReal2}`);

      // 空 ids → 400
      const empty = await fetch(`${base}/batch-delete`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: [] }),
      });
      check('空 ids→400', empty.status === 400, `status=${empty.status}`);

      // 导出 CSV（BOM + 表头 + 数据行）
      // 注意：用原始字节校验 BOM（EF BB BF），fetch().text() 会被 undici 解码环节影响首字符，不可靠。
      const exp = await fetch(`${base}/export`);
      const expBuf = Buffer.from(await exp.arrayBuffer());
      const hasBom = expBuf[0] === 0xEF && expBuf[1] === 0xBB && expBuf[2] === 0xBF;
      check('导出 200 + text/csv', exp.ok && /text\/csv/.test(exp.headers.get('content-type') || ''), `status=${exp.status}`);
      check('CSV 含 UTF-8 BOM(EF BB BF)', hasBom, `bytes=${expBuf[0].toString(16)} ${expBuf[1].toString(16)} ${expBuf[2].toString(16)}`);
      const csv = expBuf.toString('utf-8'); // Node Buffer.toString 保留 BOM 于字符串首
      const csvText = csv.charCodeAt(0) === 0xFEFF ? csv.slice(1) : csv;
      const lines = csvText.split('\r\n');
      check('CSV 表头含"产品名称"', lines[0].includes('产品名称'), lines[0].slice(0, 40));
      check('CSV 有数据行(>0)', lines.length > 1, `lines=${lines.length}`);
      check('CSV 数据行含变体数列', lines[1].split(',').length >= 17, `cols=${lines[1].split(',').length}`);

      // 导出 JSON 格式
      const expJ = await fetch(`${base}/export?format=json`);
      const js = await expJ.json();
      check('导出 JSON 为数组', Array.isArray(js) && js.length > 0, `len=${Array.isArray(js) ? js.length : 'n/a'}`);

    } catch (e) {
      check('实证脚本未抛异常', false, 'EXCEPTION: ' + e.message);
    }

    server.close();
    let all = true;
    for (const c of checks) { console.log(`${c.p ? 'PASS' : 'FAIL'} | ${c.n} | ${c.d}`); if (!c.p) all = false; }
    console.log(all ? 'P1 BACKEND ALL PASS' : 'P1 BACKEND SOME FAIL');
    process.exitCode = all ? 0 : 1;
    try { db.close(); } catch (_) {}
    try { fs.unlinkSync(TMP_DB); fs.unlinkSync(TMP_DB + '-wal'); fs.unlinkSync(TMP_DB + '-shm'); } catch {}
  });
})();
