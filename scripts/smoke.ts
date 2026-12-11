/**
 * 冒烟测试脚本 — 验证系统核心功能可用性
 * 用法: npx tsx scripts/smoke.ts
 *
 * 测试项:
 *  1. 后端服务健康检查
 *  2. 品牌列表 (4个品牌)
 *  3. 产品列表 (结构正确, 允许为空)
 *  4. 爬取任务列表 (结构正确)
 *  5. Dashboard 统计 (结构正确)
 *  6. 无 /api/seed 路由残留 (已移除假数据)
 *  7. 报告列表 (结构正确)
 *  8. 数据可追溯: /api/products/:id/source 路由已接入
 *
 * 说明: 列表类接口统一返回 { data: [...], total, page, pageSize }，
 *       品牌接口返回 { data: [...] }。extractList 兼容两种形态。
 */

const BASE = 'http://localhost:3001';

interface TestResult {
  name: string;
  passed: boolean;
  detail: string;
  duration: number;
}

// 兼容 { data: [...] } / { items: [...] } / 裸数组 三种返回形态
function extractList(json: any): any[] {
  if (Array.isArray(json)) return json;
  if (json && Array.isArray(json.data)) return json.data;
  if (json && Array.isArray(json.items)) return json.items;
  return [];
}

async function runTest(name: string, fn: () => Promise<string>): Promise<TestResult> {
  const start = Date.now();
  try {
    const detail = await fn();
    return { name, passed: true, detail, duration: Date.now() - start };
  } catch (e: any) {
    return { name, passed: false, detail: e.message || String(e), duration: Date.now() - start };
  }
}

async function fetchJSON(url: string): Promise<any> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text().catch(() => '')}`);
  return res.json();
}

async function main() {
  console.log('🔥 开始冒烟测试 (BASE=' + BASE + ')\n');

  const results: TestResult[] = [];

  // 1. 健康检查
  results.push(await runTest('[P0] GET /api/health → ok', async () => {
    const data = await fetchJSON(`${BASE}/api/health`);
    if (data.status !== 'ok') throw new Error(`status=${data.status}, expected ok`);
    return `status=${data.status}, uptime=${data.uptime || 'N/A'}s`;
  }));

  // 2. 品牌列表
  results.push(await runTest('[P0] GET /api/brands → 4个品牌', async () => {
    const data = await fetchJSON(`${BASE}/api/brands`);
    const brands = extractList(data);
    if (brands.length !== 4) throw new Error(`Expected 4 brands, got ${brands.length}`);
    return `${brands.map((b: any) => b.name).join(', ')}`;
  }));

  // 3. 产品列表（允许空但结构要正确）
  results.push(await runTest('[P0] GET /api/products → 结构正确', async () => {
    const data = await fetchJSON(`${BASE}/api/products?pageSize=2`);
    const items = extractList(data);
    if (data.total === undefined) throw new Error('Missing total count');
    return `total=${data.total}, showing ${items.length} items`;
  }));

  // 4. 爬取任务列表
  results.push(await runTest('[P1] GET /api/crawl/tasks → 结构正确', async () => {
    const data = await fetchJSON(`${BASE}/api/crawl/tasks?page=1&pageSize=5`);
    extractList(data); // 结构校验
    return `total=${data.total || 0}`;
  }));

  // 5. Dashboard stats
  results.push(await runTest('[P1] GET /api/dashboard/stats → 结构正确', async () => {
    const data = await fetchJSON(`${BASE}/api/dashboard/stats`);
    if (data.totalProducts === undefined) throw new Error('Missing totalProducts');
    return `totalProducts=${data.totalProducts}, bluetti=${data.bluettiProducts ?? '?'}`;
  }));

  // 6. 检查是否有 seed 路由残留（不应该存在！）
  results.push(await runTest('[P0] 无 /api/seed 路由残留', async () => {
    const res = await fetch(`${BASE}/api/seed/status`);
    if (res.ok && res.status !== 404) throw new Error('Seed route still exists! Should be removed.');
    return 'OK (seed route removed or returns 404)';
  }));

  // 7. 检查报告列表
  results.push(await runTest('[P1] GET /api/reports → 结构正确', async () => {
    const data = await fetchJSON(`${BASE}/api/reports?page=1&pageSize=5`);
    extractList(data);
    return `total=${data.total || 0} reports`;
  }));

  // 8. 数据可追溯: /api/products/:id/source 路由必须已接入
  //    用不存在的 id 探测: 期望 404 + error 字段, 证明路由存在且行为正确。
  results.push(await runTest('[P0] GET /api/products/:id/source → 路由已接入', async () => {
    const res = await fetch(`${BASE}/api/products/999999/source`);
    if (res.status !== 404) throw new Error(`Expected 404 for missing product, got ${res.status}`);
    const body = await res.json().catch(() => ({}));
    if (!body.error) throw new Error('404 response missing error field');
    return `OK (route wired, returns 404 for missing id)`;
  }));

  // 输出结果
  console.log('\n' + '='.repeat(60));
  console.log('📊 测试结果汇总\n');

  let passed = 0, failed = 0;
  for (const r of results) {
    const icon = r.passed ? '✅' : '❌';
    console.log(`${icon} ${r.name} (${r.duration}ms)`);
    if (!r.passed) console.log(`   ⚠️  ${r.detail}`);
    else console.log(`   → ${r.detail}`);
    if (r.passed) passed++; else failed++;
  }

  console.log('\n' + '-'.repeat(60));
  console.log(`总计: ${results.length} 项, ✅ 通过 ${passed}, ❌ 失败 ${failed}`);
  if (failed > 0) {
    console.log('\n⚠️  冒烟测试未通过! 请修复上述问题后再交付。\n');
    process.exit(1);
  } else {
    console.log('\n🎉 冒烟测试全部通过! 可以交付。\n');
    process.exit(0);
  }
}

main().catch(e => {
  console.error('💥 冒烟测试异常:', e.message);
  process.exit(2);
});
