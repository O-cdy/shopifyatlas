// dedup 命名空间不变式核验（回归检查工具）
// 用途：任何数据修复 / 重爬前后都跑一次，确认不变式成立。
// 不变式：
//   I1  source_product_id 要么是 NULL 要么是纯数字（≥6 位）
//   I2  dedup_key 的 P: 通道只承载纯数字 ID
//   I3  (brand_id, dedup_key) 无重复
//   I4  无孤儿子记录（variants / price_history / variant_price_history / product_blogs）
//   I5  脏行特征不复现：source_product_id == URL handle 的伪 ID
import Database from 'better-sqlite3';

const dbPath = process.argv[2] || 'data/db/intelligence.db';
const db = new Database(dbPath, { readonly: true, timeout: 30000 });

const q = (sql, ...p) => db.prepare(sql).get(...p);
const all = (sql, ...p) => db.prepare(sql).all(...p);

const handleOf = (u) => {
  try {
    const p = new URL(u).pathname.split('/').filter(Boolean);
    return (p[p.length - 1] || '').toLowerCase();
  } catch {
    return '';
  }
};

console.log(`=== dedup 不变式核验 · ${dbPath} ===`);

const total = q('SELECT count(*) c FROM products').c;
console.log(`  products 总数 = ${total}`);

// I1
const i1 = q(`SELECT count(*) c FROM products
  WHERE source_product_id IS NOT NULL
    AND (typeof(source_product_id) != 'text' OR source_product_id NOT GLOB '[0-9]*[0-9]'
         OR length(source_product_id) < 6)`).c;
console.log(`  I1 非数字 source_product_id = ${i1}  ${i1 === 0 ? '✅' : '❌'}`);

// I2
const pRows = all(`SELECT id, dedup_key FROM products WHERE dedup_key LIKE 'P:%'`);
const i2 = pRows.filter((r) => !/^P:\d{6,}$/.test(r.dedup_key)).length;
console.log(`  I2 P: 通道非数字 = ${i2} / ${pRows.length}  ${i2 === 0 ? '✅' : '❌'}`);

// I3
const i3 = all(`SELECT brand_id, dedup_key, count(*) n FROM products
  GROUP BY brand_id, dedup_key HAVING n > 1`);
console.log(`  I3 重复 (brand_id,dedup_key) 组 = ${i3.length}  ${i3.length === 0 ? '✅' : '❌'}`);
for (const r of i3.slice(0, 5)) console.log(`      brand=${r.brand_id} dk=${r.dedup_key} ×${r.n}`);

// I4
const orphans = {
  variants: q(`SELECT count(*) c FROM product_variants v
    LEFT JOIN products p ON p.id = v.product_id WHERE p.id IS NULL`).c,
  priceHistory: q(`SELECT count(*) c FROM price_history h
    LEFT JOIN products p ON p.id = h.product_id WHERE p.id IS NULL`).c,
  variantPriceHistory: q(`SELECT count(*) c FROM variant_price_history h
    LEFT JOIN product_variants v ON v.id = h.variant_id WHERE v.id IS NULL`).c,
  blogs: q(`SELECT count(*) c FROM product_blogs b
    LEFT JOIN products p ON p.id = b.product_id WHERE p.id IS NULL`).c,
};
const i4bad = Object.values(orphans).some((v) => v > 0);
console.log(`  I4 孤儿子记录 = ${JSON.stringify(orphans)}  ${i4bad ? '❌' : '✅'}`);

// I5
const pAll = all(`SELECT id, dedup_key, url FROM products WHERE dedup_key LIKE 'P:%'`);
const i5 = pAll.filter((r) => {
  const h = handleOf(r.url);
  return h && r.dedup_key.slice(2) === h;
});
console.log(`  I5 伪数字 ID(spid==URL handle) = ${i5.length}  ${i5.length === 0 ? '✅' : '⚠️'}`);
for (const r of i5.slice(0, 6)) console.log(`      #${r.id} ${r.dedup_key}  ${(r.url || '').slice(0, 66)}`);

// 通道分布
const dist = all(`SELECT substr(dedup_key, 1, instr(dedup_key, ':') ) k, count(*) n
  FROM products GROUP BY k ORDER BY n DESC`);
console.log(`  dedup 前缀分布 = ${JSON.stringify(dist)}`);

// 无效价格点
const zero = q(`SELECT count(*) c FROM price_history WHERE price IS NULL OR price = 0`).c;
console.log(`  price_history 无效点(0/NULL) = ${zero}`);

const ok = i1 === 0 && i2 === 0 && i3.length === 0 && !i4bad;
console.log(`\n  总判定: ${ok ? '✅ 不变式全部成立' : '❌ 存在违约'}${i5.length ? '（I5 为告警项，非阻断）' : ''}`);

db.close();
process.exit(ok ? 0 : 1);
