/**
 * S3 URL 一等状态真浏览器 E2E 守卫
 * ------------------------------------------------------------------
 * 前置：dev 服务 3001 + 5173 已启动（与 smoke:ui 相同）。
 * 覆盖：深链 ?p + hash 正交 / 数字 id 规范化 / 多项目智能落点 /
 *       浏览器后退恢复 / 同构项目保留当前页 / 无 p 全库视图 /
 *       非法 p 显式错误 + 逃生口 / 单项目渐进隐藏。
 *
 * 临时项目用唯一 slug 创建并在退出时删除，不污染用户数据。
 */
import puppeteer from 'puppeteer';

const BASE = process.env.SMOKE_BASE || 'http://localhost:5173';
const API = process.env.SMOKE_API || 'http://localhost:3001/api';
const TEMP_SLUG = `s3-scope-verify-${Date.now()}`;

const results = [];
function check(name, ok, detail = '') {
  results.push(ok);
  console.log(`  ${ok ? '✅' : '❌'} ${name}${detail ? ` | ${detail}` : ''}`);
}

async function api(path, options = {}) {
  const r = await fetch(`${API}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${path} → ${r.status} ${JSON.stringify(body)}`);
  return body;
}

async function clickByText(page, selector, text) {
  // 真实鼠标点击（而非 DOM el.click()）：确保 React 事件与滚动/可见性都按用户路径走
  for (const handle of await page.$$(selector)) {
    const label = await handle.evaluate((el) => el.textContent || '');
    if (label.includes(text)) {
      await handle.click();
      return;
    }
  }
  throw new Error(`找不到含「${text}」的 ${selector}`);
}

async function waitFor(page, fn, arg, label) {
  try {
    await page.waitForFunction(fn, { timeout: 15000 }, arg);
    return true;
  } catch {
    console.log(`  ⏱ 超时：${label} | ${page.url()}`);
    return false;
  }
}

let tempId = null;
let browser;
try {
  const created = await api('/projects', {
    method: 'POST',
    body: JSON.stringify({ name: 'S3作用域验证', slug: TEMP_SLUG, industry_key: 'portable_power' }),
  });
  tempId = created?.project?.id;
  if (!tempId) throw new Error('临时项目创建失败');

  browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox', '--disable-setuid-sandbox'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });

  // 1) 深链：?p=slug 与 #/products 正交，上下文头解析到正确项目
  await page.goto(`${BASE}/?p=portable-power-benchmark#/products`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.pctx-header', { timeout: 15000 });
  // 品牌加载完成后上下文头不应误报「待配置」（S3 修复的加载态闪烁）
  await waitFor(page, () => !document.querySelector('.pctx-setup'), null, '品牌加载完成');
  const deep = await page.evaluate(() => ({
    p: new URLSearchParams(location.search).get('p'),
    hash: location.hash,
    header: document.querySelector('.pctx-header')?.textContent || '',
  }));
  check('深链 ?p=slug + #/products 保持正交并命中项目',
    deep.p === 'portable-power-benchmark' && deep.hash === '#/products' && deep.header.includes('便携储能对标'),
    JSON.stringify(deep));

  // 2) 数字 id 深链自动规范化为 slug（replace，不污染历史）
  await page.goto(`${BASE}/?p=1#/products`, { waitUntil: 'domcontentloaded' });
  const canonical = await waitFor(page, () =>
    new URLSearchParams(location.search).get('p') === 'portable-power-benchmark' && location.hash === '#/products',
    null, '数字 id 规范化');
  check('数字 id 自动规范化为规范 slug（保留 hash）', canonical, page.url());

  // 3) 空项目切换 → 智能落点直达品牌绑定，且 ?p 写入 URL
  // 注意：规范化发生在 load() 中途，URL 就绪 ≠ 组件就绪；必须等真实切换器出现，
  // 否则会点到 loading 占位项（占位按钮同样带 sps-toggle 类）。
  await page.waitForSelector('.pctx-header', { timeout: 15000 });
  await page.waitForSelector('.sps-toggle:not(.sps-toggle--static):not(.sps-placeholder)', { timeout: 15000 });
  await clickByText(page, '.sps-toggle', '便携储能对标');
  await page.waitForSelector('.sps-dropdown', { timeout: 15000 });
  await clickByText(page, '.sps-option', 'S3作用域验证');
  const landed = await waitFor(page, (slug) =>
    new URLSearchParams(location.search).get('p') === slug && location.hash === '#/brands',
    TEMP_SLUG, '空项目智能落点');
  check('空项目切换写入 ?p 并智能落到品牌绑定页', landed, page.url());

  // 4) 浏览器后退恢复上一个项目与页面（URL 是一等状态）
  await page.goBack({ waitUntil: 'domcontentloaded' });
  const restored = await waitFor(page, () =>
    new URLSearchParams(location.search).get('p') === 'portable-power-benchmark' &&
    location.hash === '#/products' &&
    (document.querySelector('.pctx-header')?.textContent || '').includes('便携储能对标'),
    null, '后退恢复作用域');
  check('浏览器后退恢复项目作用域与页面 hash', restored, page.url());

  // 5) 同构非空项目切换 → 保留当前页面（不因切换被踢走）
  await api(`/projects/${tempId}/brands`, {
    method: 'POST',
    body: JSON.stringify({ brand_id: 1, role: 'primary' }),
  });
  await page.waitForSelector('.sps-toggle:not(.sps-toggle--static):not(.sps-placeholder)', { timeout: 15000 });
  await clickByText(page, '.sps-toggle', '便携储能对标');
  await page.waitForSelector('.sps-dropdown', { timeout: 15000 });
  await clickByText(page, '.sps-option', 'S3作用域验证');
  const keptView = await waitFor(page, (slug) =>
    new URLSearchParams(location.search).get('p') === slug &&
    location.hash === '#/products' &&
    (document.querySelector('.pctx-header')?.textContent || '').includes('S3作用域验证'),
    TEMP_SLUG, '同构项目保留当前页');
  check('同构非空项目切换保留当前页面与 hash', keptView, page.url());

  // 6) 无 ?p = legacy 全库视图，不静默回退到任何项目
  await page.goto(`${BASE}/#/products`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.pctx-header--legacy', { timeout: 15000 });
  const legacy = await page.evaluate(() => ({
    p: new URLSearchParams(location.search).get('p'),
    sidebar: document.querySelector('[data-testid="sps-scope-label"]')?.textContent || '',
  }));
  check('无 ?p 诚实显示全库视图（不自动恢复上次项目）',
    legacy.p === null && legacy.sidebar.includes('全库视图'), JSON.stringify(legacy));

  // 7) 非法 ?p 显式错误上屏，逃生口可清除作用域
  await page.goto(`${BASE}/?p=missing-project-xyz#/products`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.pctx-header--error', { timeout: 15000 });
  const errText = await page.$eval('.pctx-header--error', (el) => el.textContent || '');
  check('非法 ?p 显式错误，不静默伪装项目', errText.includes('不存在或已删除'), errText);
  await clickByText(page, '.pctx-setup', '返回全库视图');
  const escaped = await waitFor(page, () =>
    new URLSearchParams(location.search).get('p') === null && !!document.querySelector('.pctx-header--legacy'),
    null, '非法作用域逃生口');
  check('返回全库视图可清除非法 ?p', escaped, page.url());

  // 8) 删掉临时项目后只剩单项目 → 渐进隐藏，但新建入口仍在
  await api(`/projects/${tempId}`, { method: 'DELETE' });
  tempId = null;
  await page.goto(`${BASE}/?p=portable-power-benchmark#/products`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.pctx-header', { timeout: 15000 });
  const single = await page.evaluate(() => ({
    label: document.querySelector('[data-testid="sps-scope-label"]')?.textContent || '',
    chevron: !!document.querySelector('.sps-chevron'),
    newEntry: !!document.querySelector('[aria-label="新建项目"]'),
    headerStatic: !!document.querySelector('.pctx-project--static'),
  }));
  check('单项目渐进隐藏：静态标签 + 新建入口保留',
    single.label.includes('便携储能对标') && !single.chevron && single.newEntry && single.headerStatic,
    JSON.stringify(single));
} catch (e) {
  console.error('  ❌ S3 E2E 运行异常:', e?.message || e);
  results.push(false);
} finally {
  if (tempId !== null) {
    try { await api(`/projects/${tempId}`, { method: 'DELETE' }); } catch { /* 已删除则忽略 */ }
  }
  if (browser) await browser.close();
}

const passed = results.filter(Boolean).length;
console.log(`\nS3 URL 作用域 E2E：${passed}/${results.length} 通过`);
process.exitCode = passed === results.length && results.length === 9 ? 0 : 1;
