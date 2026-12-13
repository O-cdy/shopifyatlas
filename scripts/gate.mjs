/**
 * npm run gate —— 功能验证聚合（N2）
 * ---------------------------------------------------------------
 * 把分散的实证脚本聚合成一道「功能闸门」，与四道构建闸门
 * （build:server / build:client / test:client / smoke:ui）互补：
 *   - 构建闸门保证「能编译、能跑」
 *   - 本闸门保证「逻辑对、SQL 对、CRUD 对」（针对 R15 等回归）
 *
 * 步骤（均为隔离运行，不污染生产库）：
 *   1. p1-verify.cjs    产品 CRUD / 导出
 *   2. p2-verify.cjs    博客独立入库
 *   3. p4-verify.cjs    报告 / 分析删除
 *   4. pN1-verify.cjs   reports.analysis_id 溯源 + 批量删除
 *   5. p0-2-verify.cjs  生产鉴权中间件（R-总-2）
 *   6. p1-1-verify.cjs  补手动 CRUD 端点（R-总-7）
 *   7. sql-verify.ts    buildInsert/buildUpdate 单元（根治 R15）
 *   8. challenge-policy-verify.ts  反爬挑战重试配额有界（#468；防 env 配错导致单 URL 拖死整轮）
 *   9. proxy-config-verify.ts  出口代理解析：未配置零行为变化 + 凭据脱敏不入日志（#469）
 *  10. storefront-api-verify.ts  Tier3 官方 Storefront API 门控 + GraphQL→REST 形状适配（#470；无 token 即 no-op 不触网）
 *  11. audit-evaluate-inject.cjs  浏览器注入回调禁具名函数（evaluate/waitForFunction/$eval；根治 __name is not defined）
 *  11. p3-facet-verify.cjs  quality 分面数 == 实际筛选 total（防"显示 N、筛出 M"的静默算错）
 *  12. p4-dashboard-quality-align.cjs  仪表盘数据质量计数 == 质量筛选实际条数（防"仪表盘缺图 N、筛出 M"跨视图漂移）
 *  13. ratelimit-verify.ts  HTTP 429 端到端熔断（P3；本地 mock 实证首次即停 + 冷却期零请求 + 无脏落库）
 *  14. s3-scope-url-verify.mjs  URL 作用域真浏览器 E2E 9/9（深链/后退/智能落点/单项目渐进隐藏）
 *  15. s4-hotplug-verify.mjs    第二行业热插拔真浏览器 E2E 8/8（契约/作用域/维度/标签筛选/双向切换）
 *  16. smoke:ui.mjs     E2E 38/38（阶段4 #463 由 22 升 23；仅当后端 3001 + 前端 5173 就绪时自动跑；未就绪则三态 SKIPPED，需 ALLOW_SKIP_SMOKE=1 才允许，否则计 FAIL）
 *
 * 前提：已运行 `npm run build:server`（verify 脚本依赖 server/dist 编译产物）。
 * 退出码：任一功能步骤失败 → 1；全部通过 → 0。
 * smoke 三态：PASS(跑且过) / SKIPPED(未就绪，需 ALLOW_SKIP_SMOKE=1 才允许，否则计 FAIL) / FAIL(跑且不过)。
 */
import { spawn } from 'node:child_process';
import http from 'node:http';

const ROOT = process.cwd();
// 说明：不再 spawn node_modules/.bin/tsx(.cmd) 的 shim——Node ≥18.20/20.12/22 出于
// CVE-2024-27980 缓解，spawn 一个 .cmd/.bat 若不带 shell:true 会抛 EINVAL（Windows）。
// 改为直接用 node 二进制 + `--import tsx` 加载器执行 .ts，跨平台/跨 Node 版本稳定。
const TSX_RUNNER = { cmd: process.execPath, prefix: ['--import', 'tsx'] };

const STEPS = [
  { name: 'p1-verify   产品 CRUD/导出', cmd: 'node', args: ['scripts/p1-verify.cjs'] },
  { name: 'p2-verify   博客独立入库', cmd: 'node', args: ['scripts/p2-verify.cjs'] },
  { name: 'p4-verify   报告/分析删除', cmd: 'node', args: ['scripts/p4-verify.cjs'] },
  { name: 'pN1-verify  reports.analysis_id', cmd: 'node', args: ['scripts/pN1-verify.cjs'] },
  { name: 'p0-2-verify 生产鉴权中间件', cmd: 'node', args: ['scripts/p0-2-verify.cjs'] },
  { name: 'p1-1-verify 手动 CRUD 端点', cmd: 'node', args: ['scripts/p1-1-verify.cjs'] },
  { name: 'p1-2-verify DAO 收口尾+快照共享', cmd: 'node', args: ['scripts/p1-2-verify.cjs'] },
  { name: 'sql-verify  buildInsert 单元', cmd: TSX_RUNNER.cmd, args: [...TSX_RUNNER.prefix, 'scripts/sql-verify.ts'] },
  { name: 'challenge-policy 反爬重试有界性', cmd: TSX_RUNNER.cmd, args: [...TSX_RUNNER.prefix, 'scripts/challenge-policy-verify.ts'] },
  { name: 'proxy-config 代理解析与凭据脱敏', cmd: TSX_RUNNER.cmd, args: [...TSX_RUNNER.prefix, 'scripts/proxy-config-verify.ts'] },
  { name: 'storefront-api Storefront 官方通道门控与形状适配', cmd: TSX_RUNNER.cmd, args: [...TSX_RUNNER.prefix, 'scripts/storefront-api-verify.ts'] },
  { name: 'evaluate-inject 浏览器注入回调', cmd: 'node', args: ['scripts/audit-evaluate-inject.cjs'] },
  { name: 'p3-facet-verify quality 分面口径一致', cmd: 'node', args: ['scripts/p3-facet-verify.cjs'] },
  { name: 'p4-dashboard-quality-align 仪表盘/筛选跨视图一致', cmd: 'node', args: ['scripts/p4-dashboard-quality-align.cjs'] },
  { name: 'ratelimit-verify 限流端到端熔断', cmd: TSX_RUNNER.cmd, args: [...TSX_RUNNER.prefix, 'scripts/ratelimit-verify.ts'] },
  { name: 's3-scope-url URL 作用域真浏览器 E2E', cmd: process.execPath, args: ['scripts/s3-scope-url-verify.mjs'] },
  { name: 's4-hotplug 第二行业热插拔真浏览器 E2E', cmd: process.execPath, args: ['scripts/s4-hotplug-verify.mjs'] },
];

function runStep(step, timeoutMs) {
  return new Promise((resolve) => {
    const start = Date.now();
    const child = spawn(step.cmd, step.args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    let killed = false;
    let done = false;
    let timer = null;
    const finish = (code) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      resolve({ ...step, code, out, ms: Date.now() - start, killed });
    };
    if (timeoutMs) {
      timer = setTimeout(() => {
        killed = true;
        // 树杀（而非仅杀直接子进程）：smoke:ui 通过 puppeteer 拉起 Chrome 孙进程，
        // 若只 SIGKILL 直接子进程(node)，Chrome 孙进程会残留为孤儿 → 逐次 gate 运行
        // 累积吞噬内存 → 后续 smoke 既变慢(>240s 超时假红)又在负载下真失败(#578 复盘实证：
        // run4/5 假红、run6 真失败 2 项均源于此)。树杀连带清掉 Chrome，打破恶性循环。
        try { killProcessTree(child.pid); } catch {}
        try { child.kill('SIGKILL'); } catch {}
      }, timeoutMs);
    }
    // 完成判定用 `exit` 而非 `close`：puppeteer 强杀 Chrome 后常残留孤儿渲染进程，
    // 其持有 stdout 管道 → `close`（等所有 stdio 关闭）永远不触发 → gate 240s 超时判 FAIL（假红，
    // 即便 smoke 已 process.exit(0) 且 31 项全过）。`exit` 在直接子进程终止即触发；
    // 给 1.5s 宽限让残余 stdout 数据被 data 处理器收齐，避免日志截断。真实挂死（永不 exit）仍由超时捕获。
    //
    // 【exit-null 假红根治（2026-08-28 实证）】此前 `close` 监听器会抢在 `exit` 的 1.5s 宽限定时器之前
    // 调用 finish()。Windows + puppeteer 场景下 `close` 的 code 常为 null（子进程经信号终止 / 句柄继承），
    // 于是 gate 以 code=null 判「FAIL, exit null 超时」——而探针实证（_smoke_exit_probe.txt）显示
    // smoke 已完整跑完 38/38 且 process.exit(0) 确实执行：`DO_EXIT code=0`。
    // 故：exit 事件的 code 为唯一权威；close 仅在 exit 未触发时兜底，且不得用 null 覆盖有效 code。
    let exitCode = undefined;
    child.on('exit', (code) => {
      if (code !== null && code !== undefined) exitCode = code;
      setTimeout(() => finish(exitCode !== undefined ? exitCode : code), 1500);
    });
    child.on('close', (code) => {
      // exit 已给出权威 code 时，close 不再覆盖（避免 null 抢先造成假红）
      if (exitCode !== undefined) return;
      const effective = (code !== null && code !== undefined) ? code : exitCode;
      finish(effective);
    });
  });
}

/**
 * 树杀：连带清理子进程的子进程（如 puppeteer 拉起的 Chrome）。
 * Windows 用 taskkill /t /f（按 PID 杀整棵进程树）；其他平台回退到只杀直接子进程。
 * 用途：gate 超时兜底时，确保 smoke:ui 的 Chrome 孙进程一并回收，避免孤儿累积拖垮后续运行。
 */
function killProcessTree(pid) {
  if (!pid) return;
  if (process.platform === 'win32') {
    try { spawn('taskkill', ['/pid', String(pid), '/t', '/f'], { stdio: 'ignore' }); } catch {}
  } else {
    try { process.kill(-pid, 'SIGKILL'); } catch {} // 若子进程自成进程组
  }
}

/**
 * smoke 启动前清理遗留的 puppeteer Chrome 孤儿（来自此前被超时的 gate 运行）。
 * 仅按镜像名 chrome.exe 清理——本应用自身不运行 Chrome，故安全；不碰 node(含 3001/5173 服务)。
 * 保证每次 smoke 都在干净内存环境跑，避免负载导致的慢/脆。
 */
function cleanupOrphanChrome() {
  if (process.platform !== 'win32') return; // 非 Win 平台暂无孤儿清理需求
  try {
    spawn('taskkill', ['/f', '/im', 'chrome.exe'], { stdio: 'ignore' });
    console.log('  ℹ️  已清理遗留 chrome 孤儿进程（puppeteer 超时残留）');
  } catch {}
}

function reachable(url) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => {
      res.resume();
      req.destroy();
      resolve(true);
    });
    req.on('error', () => resolve(false));
    req.setTimeout(1500, () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function main() {
  console.log('\n══════════════════════════════════════════════════');
  console.log('  GATE · 功能验证聚合（N2）');
  console.log('══════════════════════════════════════════════════\n');

  const results = [];
  for (const step of STEPS) {
    process.stdout.write(`▶ ${step.name} ... `);
    const r = await runStep(step);
    const ok = r.code === 0 && !r.killed;
    console.log(ok ? `✅ (${r.ms}ms)` : `❌ (exit ${r.code}${r.killed ? ' 超时' : ''}, ${r.ms}ms)`);
    if (!ok) {
      console.log('----- 输出片段 -----');
      console.log((r.out || '').split('\n').slice(-25).join('\n'));
      console.log('--------------------');
    }
    results.push({ ...r, ok });
  }

  // 条件 E2E：仅当服务就绪时自动跑。三态：PASS / SKIPPED / FAIL。
  // SKIPPED（未就绪）仅在 ALLOW_SKIP_SMOKE=1 时允许，否则视为 FAIL —— 关闭"未就绪静默跳过"流程漏洞（PR2）。
  console.log('\n▶ 探测后端(3001)/前端(5173) 就绪情况 ...');
  const [be, fe] = await Promise.all([
    reachable('http://localhost:3001/api/brands'),
    // 修复「端口漂移假红」：与 smoke-ui.mjs 一致，优先读 SMOKE_BASE，
    // 否则默认 localhost:5173。这样在 5173 被其它会话占用时可用自由端口跑冒烟。
    reachable(process.env.SMOKE_BASE || 'http://localhost:5173/'),
  ]);
  // smoke 超时：默认 360s。实证（#578 复盘）：smoke 作为 gate 第 15 个顺序子进程紧随 14 个
  // node verify 步之后，系统资源受限，Chrome 冷/温启动 + 多次 page.reload 在重负载下常逼近
  // 240s，触发 240s SIGKILL 假红（smoke 实际 38/38 全过且仅 process.exit(0)，见 smoke-ui.mjs
  // 末尾 fs.writeSync+process.exit）。故放宽默认到 360s，并允许 SMOKE_TIMEOUT_MS 覆盖以便 CI
  // 按机器性能调参；超时仍是「永不 exit 的真实挂死」兜底。
  const SMOKE_TIMEOUT_MS = Number(process.env.SMOKE_TIMEOUT_MS) || 360000;
  let smoke = null;
  let smokeState = 'SKIPPED';
  if (be && fe) {
    console.log('  就绪 → 运行 smoke:ui (E2E 38/38)\n');
    cleanupOrphanChrome(); // 清此前 gate 超时遗留的 Chrome 孤儿，保证干净环境
    // 用 process.execPath（与 gate 自身及 TSX 步同源 node 二进制），消除 bare `node` 在
    // 不同 PATH 下解析到不同 node 的变量——保证与「直跑 smoke-ui.mjs」完全一致的运行时。
    smoke = await runStep({ name: 'smoke:ui', cmd: process.execPath, args: ['scripts/smoke-ui.mjs'] }, SMOKE_TIMEOUT_MS);
    const ok = smoke.code === 0 && !smoke.killed;
    smokeState = ok ? 'PASS' : 'FAIL';
    console.log(ok ? '  ✅ smoke:ui 通过 (PASS)' : `  ❌ smoke:ui 失败 (FAIL, exit ${smoke.code}${smoke.killed ? ' 超时' : ''})`);
    if (!ok) {
      // 可观测性：与前 5 步一致，失败时打印输出尾部（否则只知失败不知何项）
      console.log('----- smoke 输出片段 -----');
      console.log((smoke.out || '').split('\n').filter((l) => /FAIL|失败 \d|总计/.test(l)).slice(-25).join('\n'));
      console.log('--------------------------');
    }
  } else {
    console.log(`  未就绪(后端=${be}, 前端=${fe}) → SKIPPED smoke:ui`);
    console.log('  提示：先 `npm run dev` 启动双服务，再单独跑 `npm run smoke:ui`。');
    if (!process.env.ALLOW_SKIP_SMOKE) {
      // 未就绪且未显式允许跳过 → 升级为 FAIL，避免"静默跳过"掩盖闸门缺口
      smokeState = 'FAIL';
      console.log('  ⚠️  ALLOW_SKIP_SMOKE 未设置 → SKIPPED 视为 FAIL（闸门缺口不可静默）');
    }
  }
  // 统一落盘结果，供 GATE 汇总
  if (smokeState === 'SKIPPED') {
    console.log('  ⏭️  smoke:ui SKIPPED（ALLOW_SKIP_SMOKE=1 允许）');
    results.push({ name: 'smoke:ui E2E', ok: true, skipped: true });
  } else if (smokeState === 'PASS') {
    results.push({ ...smoke, ok: true, name: 'smoke:ui E2E' });
  } else {
    results.push({ ...(smoke || { code: -1, out: '(未就绪)' }), ok: false, name: 'smoke:ui E2E' });
  }

  const failed = results.filter((r) => !r.ok);
  console.log('\n══════════════════════════════════════════════════');
  console.log(`  GATE: ${failed.length === 0 ? 'PASS ✅' : 'FAIL ❌'}  (${results.length - failed.length}/${results.length} 步通过)`);
  console.log('══════════════════════════════════════════════════\n');
  // 用 exitCode 而非 process.exit()：重定向到文件/管道时，Node 块缓冲的 stdout
  // 在 process.exit() 前不会 flush，会导致 CI 日志丢失。exitCode 让事件循环自然退出并 flush。
  process.exitCode = failed.length === 0 ? 0 : 1;
}

main().catch((e) => {
  console.error('gate 运行异常:', e);
  process.exitCode = 2;
});
