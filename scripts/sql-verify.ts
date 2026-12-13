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

// ============================================================
// S1 作用域注入闸门：防止「假层级」回归
// ------------------------------------------------------------
// 契约：5 个项目事实路由（products/dashboard/analysis/reports/crawl）
// 必须 import resolveScope 并在读接口调用；catalog 是 L1 共享底座（品牌/站点
// 跨项目复用），故意不注入，故不在名单。
// 另：queryScope 必须存在 brandScopeClause / projectScopeClause 两个唯一真相源，
// 禁止路由层各自拼 project_id / brand_id IN 造成口径漂移。
// ============================================================
console.log('\n[作用域注入闸门 (S1)]');

const SCOPED_ROUTES = ['products', 'dashboard', 'analysis', 'reports', 'crawl'];
const routeSrcForScope: Record<string, string> = {};
for (const name of SCOPED_ROUTES) {
  const src = readFileSync(join(process.cwd(), 'server/src/routes', `${name}.ts`), 'utf8');
  routeSrcForScope[name] = src;
  check(`路由 ${name} 注入 resolveScope`,
    /import\s*\{[^}]*resolveScope[^}]*\}\s*from\s*['"][^'"]*scope\/queryScope/.test(src) &&
    /resolveScope\s*\(/.test(src));
}

const scopeSrc = readFileSync(join(process.cwd(), 'server/src/scope/queryScope.ts'), 'utf8');
check('queryScope 提供 brandScopeClause + projectScopeClause 单一真相源',
  /export function brandScopeClause/.test(scopeSrc) && /export function projectScopeClause/.test(scopeSrc));
check('非法 p 抛 ScopeNotFound（不静默退回全库）',
  /class ScopeNotFound/.test(scopeSrc) && /throw new ScopeNotFound/.test(scopeSrc));

// 路由层不得内联项目作用域 SQL（应一律走 queryScope 的 clause 助手）
let inlineScopeViolations: string[] = [];
for (const name of SCOPED_ROUTES) {
  const src = routeSrcForScope[name].split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
  if (/brand_id\s+IN\s*\(\?/.test(src) || /project_id\s*=\s*\?/.test(src)) inlineScopeViolations.push(name);
}
check('路由层无内联作用域 SQL（均走 queryScope clause）', inlineScopeViolations.length === 0,
  inlineScopeViolations.length ? `违规: ${inlineScopeViolations.join(', ')}` : '');

// ============================================================
// S2 组件动态化闸门：行业能力必须经 adapter 契约端点输出
// ------------------------------------------------------------
// 契约：组件不自己解析行业配置 / 不内联 adapter SQL；统一从 adapterService
// 取「已注册优先、industry_configs 派生兜底」的结果。内置便携储能 adapter
// 必须带齐 dimensions / filterFields / chartPresets，供 L5 三层组件消费。
// ============================================================
console.log('\n[行业适配器契约闸门 (S2)]');

const adapterRouteSrc = readFileSync(join(process.cwd(), 'server/src/routes/industryAdapters.ts'), 'utf8');
check('industryAdapters 路由只走 adapterService（无内联 SQL）',
  /adapterContractForScope/.test(adapterRouteSrc) && /findAdapterForKey/.test(adapterRouteSrc) &&
  !/SELECT\s+.*industry_configs/i.test(adapterRouteSrc));

const adapterServiceSrc = readFileSync(join(process.cwd(), 'server/src/scope/adapterService.ts'), 'utf8');
check('adapterService 复用 L3 resolveScope（不另造项目解析）',
  /resolveScope\s*\(/.test(adapterServiceSrc) && /AdapterScopeRequired/.test(adapterServiceSrc));

const builtinIndexSrc = readFileSync(join(process.cwd(), 'server/src/scope/adapters/index.ts'), 'utf8');
const portableAdapterSrc = readFileSync(join(process.cwd(), 'server/src/scope/adapters/portablePower.ts'), 'utf8');
check('内置便携储能 adapter 已注册（热插拔单入口）',
  /PORTABLE_POWER_ADAPTER/.test(builtinIndexSrc) && /industryAdapters\.register/.test(builtinIndexSrc));
check('便携储能 adapter 提供 dimensions / filterFields / chartPresets',
  /dimensions:\s*\[/.test(portableAdapterSrc) &&
  /filterFields:\s*\[/.test(portableAdapterSrc) &&
  /chartPresets:\s*\[/.test(portableAdapterSrc));

const adapterViewSrc = readFileSync(join(process.cwd(), 'client/src/lib/adapterView.ts'), 'utf8');
check('前端维度映射层提供表格/筛选/图表三条纯映射',
  /adapterDimensionsToDisplayColumns/.test(adapterViewSrc) &&
  /splitAdapterFilterFields/.test(adapterViewSrc) &&
  /buildPresetSeries/.test(adapterViewSrc));

const controllerSrc = readFileSync(join(process.cwd(), 'client/src/hooks/useProductsController.ts'), 'utf8');
const productFiltersSrc = readFileSync(join(process.cwd(), 'client/src/components/products/ProductFilters.tsx'), 'utf8');
check('商品控制器把 ?p 注入所有产品读接口（无 p 保持 legacy）',
  /useScopeParam/.test(controllerSrc) && /scopeP\s*\|\|\s*undefined/.test(controllerSrc));
check('筛选组件消费 adapterFilterFields（不只看硬编码 FILTER_OPTIONS）',
  /adapterFilterFields/.test(productFiltersSrc) && /\(adapterFilterFields\s*\|\|\s*\[\]\)\.map/.test(productFiltersSrc));

// ============================================================
// S3 URL 作用域一等状态闸门：防止「可见容器有了，但寻址/布局回退」
// ------------------------------------------------------------
// 契约：?p=<slug> 是当前项目的唯一真相源；页面 hash 与作用域 query 正交；
// localStorage 只作为显式「返回上次项目」入口，不再自动恢复项目。
// L6 自适应：多项目完整切换 / 单项目静态标签 / 无 p 全库 / 非法 p 错误态。
// ============================================================
console.log('\n[URL 作用域一等状态闸门 (S3)]');

const scopeUrlSrc = readFileSync(join(process.cwd(), 'client/src/lib/scopeUrl.ts'), 'utf8');
check('buildScopeUrl 保留 hash 与其他 query（页面路由与作用域正交）',
  /URLSearchParams\(l\.search\)/.test(scopeUrlSrc) && /l\.hash/.test(scopeUrlSrc) &&
  /params\.set\('p', p\)/.test(scopeUrlSrc) && /params\.delete\('p'\)/.test(scopeUrlSrc));
check('非法 p 显式标记 invalid（不静默回退全库/第一个项目）',
  /invalid:\s*true/.test(scopeUrlSrc) && /if \(!hit\) return/.test(scopeUrlSrc));

const projectCtxSrc = readFileSync(join(process.cwd(), 'client/src/context/ProjectContext.tsx'), 'utf8');
check('ProjectContext 以 URL 为真相源（写入 ?p + popstate 同步）',
  /writeScopeParam\(/.test(projectCtxSrc) && /popstate/.test(projectCtxSrc));
check('无 p 不自动恢复 stored project（localStorage 仅显式入口）',
  !/resolveActiveProjectId/.test(projectCtxSrc) &&
  /resumeStoredProject/.test(projectCtxSrc) && /findStoredProjectId/.test(projectCtxSrc));
check('智能落点：空项目/缺主品牌跳品牌绑定（不面对空表猜原因）',
  /isProjectEmpty\(/.test(projectCtxSrc) && /isProjectMissingPrimary\(/.test(projectCtxSrc) &&
  /onNavigate\?\.\('brands',\s*\{\s*replace:\s*true\s*\}\)/.test(projectCtxSrc));

const projectHeaderSrc = readFileSync(join(process.cwd(), 'client/src/components/ProjectContextHeader.tsx'), 'utf8');
const sidebarSrc = readFileSync(join(process.cwd(), 'client/src/components/SidebarProjectSelector.tsx'), 'utf8');
const layoutSrc = readFileSync(join(process.cwd(), 'client/src/components/Layout.tsx'), 'utf8');
check('上下文头覆盖作用域四态（错误/全库/多项目/单项目）',
  /scopeError/.test(projectHeaderSrc) && /!project/.test(projectHeaderSrc) &&
  /pctx-project--static/.test(projectHeaderSrc) && /exitScope/.test(projectHeaderSrc));
check('侧栏选择器消费 compact 与作用域动作（新建入口不隐藏）',
  /compact/.test(sidebarSrc) && /scopeActive/.test(sidebarSrc) &&
  /resumeStoredProject/.test(sidebarSrc) && /startNewProject/.test(sidebarSrc));
check('Layout 按项目数量与作用域传入 compact（L6 布局自适应）',
  /projectSelectorCompact/.test(layoutSrc) && /compact=\{projectSelectorCompact\}/.test(layoutSrc));

// ============================================================
// S4 热插拔守卫：第二个行业必须走「注册 adapter」而非改 L3-L6
// ------------------------------------------------------------
// 契约：内置注册表含两个行业；keychron 维度来自真实 specs.tags 词法；
// 前端只扩展了一次通用 tags.<Prefix> 取值能力（非行业特例）。
// ============================================================
console.log('\n[第二行业热插拔闸门 (S4)]');

const keychronSrc = readFileSync(join(process.cwd(), 'server/src/scope/adapters/keychron.ts'), 'utf8');
check('keychron adapter 已注册为第二个内置行业（热插拔单入口）',
  /KEYCHRON_ADAPTER/.test(builtinIndexSrc) && /keychron/.test(keychronSrc));
check('keychron 维度覆盖 product_type 与结构化标签词法',
  /key:\s*'product_type'/.test(keychronSrc) &&
  /key:\s*'tags\.KeycapLayoutSupport'/.test(keychronSrc) &&
  /key:\s*'tags\.SwitchType'/.test(keychronSrc) &&
  /autoGenerated:\s*false/.test(keychronSrc));

const adapterViewForS4 = readFileSync(join(process.cwd(), 'client/src/lib/adapterView.ts'), 'utf8');
check('前端用通用 tags.<Prefix> 取值（不是键盘特例分支）',
  /key\.startsWith\('tags\.'\)/.test(adapterViewForS4) &&
  /specs\.tags/.test(adapterViewForS4) &&
  !/KeycapLayoutSupport/.test(adapterViewForS4));

const adapterServiceSrc2 = readFileSync(join(process.cwd(), 'server/src/scope/adapterService.ts'), 'utf8');
check('行业能力仍只经注册表/派生单源（L3-L6 无行业硬编码）',
  /industryAdapters\.get\(raw\)/.test(adapterServiceSrc2) &&
  /fromIndustryConfig\(row\)/.test(adapterServiceSrc2) &&
  !/KeycapLayoutSupport/.test(adapterServiceSrc2));

console.log(`\nSQL 工具单元验证：${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
