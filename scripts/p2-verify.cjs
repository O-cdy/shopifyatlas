/* P2 实证验证：拆分后的 bulkInsert 链路是否写对各表 + 幂等。
 * CI 自洽（P0-3 / R-总-8）：不再依赖 data/db/intelligence.db（.gitignore 忽略 data/）。
 * 自建全新临时库跑全量迁移（同 pN1 模式），迁移 001 已播种 brands（Bluetti=1）。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const TMP_DB = path.join(ROOT, 'scripts/.p2-verify-tmp.db');

// 1) 全新空库 → initializeDatabase 跑全量迁移
for (const s of ['', '-wal', '-shm']) {
  try { if (fs.existsSync(TMP_DB + s)) fs.unlinkSync(TMP_DB + s); } catch {}
}
fs.writeFileSync(TMP_DB, '');
process.env.DATABASE_PATH = TMP_DB;

const { getDb, initializeDatabase } = require(path.join(ROOT, 'server/dist/database/db.js'));
getDb();
initializeDatabase(); // 跑全量迁移（getDb 本身不跑迁移）

const counts = (db) => {
  const c = (t) => db.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n;
  return {
    products: c('products'),
    product_variants: c('product_variants'),
    price_history: c('price_history'),
    variant_price_history: c('variant_price_history'),
    blogs: c('blogs'),
    product_blogs: c('product_blogs'),
  };
};

const mkProduct = (id, withVariants) => {
  const base = {
    brandId: 1, // Bluetti
    brand_id: 1,
    sourceProductId: `p2v-${id}`,
    source_product_id: `p2v-${id}`,
    name: `P2 Verify Product ${id}`,
    url: `https://p2verify.example.com/p/${id}`,
    category: 'Power Station',
    subCategory: 'Portable',
    type: 'normal',
    region: 'US',
    currency: 'USD',
    capacityKwh: 1.0,
    price: 1000 + id,
    originalPrice: 1200 + id,
    specs: { outputPower: '1000W' },
    description: 'verify',
    images: ['https://img/x.jpg'],
    seoKeywords: ['k1', 'k2'],
    qualityFlags: [],
    blogs: [
      { title: `B${id}-1`, url: `https://p2verify.example.com/blog/${id}-1`, locale: 'en-US', summary: 's1', publishDate: '2026-01-01' },
      { title: `B${id}-2`, url: `https://p2verify.example.com/blog/${id}-2`, locale: 'en-US', summary: 's2', publishDate: '2026-01-02' },
      { title: `B${id}-3`, url: `https://p2verify.example.com/blog/${id}-3`, locale: 'en-US', summary: 's3', publishDate: '2026-01-03' },
    ],
  };
  if (withVariants) {
    base.variants = [
      { sourceVariantId: `v-${id}-1`, title: `Var ${id} A`, sku: `SKU-${id}-A`, price: 1000 + id, compareAtPrice: 1200 + id, available: true, position: 1, option1: 'Black', sourceData: { x: 1 } },
      { sourceVariantId: `v-${id}-2`, title: `Var ${id} B`, sku: `SKU-${id}-B`, price: 1100 + id, compareAtPrice: 1300 + id, available: false, position: 2, option1: 'White', sourceData: { x: 2 } },
    ];
  } else {
    // 无真实变体 → 应合成 1 条派生变体
    base.price = 999 + id;
  }
  return base;
};

const { ProductRepository } = require(path.join(ROOT, 'server/dist/database/repositories/ProductRepository.js'));
const Database = require('better-sqlite3');
const db = new Database(TMP_DB);
db.pragma('foreign_keys = ON');

const before = counts(db);
console.log('BEFORE:', JSON.stringify(before));

let runErr = null;
try {
  const n = ProductRepository.bulkInsert([mkProduct('AAA', true), mkProduct('BBB', false)]);
  console.log('bulkInsert returned count =', n);
} catch (e) {
  runErr = e;
}

if (runErr) {
  console.log('THROW:', runErr.message);
  process.exitCode = 1;
  try { db.close(); } catch (_) {}
  try { fs.unlinkSync(TMP_DB); fs.unlinkSync(TMP_DB + '-wal'); fs.unlinkSync(TMP_DB + '-shm'); } catch {}
  process.exit(1);
}

const after1 = counts(db);
console.log('AFTER RUN1:', JSON.stringify(after1));

// 幂等：第二次同数据跑，各表增量应为 0
try {
  ProductRepository.bulkInsert([mkProduct('AAA', true), mkProduct('BBB', false)]);
} catch (e) {
  console.log('THROW RUN2:', e.message);
  process.exitCode = 1;
}
const after2 = counts(db);
console.log('AFTER RUN2:', JSON.stringify(after2));

const d1 = {};
const d2 = {};
for (const k of Object.keys(after1)) { d1[k] = after1[k] - before[k]; d2[k] = after2[k] - after1[k]; }
console.log('DELTA RUN1:', JSON.stringify(d1));
console.log('DELTA RUN2:', JSON.stringify(d2));

const checks = [];
const expect = (name, cond, detail) => checks.push({ name, pass: !!cond, detail });
expect('products +2', d1.products === 2, `got ${d1.products}`);
expect('product_variants >=3', d1.product_variants >= 3, `got ${d1.product_variants}`);
expect('price_history +2', d1.price_history === 2, `got ${d1.price_history}`);
expect('variant_price_history >=3', d1.variant_price_history >= 3, `got ${d1.variant_price_history}`);
expect('blogs +6 (3+3)', d1.blogs === 6, `got ${d1.blogs}`);
expect('product_blogs +6', d1.product_blogs === 6, `got ${d1.product_blogs}`);
expect('IDEMPOTENT: run2 products 0', d2.products === 0, `got ${d2.products}`);
expect('IDEMPOTENT: run2 variants 0', d2.product_variants === 0, `got ${d2.product_variants}`);
expect('IDEMPOTENT: run2 blogs 0', d2.blogs === 0, `got ${d2.blogs}`);
expect('IDEMPOTENT: run2 product_blogs 0', d2.product_blogs === 0, `got ${d2.product_blogs}`);

let allPass = true;
for (const c of checks) {
  console.log(`${c.pass ? 'PASS' : 'FAIL'} - ${c.name} (${c.detail})`);
  if (!c.pass) allPass = false;
}
console.log(allPass ? 'ALL PASS' : 'SOME FAIL');
process.exitCode = allPass ? 0 : 1;
try { db.close(); } catch (_) {}

try { fs.unlinkSync(TMP_DB); fs.unlinkSync(TMP_DB + '-wal'); fs.unlinkSync(TMP_DB + '-shm'); } catch {}
