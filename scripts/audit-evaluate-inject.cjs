#!/usr/bin/env node
/**
 * 守卫：page.evaluate 注入回调内禁止「具名绑定函数」
 *
 * 背景（已复发两次）：page.evaluate 的回调会被序列化成字符串注入浏览器执行。
 * tsx / esbuild 在 dev 模式默认 keepNames，会把 `const fn = () => {}` 或
 * `function fn(){}` 包裹成 __name(fn, "fn")。浏览器上下文没有 __name helper，
 * 运行时直接抛 "__name is not defined"，导致详情页抽取整段失败。
 *
 * 检测方式：用 esbuild(keepNames:true) 真实转译每个源文件，再逐个定位
 * `page.evaluate(` 调用的实参区间（括号配平），断言区间内不出现 `__name(`。
 * 这是行为级检测，不是正则猜测。
 */
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const ROOT = path.resolve(__dirname, '..');
const SCAN_DIRS = [path.join(ROOT, 'server', 'src')];

/**
 * 所有会把「回调序列化后注入浏览器上下文」的 Puppeteer API。
 * `page.evaluate` 因是子串匹配，天然覆盖 `page.evaluateOnNewDocument` / `evaluateHandle`；
 * 但 `waitForFunction` / `$eval` / `$$eval` 同样会注入，此前是守卫盲区（#468 补齐）。
 */
const NEEDLES = ['page.evaluate', 'page.waitForFunction', '.$$eval(', '.$eval('];

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (entry.isFile() && /\.ts$/.test(entry.name)) out.push(p);
  }
  return out;
}

/** 返回 `needle` 每次出现处、其后第一个 '(' 到配平 ')' 的片段 */
function extractCallArgs(code, needle) {
  const spans = [];
  let idx = 0;
  while ((idx = code.indexOf(needle, idx)) !== -1) {
    let i = code.indexOf('(', idx + needle.length - 1);
    if (i === -1) break;
    let depth = 0;
    let start = i;
    for (; i < code.length; i++) {
      const c = code[i];
      if (c === '(') depth++;
      else if (c === ')') {
        depth--;
        if (depth === 0) break;
      }
    }
    spans.push({ at: idx, text: code.slice(start, i + 1) });
    idx = i === -1 ? idx + needle.length : i;
  }
  return spans;
}

function main() {
  const files = SCAN_DIRS.filter((d) => fs.existsSync(d)).flatMap((d) => walk(d));
  const violations = [];
  let checked = 0;

  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    if (!NEEDLES.some((n) => src.includes(n))) continue;

    // 用与 tsx dev 相同的语义转译：keepNames 打开
    const out = esbuild.transformSync(src, {
      loader: 'ts',
      keepNames: true,
      target: 'es2020',
    });

    for (const needle of NEEDLES) {
      for (const span of extractCallArgs(out.code, needle)) {
        checked++;
        if (span.text.includes('__name(')) {
          const rel = path.relative(ROOT, file).replace(/\\/g, '/');
          violations.push({ file: rel, api: needle, snippet: span.text.replace(/\s+/g, ' ').slice(0, 200) });
        }
      }
    }
  }

  if (violations.length > 0) {
    console.error(`\n[audit-evaluate-inject] FAIL: ${violations.length} 处浏览器注入回调含具名绑定函数`);
    for (const v of violations) {
      console.error(`  - ${v.file}  (${v.api})`);
      console.error(`    ${v.snippet}`);
    }
    console.error('\n  修复：回调内不要写 `const fn = () => {}` / `function fn(){}`，');
    console.error('  改为全内联或数据驱动循环（参考 crawler/GenericShopifyCrawler.extractSpecsFromPage）。\n');
    process.exitCode = 1;
    return;
  }

  console.log(`[audit-evaluate-inject] PASS: ${checked} 处浏览器注入回调均无 __name 依赖 (API: ${NEEDLES.join(', ')})`);
}

main();
