/**
 * P0（#645）dedup_key 命名空间不变式 —— 回归测试
 *
 * 锁死两条铁律（任一条破坏 → 唯一索引失效 → 重复行静默累积，Anker 曾累积 941 条副本）：
 *   1. `P:` 前缀只承载 Shopify 数字产品 ID（6 位以上纯数字）
 *   2. handle / MPN 一律走 `H:` 通道，url 走 `U:` 通道
 *
 * 其中「跑真实迁移 020 SQL」的用例尤为关键：020 若缺碰撞保护，会在唯一索引上
 * 抛异常 → 迁移失败 → **服务启动即崩**。此处用真实 SQLite 复现该场景。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { isShopifyNumericId, computeDedupKey, handleFromUrl } from '@cia/shared';

const MIGRATION = path.resolve(
  __dirname,
  '../../../src/database/migrations/020_dedup_namespace_normalize.sql'
);
const MIGRATION_021 = path.resolve(
  __dirname,
  '../../../src/database/migrations/021_dedup_numeric_sku_normalize.sql'
);

let db: Database.Database;

const makeDb = () => {
  const d = new Database(':memory:');
  d.exec(`
    CREATE TABLE products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      brand_id INTEGER NOT NULL,
      name TEXT,
      source_product_id TEXT,
      source_handle TEXT,
      source_sku TEXT,
      url TEXT,
      dedup_key TEXT,
      is_active INTEGER NOT NULL DEFAULT 1
    );
    CREATE UNIQUE INDEX uq_products_brand_dedup ON products(brand_id, dedup_key);
  `);
  return d;
};

const insert = (row: Partial<{
  brand_id: number; name: string; source_product_id: string | null;
  source_handle: string | null; source_sku: string | null; url: string | null; dedup_key: string | null;
}>) => {
  const r = {
    brand_id: 4, name: 'x',
    source_product_id: null, source_handle: null, source_sku: null, url: null, dedup_key: null,
    ...row,
  };
  const info = db
    .prepare(
      `INSERT INTO products (brand_id, name, source_product_id, source_handle, source_sku, url, dedup_key)
       VALUES (?,?,?,?,?,?,?)`
    )
    .run(r.brand_id, r.name, r.source_product_id, r.source_handle, r.source_sku, r.url, r.dedup_key);
  return Number(info.lastInsertRowid);
};
const get = (id: number) => db.prepare('SELECT * FROM products WHERE id=?').get(id) as any;

// 生命周期钩子放在文件顶层：每个用例都用全新的内存库，避免用例间互相污染。
// （曾把它们写在 020 的 describe 内部，导致后续新增的 021 describe 拿到的 db
//   已被上一个 describe 的 afterEach 关闭 → "The database connection is not open"）
beforeEach(() => {
  db = makeDb();
});
afterEach(() => {
  db.close();
});

describe('isShopifyNumericId —— 数字 ID 判定', () => {
  it('真 ID（13 位）通过', () => {
    expect(isShopifyNumericId('9610080911690')).toBe(true);
    expect(isShopifyNumericId('8143755739355')).toBe(true);
  });
  it('handle / MPN 一律不通过', () => {
    for (const v of ['canvas-bag', 'a24321a1', 'everfrost-portable-cooler-30', 'A17U5']) {
      expect(isShopifyNumericId(v)).toBe(false);
    }
  });
  it('型号数字（<6 位）不通过 —— 实测 PowerHouse 522/555/535/521 曾骗过旧判据', () => {
    for (const v of ['522', '555', '535', '521', '12345']) {
      expect(isShopifyNumericId(v)).toBe(false);
    }
    expect(isShopifyNumericId('123456')).toBe(true);
  });
  it('空值 / 非字符串不通过（禁止用 JS 真值判断代替）', () => {
    for (const v of ['', '   ', null, undefined, 0, 9610080911690]) {
      expect(isShopifyNumericId(v as unknown)).toBe(false);
    }
  });
  it('纯数字 SKU 冒充 ID：与 URL handle 同值则否决（#645 二轮，实测 eufy 赠品 99024000002）', () => {
    for (const v of ['99024000002', '99020000001', '99007000002']) {
      // 不传 handle 时仍是纯正则行为（向后兼容）
      expect(isShopifyNumericId(v)).toBe(true);
      // 传入同值 handle → 识破为 SKU
      expect(isShopifyNumericId(v, v)).toBe(false);
    }
  });
  it('真 ID 与 handle 不同值 → 反向判据不误伤', () => {
    expect(isShopifyNumericId('9610080911690', 'canvas-bag')).toBe(true);
    // 大小写 / 空白差异也应视为不同值，不误伤
    expect(isShopifyNumericId('9610080911690', '  CANVAS-BAG  ')).toBe(true);
  });
  it('handleFromUrl：标准 URL / 带查询串 / 相对路径 / 脏数据', () => {
    expect(handleFromUrl('https://www.ankersolix.com/products/99024000002')).toBe('99024000002');
    expect(handleFromUrl('https://x.com/products/Canvas-Bag?variant=1#top')).toBe('canvas-bag');
    expect(handleFromUrl('/de/products/f1500')).toBe('f1500');
    expect(handleFromUrl('')).toBe('');
    expect(handleFromUrl(undefined)).toBe('');
  });
});

describe('computeDedupKey —— 通道优先级', () => {
  it('数字 ID 走 P: 通道', () => {
    expect(computeDedupKey({ source_product_id: '9610080911690', source_handle: 'canvas-bag', url: 'u' }))
      .toBe('P:9610080911690');
  });
  it('handle 当 spid 时不得占用 P: 通道（本 bug 的根因）', () => {
    expect(computeDedupKey({ source_product_id: 'canvas-bag', source_handle: 'canvas-bag', url: 'u' }))
      .toBe('H:canvas-bag');
  });
  it('型号数字当 spid 时同样不得占用 P: 通道', () => {
    expect(computeDedupKey({ source_product_id: '522', source_handle: '522', url: 'u' })).toBe('H:522');
  });
  it('无 spid → H: → U: 逐级回退，且恒非空', () => {
    expect(computeDedupKey({ source_handle: 'canvas-bag', url: 'u' })).toBe('H:canvas-bag');
    expect(computeDedupKey({ url: 'https://x/y' })).toBe('U:https://x/y');
    expect(computeDedupKey({})).toBe('U:');
  });
  it('兼容驼峰与蛇形两种字段命名', () => {
    expect(computeDedupKey({ sourceProductId: '9610080911690' })).toBe('P:9610080911690');
    expect(computeDedupKey({ sourceHandle: 'canvas-bag' })).toBe('H:canvas-bag');
  });
  it('纯数字 SKU 当 spid 时不得占用 P: 通道（spid 与 handle 同值）', () => {
    expect(
      computeDedupKey({ source_product_id: '99024000002', source_handle: '99024000002', url: 'u' })
    ).toBe('H:99024000002');
  });
  it('handle 字段缺失时，从 url 提取 handle 后仍启用反向判据', () => {
    expect(
      computeDedupKey({ source_product_id: '99024000002', url: 'https://www.ankersolix.com/products/99024000002' })
    ).toBe('H:99024000002');
  });
  it('真 ID + 同 URL → 仍走 P: 通道（反向判据不误伤）', () => {
    expect(
      computeDedupKey({
        source_product_id: '9610080911690',
        source_handle: 'canvas-bag',
        url: 'https://us.ankersolix.com/products/canvas-bag',
      })
    ).toBe('P:9610080911690');
  });
});

describe('迁移 020 —— 真实 SQL 行为（含碰撞保护）', () => {
  it('handle 当 spid：清出 P: 通道、handle 保留、dedup_key 归 H:', () => {
    const id = insert({ source_product_id: 'canvas-bag', source_handle: 'canvas-bag', dedup_key: 'P:canvas-bag' });
    db.exec(fs.readFileSync(MIGRATION, 'utf8'));
    const row = get(id);
    expect(row.source_product_id).toBeNull();
    expect(row.dedup_key).toBe('H:canvas-bag');
  });

  it('handle 为空时用原 spid 值补上，不丢可追溯标识', () => {
    const id = insert({ source_product_id: 'a24321a1', source_handle: null, dedup_key: 'P:a24321a1' });
    db.exec(fs.readFileSync(MIGRATION, 'utf8'));
    const row = get(id);
    expect(row.source_handle).toBe('a24321a1');
    expect(row.dedup_key).toBe('H:a24321a1');
    expect(row.source_product_id).toBeNull();
  });

  it('型号数字（522）同样被清出 P: 通道', () => {
    const id = insert({ source_product_id: '522', source_handle: '522', dedup_key: 'P:522' });
    db.exec(fs.readFileSync(MIGRATION, 'utf8'));
    expect(get(id).dedup_key).toBe('H:522');
  });

  it('数字真 ID 行不受影响（不误伤）', () => {
    const id = insert({ source_product_id: '9610080911690', source_handle: 'canvas-bag', dedup_key: 'P:9610080911690' });
    db.exec(fs.readFileSync(MIGRATION, 'utf8'));
    const row = get(id);
    expect(row.source_product_id).toBe('9610080911690');
    expect(row.dedup_key).toBe('P:9610080911690');
  });

  it('无 handle 时先用 spid 回填 handle，故归 H: 而非 U:（H: 比 U: 稳定 —— URL 会变，handle 不变）', () => {
    // 注：脏行实测 source_handle == source_product_id 为 941/941（100%），
    // 即被错填进 ID 字段的那个值本身就是 handle，故回填写实、非猜测。
    const id = insert({ source_product_id: 'gift-card-35', url: 'https://x/products/gift-card-35', dedup_key: 'P:gift-card-35' });
    db.exec(fs.readFileSync(MIGRATION, 'utf8'));
    expect(get(id).source_handle).toBe('gift-card-35');
    expect(get(id).dedup_key).toBe('H:gift-card-35');
    expect(get(id).source_product_id).toBeNull();
  });

  it('既无 handle 也无 url → 同样由 spid 回填出 H:，多行不撞唯一索引', () => {
    const a = insert({ source_product_id: 'orphan-a', dedup_key: 'P:orphan-a' });
    const b = insert({ source_product_id: 'orphan-b', dedup_key: 'P:orphan-b' });
    expect(() => db.exec(fs.readFileSync(MIGRATION, 'utf8'))).not.toThrow();
    expect(get(a).dedup_key).toBe('H:orphan-a');
    expect(get(b).dedup_key).toBe('H:orphan-b');
  });

  it('碰撞保护：目标 H: 键已被同品牌其它行占用时跳过，绝不抛异常（否则服务启动即崩）', () => {
    const keeper = insert({ source_product_id: '9610080911690', source_handle: 'canvas-bag', dedup_key: 'H:canvas-bag' });
    const clash = insert({ source_product_id: 'canvas-bag', source_handle: 'canvas-bag', dedup_key: 'P:canvas-bag' });
    expect(() => db.exec(fs.readFileSync(MIGRATION, 'utf8'))).not.toThrow();
    // 冲突行保持原状，交人工/脚本处理
    expect(get(clash).dedup_key).toBe('P:canvas-bag');
    expect(get(keeper).dedup_key).toBe('H:canvas-bag');
  });

  it('跨品牌不视为碰撞（唯一索引是 brand_id + dedup_key）', () => {
    insert({ brand_id: 1, source_product_id: '9610080911690', source_handle: 'canvas-bag', dedup_key: 'H:canvas-bag' });
    const other = insert({ brand_id: 4, source_product_id: 'canvas-bag', source_handle: 'canvas-bag', dedup_key: 'P:canvas-bag' });
    expect(() => db.exec(fs.readFileSync(MIGRATION, 'utf8'))).not.toThrow();
    expect(get(other).dedup_key).toBe('H:canvas-bag');
  });

  it('幂等：连续执行两次结果与一次一致', () => {
    const id = insert({ source_product_id: 'canvas-bag', source_handle: 'canvas-bag', dedup_key: 'P:canvas-bag' });
    const sql = fs.readFileSync(MIGRATION, 'utf8');
    db.exec(sql);
    const once = get(id);
    db.exec(sql);
    expect(get(id)).toEqual(once);
  });
});

describe('迁移 021 —— 纯数字 SKU 冒充 ID（eufy 赠品 99024000002 实证）', () => {
  const run021 = () => db.exec(fs.readFileSync(MIGRATION_021, 'utf8'));

  it('spid 与 URL handle 同值 → 清出 P: 通道，值挪到 source_sku 而非丢弃', () => {
    const id = insert({
      source_product_id: '99024000002',
      source_handle: '99024000002',
      url: 'https://www.ankersolix.com/products/99024000002',
      dedup_key: 'P:99024000002',
    });
    run021();
    const r = get(id);
    expect(r.dedup_key).toBe('H:99024000002');
    expect(r.source_product_id).toBeNull();
    expect(r.source_sku).toBe('99024000002'); // 信息不丢
  });

  it('handle 为空时先用 spid 回填 handle，再归 H:（与 020 第 1 段一致）', () => {
    const id = insert({
      source_product_id: '99020000001',
      source_handle: null,
      url: 'https://www.ankersolix.com/products/99020000001',
      dedup_key: 'P:99020000001',
    });
    run021();
    const r = get(id);
    expect(r.source_handle).toBe('99020000001');
    expect(r.dedup_key).toBe('H:99020000001');
  });

  it('真 ID 行不受影响（不误伤）—— product_id 与 handle 不同值', () => {
    const id = insert({
      source_product_id: '9610080911690',
      source_handle: 'canvas-bag',
      url: 'https://us.ankersolix.com/products/canvas-bag',
      dedup_key: 'P:9610080911690',
    });
    run021();
    const r = get(id);
    expect(r.dedup_key).toBe('P:9610080911690');
    expect(r.source_product_id).toBe('9610080911690');
  });

  it('URL 带查询串 / 锚点也能识别（不被 ? # 骗过）', () => {
    const a = insert({
      source_product_id: '99007000002',
      source_handle: '99007000002',
      url: 'https://www.ankersolix.com/products/99007000002?variant=1',
      dedup_key: 'P:99007000002',
    });
    run021();
    expect(get(a).dedup_key).toBe('H:99007000002');
  });

  it('碰撞保护：目标 H: 键已被同品牌其它行占用时跳过，绝不抛异常', () => {
    const keeper = insert({
      brand_id: 4, source_product_id: null, source_handle: '99024000002',
      url: 'https://other.example/products/99024000002', dedup_key: 'H:99024000002',
    });
    const clash = insert({
      brand_id: 4, source_product_id: '99024000002', source_handle: '99024000002',
      url: 'https://www.ankersolix.com/products/99024000002', dedup_key: 'P:99024000002',
    });
    expect(() => run021()).not.toThrow();
    // 清 spid 已生效，但 dedup_key 因碰撞保持原位（由数据修复脚本处理合并）
    expect(get(clash).source_product_id).toBeNull();
    expect(get(clash).dedup_key).toBe('P:99024000002');
    expect(get(keeper).dedup_key).toBe('H:99024000002');
  });

  it('幂等：连续执行两次结果与一次一致', () => {
    const id = insert({
      source_product_id: '99024000002',
      source_handle: '99024000002',
      url: 'https://www.ankersolix.com/products/99024000002',
      dedup_key: 'P:99024000002',
    });
    run021();
    const once = get(id);
    run021();
    expect(get(id)).toEqual(once);
  });
});
