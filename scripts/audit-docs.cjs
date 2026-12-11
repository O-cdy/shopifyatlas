/**
 * audit-docs.cjs —— 文档/脚本数字一致性护栏（防二次漂移，PR1）
 * ---------------------------------------------------------------
 * 针对六维度复盘发现的"文档数字滞后于代码"问题，做最小断言：
 *   1. test:client 111/111  —— 实跑 client 测试取权威用例数（非引用旧文档）
 *   2. smoke:ui 38/38      —— smoke-ui.mjs 的 EXPECTED_CHECKS 常量 + check() 调用点数
 *   3. gate 16/16          —— gate.mjs STEPS 数组条目数(15) + smoke(1) = 16
 * 任一不符 → 非零退出，提醒"改了代码/脚本须回填文档"。
 * 设计：仅做最小护栏，不替代 gate；不接入 verify:all（避免双重跑 vitest）。
 *
 * ⚠️ 2026-09-21 校正：期望值曾长期停留在 35/22/20/8（阶段2 时期的旧数字），
 *    与实际 91/38/29/15 严重脱节 → 本脚本恒定 FAIL。
 *    因它**不在 gate 的 16 步内**，gate 全绿也发现不了它坏掉，漂移被静默掩盖。
 *    现按实跑结果回填。后续改用例 / smoke 项 / gate 步骤时须同步改这里。
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');

let failures = 0;
function assert(cond, msg) {
  console.log((cond ? '✅' : '❌') + ' ' + msg);
  if (!cond) failures++;
}

// 1) test:client 111/111 —— 实跑 client 测试取权威用例数（须走 workspace 以载入 jsdom 配置）
// shell:true 保证 Windows git-bash 下能解析 npm 可执行；strip ANSI 颜色码后再解析摘要。
//
// ⚠️ 2026-10-20：本环境（WorkBuddy 沙箱）的 FS broker shim 会**随机拒绝** vitest 写入
//   `os.tmpdir()/<nanoid>/ssr/<hash>`（vitest 的 SSR 模块缓存目录写死走系统 TEMP，配置改不了），
//   报 `EPERM: operation not permitted, open ...` → vitest 判 unhandled error、整轮 exit 1，
//   用例数在 90 / 85 / 68 / 58 间随机跳变。**这不是用例缺陷，也不是解析 bug。**
//   处理：最多重试 3 次取一次干净运行；仍不干净时**明确归因**到环境 EPERM，避免误判为文档漂移。
function runClientTests() {
  const r = spawnSync('npm', ['run', 'test', '--workspace=client'], { cwd: process.cwd(), encoding: 'utf8', shell: true, maxBuffer: 50 * 1024 * 1024 });
  const raw = (r.stdout || '') + (r.stderr || '');
  const out = raw.replace(/\u001b\[[0-9;]*m/g, '');
  const m = out.match(/Tests\s+(?:\d+\s+failed\s*\|\s*)?(\d+)\s+passed/);
  return { count: m ? Number(m[1]) : -1, status: r.status, eperm: /EPERM: operation not permitted/.test(out) };
}
let testCount = -1, eperm = false;
for (let attempt = 1; attempt <= 3; attempt++) {
  const res = runClientTests();
  eperm = eperm || res.eperm;
  if (res.status === 0 && res.count > 0) { testCount = res.count; break; }
  testCount = res.count;
}
if (testCount !== 111 && eperm) {
  console.log('❌ test:client 用例数 = ' + testCount + '（期望 111）');
  console.log('   ↳ 归因：**环境 EPERM**（沙箱 FS shim 随机拒绝 vitest 写系统 TEMP），非用例失败、非文档漂移；独立重跑即可恢复。');
  failures++;
} else {
  assert(testCount === 111, `test:client 用例数 = ${testCount}（期望 111）`);
}

// 2) smoke:ui 38/38 —— EXPECTED_CHECKS 常量（运行期真相源）+ check() 调用点数（开发者编辑面）
const smoke = fs.readFileSync('scripts/smoke-ui.mjs', 'utf8');
const expMatch = smoke.match(/const EXPECTED_CHECKS\s*=\s*(\d+)/);
const expected = expMatch ? Number(expMatch[1]) : -1;
const callSites = (smoke.match(/check\(/g) || []).length;
assert(expected === 38, `smoke-ui.mjs EXPECTED_CHECKS = ${expected}（期望 38）`);
assert(callSites === 29, `smoke-ui.mjs check() 调用点 = ${callSites}（期望 29，运行期展开为 38 项）`);

// 3) gate 16/16 —— STEPS 数组条目数(15) + smoke(1) = 16
const gate = fs.readFileSync('scripts/gate.mjs', 'utf8');
const body = (gate.match(/const STEPS = \[([\s\S]*?)\n\];/) || [])[1] || '';
const steps = (body.match(/\bname:/g) || []).length;
assert(steps === 15, `gate.mjs STEPS 条目 = ${steps}（期望 15，合计 16 含 smoke）`);

console.log('\n' + (failures === 0 ? 'AUDIT: PASS ✅' : `AUDIT: FAIL ❌ (${failures} 项不符)`));
process.exitCode = failures === 0 ? 0 : 1;
