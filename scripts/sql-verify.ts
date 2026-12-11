/**
 * N2 实证：SQL 构造工具（buildInsert / buildUpdate / buildPlaceholders）
 * 根治 R15（? 占位符数 ≡ 列数 ≡ 参数数）。
 * 运行：tsx scripts/sql-verify.ts
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { buildInsert, buildUpdate, buildPlaceholders } from '../server/src/utils/sql.js';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, extra = ''): void {
  if (cond) {
    pass++;
    console.log(`  ✅ ${name}`);
  } else {
    fail++;
    console.log(`  ❌ ${name} ${extra}`);
  }
}
function throws(fn: () => void): boolean {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
}
function qcount(s: string): number {
  return (s.match(/\?/g) || []).length;
}

console.log('\n[SQL 工具单元验证]');

// buildInsert：列数 ≡ 占位符数
const ins = buildInsert('reports', ['title', 'format', 'file_path', 'file_size', 'status', 'analysis_id']);
check('buildInsert 生成正确列列表',
  ins === 'INSERT INTO reports (title, format, file_path, file_size, status, analysis_id) VALUES (?, ?, ?, ?, ?, ?)',
  `实际=${ins}`);
check('buildInsert 占位符数 ≡ 列数(6)', qcount(ins) === 6, `实际=${qcount(ins)}`);

// buildUpdate：SET 与 WHERE 占位符分别对齐
const upd = buildUpdate('products', ['price', 'currency'], ['id']);
const setPart = upd.split(' WHERE ')[0];
const wherePart = (upd.split(' WHERE ')[1] || '');
check('buildUpdate SET 占位符数 ≡ setCols(2)', qcount(setPart) === 2, `实际=${qcount(setPart)}`);
check('buildUpdate WHERE 占位符数 ≡ whereCols(1)', qcount(wherePart) === 1, `实际=${qcount(wherePart)}`);
check('buildUpdate 不含 WHERE 时合法', buildUpdate('products', ['price']).endsWith('SET price = ?'));

// buildPlaceholders：逗号串 → 等长占位符（VariantRepository 场景）
const ph = buildPlaceholders('product_id, source_variant_id, title');
check('buildPlaceholders 逗号串→3 占位符', ph === '?, ?, ?', `实际=${ph}`);

// 注入防护 + 非法输入
check('非法列名(空格)抛错', throws(() => buildInsert('reports', ['ti tle'])));
check('非法列名(分号)抛错', throws(() => buildInsert('reports', ['title;DROP'])));
check('非法表名抛错', throws(() => buildInsert('rep;orts', ['title'])));
check('重复列名抛错', throws(() => buildInsert('reports', ['title', 'title'])));
check('空列抛错', throws(() => buildInsert('reports', [])));
check('buildPlaceholders 空串抛错', throws(() => buildPlaceholders('  ')));

// ============================================================
// Phase B（#500）：路由层裸 SQL 闸门
// 范围严格限定 server/src/routes/** —— 路由层只做 HTTP 编排，数据访问须收口到
// repositories/。analyzer / crawler 等其他层的裸 SQL 属不同关注点（见 Phase C），
// 不在此闸门范围，避免 Phase B 与 Phase C 过度耦合。
// 判定：路由文件出现 getDb( 或 db/database.(prepare|run|exec|all|get)( 即视为违规。
// ============================================================
console.log('\n[路由层裸 SQL 闸门 (Phase B)]');

function walkTs(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    const st = statSync(p);
    if (st.isDirectory()) walkTs(p, acc);
    else if (entry.endsWith('.ts') && !entry.endsWith('.d.ts') && !/\.(test|spec)\./.test(entry)) acc.push(p);
  }
  return acc;
}

const BARE_SQL = /getDb\(|(?:^|[^.\w])(?:db|database)\.(prepare|run|exec|all|get)\(/;
const routeDir = join(process.cwd(), 'server', 'src', 'routes');
let routeViolations: string[] = [];
try {
  for (const f of walkTs(routeDir)) {
    if (BARE_SQL.test(readFileSync(f, 'utf8'))) routeViolations.push(f.replace(process.cwd(), ''));
  }
} catch (e: any) {
  check('路由层目录可扫描', false, e?.message || String(e));
}
check('路由层 server/src/routes/** 不含裸 SQL（0 违规）', routeViolations.length === 0,
  routeViolations.length ? `违规文件: ${routeViolations.join(', ')}` : '');

// ============================================================
// 品牌身份单源闸门：防止 CANON/toExecBrandKey/dispName 被分散定义、
// 以及 brandKeys ↔ crawlService 循环依赖复发（认知成本根因修复）。
// 契约：归一化符号只在 services/brandKeys.ts 定义一次；crawlService
// 只能单向 import，brandKeys 不得反向 import crawlService。
// ============================================================
console.log('\n[品牌身份单源闸门]');

const brandKeysSrc = readFileSync(join(process.cwd(), 'server/src/services/brandKeys.ts'), 'utf8');
const crawlServiceSrc = readFileSync(join(process.cwd(), 'server/src/crawler/crawlService.ts'), 'utf8');

const srcFiles = walkTs(join(process.cwd(), 'server', 'src'));
const DEF_PATTERN = /(?:export\s+)?(?:const|function)\s+(CANON|toExecBrandKey|dispName)\b/;
const definers: string[] = [];
for (const f of srcFiles) {
  const text = readFileSync(f, 'utf8');
  // 仅认「定义」不认 import/re-export；re-export 垫片不含 const/function 关键字
  const hits = text.match(new RegExp(DEF_PATTERN, 'g')) || [];
  if (hits.length) definers.push(f.replace(process.cwd(), ''));
}
check('品牌身份符号(CANON/toExecBrandKey/dispName)只在 brandKeys.ts 定义',
  definers.length === 1 && /brandKeys\.ts$/.test(definers[0]),
  `定义处: ${definers.join(', ')}`);

check('crawlService 单向依赖 brandKeys（无循环）',
  /from\s+['"][^'"]*brandKeys\.js['"]/.test(crawlServiceSrc) &&
  !/from\s+['"][^'"]*crawlService\.js['"]/.test(brandKeysSrc),
  '出现反向 import 即违规');

// 根治守卫：brands.brand_key 是品牌身份一等字段（迁移 023）；
// CrawlManager 不得再内联静态品牌映射（KNOWN_BRAND_KEYS / names 表）。
const mgrSrcRaw = readFileSync(join(process.cwd(), 'server/src/crawler/CrawlManager.ts'), 'utf8');
const mgrSrc = mgrSrcRaw.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n'); // 去注释行，避免文档性提及被误报
check('CrawlManager 无内联静态品牌映射（KNOWN_BRAND_KEYS / names 表已删）',
  !/KNOWN_BRAND_KEYS\b/.test(mgrSrc) && !/const\s+names:\s*Record<string,\s*string>/.test(mgrSrc));

const migration023 = readFileSync(join(process.cwd(), 'server/src/database/migrations/023_brand_stable_key.sql'), 'utf8');
check('迁移 023 建立 brands.brand_key 一等字段 + 唯一索引',
  /ALTER TABLE brands ADD COLUMN brand_key/.test(migration023) &&
  /uq_brands_key/.test(migration023));

console.log(`\nSQL 工具单元验证：${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
