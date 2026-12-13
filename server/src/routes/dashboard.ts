/**
 * 仪表盘路由：/api/dashboard/*
 */
import express, { Request, Response } from 'express';
import { ALLOWED_REGIONS } from './_shared.js';
import { SnapshotService } from '../services/snapshotService.js';
import { DashboardRepository } from '../database/repositories/DashboardRepository.js';
import { resolveScope, brandScopeClause, isScopeNotFound } from '../scope/queryScope.js';

const router = express.Router();

// 仪表盘统计
router.get('/stats', (req: Request, res: Response) => {
  try {
    // F1: 区域过滤（白名单校验；默认全量）
    const reqRegion = ALLOWED_REGIONS.includes(String(req.query.region || '')) ? String(req.query.region) : null;
    const rFilter = reqRegion ? ` AND p.region = '${reqRegion}'` : '';

    // S1 作用域：?p= 收窄到项目品牌集；无 p 保持 legacy 全库
    const scope = resolveScope((req.query as Record<string, string>).p);
    const clause = brandScopeClause(scope);

    // 阶段6-T4：读收口 DashboardRepository.statsOverview（返回原始聚合行，下游计算沿用）
    const { products, todayNew, activeTasks, reportCount, bluettiProducts, competitorProducts, avgBluettiPrice, avgCompetitorPrice, primaryBrand, pricedCount } =
      DashboardRepository.statsOverview(rFilter, clause, scope.primaryBrandId);
    const totalActive = products.total || 1;
    const priceCoverage = Math.round((pricedCount.count / totalActive) * 10000) / 100; // 百分比，保留2位小数

    // R10 收口：当任一方无价样本时，价差标记为 null（避免误导）
    const blAvgVal = avgBluettiPrice.avg;
    const compAvgVal = avgCompetitorPrice.avg;
    const avgPriceGap = (blAvgVal != null && compAvgVal != null)
      ? Math.round((Number(blAvgVal) - Number(compAvgVal)) * 100) / 100
      : null;

    res.json({
      totalProducts: products.total || 0,
      todayNew: todayNew.count || 0,
      activeTasks: activeTasks.count || 0,
      reportCount: reportCount.count || 0,
      bluettiProducts: bluettiProducts.count || 0,
      competitorProducts: competitorProducts.count || 0,
      avgBluettiPrice: Math.round((blAvgVal || 0) * 100) / 100,
      avgCompetitorPrice: Math.round((compAvgVal || 0) * 100) / 100,
      avgPriceGap,  // R10: 无价时为 null
      priceCoverage, // N4: 有价产品占比(%)
      primaryBrandName: primaryBrand?.name || 'Bluetti', // 本品名称（去写死）
      scope: { scoped: scope.scoped, projectId: scope.projectId, slug: scope.slug, brandIds: scope.brandIds },
    });
  } catch (error: any) {
    if (isScopeNotFound(error)) return res.status(400).json({ error: error.message });
    res.status(500).json({ error: '获取仪表盘数据失败', message: error.message });
  }
});

// S4：数据质量视图——逐字段覆盖率 + 缺陷计数（支撑仪表盘质量卡片与下钻）
router.get('/data-quality', (req: Request, res: Response) => {
  try {
    const region = ALLOWED_REGIONS.includes(String(req.query.region || '')) ? String(req.query.region) : null;
    const rFilter = region ? ` AND p.region = '${region}'` : '';

    // S1 作用域：数据质量口径同样收窄到项目品牌集
    const scope = resolveScope((req.query as Record<string, string>).p);
    const clause = brandScopeClause(scope);

    // 阶段6-T4：读收口 DashboardRepository（total/clean + 逐 flag 计数）
    const { total, clean } = DashboardRepository.dataQualityTotals(rFilter, clause);
    const countFlag = (flag: string) => DashboardRepository.countByQualityFlag(rFilter, flag, clause);
    const missingPrice = countFlag('missing_price');
    const missingImage = countFlag('missing_image');
    const missingCapacity = countFlag('missing_capacity');
    const missingSpecs = countFlag('missing_specs');
    const anyDefect = total - clean;
    const cov = (miss: number) => (total ? Math.round(((total - miss) / total) * 10000) / 100 : 0);
    res.json({
      total, clean, anyDefect,
      missing_price: missingPrice, missing_image: missingImage,
      missing_capacity: missingCapacity, missing_specs: missingSpecs,
      coverage: {
        price: cov(missingPrice),
        image: cov(missingImage),
        capacity: cov(missingCapacity),
        specs: cov(missingSpecs),
        overall: cov(anyDefect),
      },
      scope: { scoped: scope.scoped, projectId: scope.projectId, slug: scope.slug, brandIds: scope.brandIds },
    });
  } catch (error: any) {
    if (isScopeNotFound(error)) return res.status(400).json({ error: error.message });
    res.status(500).json({ error: '获取数据质量失败', message: error.message });
  }
});

// 仪表盘：每日快照（N3 同比/环比支撑）
// D-3：写入收口到 SnapshotService.writeDaily()，与 N9 cron 共用单源。
router.post('/snapshot', (_req: Request, res: Response) => {
  try {
    const result = SnapshotService.writeDaily();
    res.json({ ok: true, ...result });
  } catch (error: any) {
    res.status(500).json({ error: '快照写入失败', message: error.message });
  }
});

router.get('/snapshots', (req: Request, res: Response) => {
  try {
    const days = parseInt(req.query.days as string || '14', 10);
    const rows = DashboardRepository.listSnapshots(days) as any[];
    res.json(rows.reverse()); // 升序（旧→新，方便 sparkline）
  } catch (error: any) {
    res.status(500).json({ error: '获取快照列表失败', message: error.message });
  }
});

router.get('/deltas', (_req: Request, res: Response) => {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const yesterday = new Date(Date.now()-86400000).toISOString().slice(0, 10);
    const weekAgo  = new Date(Date.now()-7*86400000).toISOString().slice(0, 10);

    // 阶段6-T4：读收口 DashboardRepository.snapshotByDate
    const cur = DashboardRepository.snapshotByDate(today) as any;
    const prev = DashboardRepository.snapshotByDate(yesterday) as any;
    const wk  = DashboardRepository.snapshotByDate(weekAgo)  as any;

    function delta(curV: number|null|undefined, prevV: number|null|undefined): { value: number; label: string } | null {
      if (curV==null || prevV==null) return null;
      const d = Number((curV - prevV).toFixed(2));
      return { value: d, label: d>=0?`+${d}`:`${d}` };
    }

    res.json({
      today: cur?.snapshot_date || null,
      yesterday: prev?.snapshot_date || null,
      weekAgo: wk?.snapshot_date || null,
      totalProducts: delta(cur?.total_products, prev?.total_products),
      todayNew: delta(cur?.today_new, prev?.today_new),
      bluettiProducts: delta(cur?.bluetti_products, prev?.bluetti_products),
      competitorProducts: delta(cur?.competitor_products, prev?.competitor_products),
      avgPriceGap: delta(cur?.avg_price_gap, prev?.avg_price_gap),
      activeTasks: delta(cur?.active_tasks, prev?.active_tasks),
      reportCount: delta(cur?.report_count, prev?.report_count),
    });
  } catch (error: any) {
    res.status(500).json({ error: '获取环比数据失败', message: error.message });
  }
});

router.get('/summary', (_req: Request, res: Response) => {
  try {
    // 阶段6-T4：读收口 DashboardRepository.summaryOverview（返回原始行，下方映射沿用）
    const { brandCounts, categoryDist, recentTasks, recentReports, bluettiAvg, competitorsAvg } = DashboardRepository.summaryOverview();

    const priceComparison = competitorsAvg.map((c: any) => ({
      brand: c.name,
      avgPrice: Math.round(c.avg * 100) / 100,
      bluettiAvg: Math.round((bluettiAvg.avg || 0) * 100) / 100,
      gap: Math.round(((bluettiAvg.avg || 0) - c.avg) * 100) / 100,
    }));

    res.json({
      brandCounts: brandCounts.map((b: any) => ({ name: b.name, count: b.count })),
      categoryDistribution: categoryDist,
      recentTasks: recentTasks.map((t: any) => ({
        taskId: t.task_id,
        status: t.status,
        brands: JSON.parse(t.brands || '[]'),
        totalProducts: t.total_products,
        completedCount: t.completed_count,
        createdAt: t.created_at,
      })),
      recentReports: recentReports.map((r: any) => ({
        id: r.id,
        title: r.title,
        format: r.format,
        status: r.status,
        filePath: r.file_path,
        createdAt: r.created_at,
      })),
      priceComparison,
    });
  } catch (error: any) {
    res.status(500).json({ error: '获取摘要数据失败', message: error.message });
  }
});

export default router;
