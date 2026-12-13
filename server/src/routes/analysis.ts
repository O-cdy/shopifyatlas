/**
 * 分析路由：/api/analysis/*
 */
import express, { Request, Response } from 'express';
import { safeParseJSON } from './_shared.js';
import { AnalysisRepository } from '../database/repositories/AnalysisRepository.js';
import { resolveScope, projectScopeClause, isScopeNotFound } from '../scope/queryScope.js';

const router = express.Router();

// 分析结果列表（供报告中心下拉筛选使用）
router.get('/', (req: Request, res: Response) => {
  try {
    const scope = resolveScope((req.query as Record<string, string>).p);
    const clause = projectScopeClause(scope);
    const pageSize = Math.min(Number(req.query.pageSize) || 20, 100);
    const rows = AnalysisRepository.list(pageSize, clause.sql, clause.params);
    const total = AnalysisRepository.countAll(clause.sql, clause.params);
    res.json({ data: rows, total, scope: { scoped: scope.scoped, projectId: scope.projectId, slug: scope.slug } });
  } catch (error: any) {
    if (isScopeNotFound(error)) return res.status(400).json({ error: error.message });
    console.error('[analysis] GET / 列表失败:', error);
    res.status(500).json({ error: '获取分析列表失败', message: error.message });
  }
});

router.get('/latest', (req: Request, res: Response) => {
  try {
    const scope = resolveScope((req.query as Record<string, string>).p);
    const clause = projectScopeClause(scope);
    const latest = scope.scoped ? AnalysisRepository.findLatestScoped(clause.sql, clause.params) : AnalysisRepository.findLatest();

    if (!latest) {
      return res.json({ data: null, message: '暂无分析数据，请先执行爬取和分析' });
    }

    res.json({
      data: {
        id: latest.id,
        crawlTaskId: latest.crawl_task_id,
        matrix: safeParseJSON(latest.matrix, []),
        insights: safeParseJSON(latest.insights || '[]', []),
        recommendations: latest.recommendations,
        analyzedAt: latest.analyzed_at,
        createdAt: latest.created_at,
      },
    });
  } catch (error: any) {
    if (isScopeNotFound(error)) return res.status(400).json({ error: error.message });
    res.status(500).json({ error: '获取分析数据失败', message: error.message });
  }
});

router.get('/matrix', (req: Request, res: Response) => {
  try {
    const scope = resolveScope((req.query as Record<string, string>).p);
    const clause = projectScopeClause(scope);
    const latest = (scope.scoped ? AnalysisRepository.findLatestScoped(clause.sql, clause.params) : AnalysisRepository.findLatest()) as any;

    if (!latest) {
      return res.json({ matrix: [], message: '暂无价格矩阵数据' });
    }

    res.json({
      matrix: safeParseJSON(latest.matrix, []),
      analyzedAt: latest.analyzed_at,
    });
  } catch (error: any) {
    if (isScopeNotFound(error)) return res.status(400).json({ error: error.message });
    res.status(500).json({ error: '获取价格矩阵失败', message: error.message });
  }
});

// 删除分析结果（P4：analysis_results 无磁盘文件、无 FK 子表，安全直删）
router.delete('/:id', (req: Request, res: Response) => {
  try {
    const id = req.params.id;
    const row = AnalysisRepository.findById(id);

    if (!row) {
      return res.status(404).json({ error: '分析记录不存在' });
    }

    const changes = AnalysisRepository.delete(id);
    res.json({ data: { id: Number(id), deleted: changes > 0 } });
  } catch (error: any) {
    res.status(500).json({ error: '删除分析记录失败', message: error.message });
  }
});

router.post('/run', async (_req: Request, res: Response) => {
  try {
    const { PriceAnalyzer } = await import('../analyzer/PriceAnalyzer.js');

    const priceAnalyzer = new PriceAnalyzer();
    const matrix = await priceAnalyzer.generatePriceMatrix();
    const insights = priceAnalyzer.ruleBasedAnalysis(matrix);

    // 保存
    AnalysisRepository.create({
      matrix,
      insights,
      recommendations: '基于规则引擎自动分析',  // 如果 SDK 可用会替换为AI洞察
      analyzedAt: new Date().toISOString(),
    });

    res.json({
      success: true,
      matrix,
      insights,
      recommendations: '基于规则引擎自动分析',
    });
  } catch (error: any) {
    res.status(500).json({ error: '执行分析失败', message: error.message });
  }
});

/**
 * P1-1（R-总-7）：手动创建分析记录（运营补录自主权，无需触发 PriceAnalyzer）。
 * 必填 matrix；insights/analyzedAt 可选。复用 AnalysisRepository.create（与 /run 同落库路径）。
 */
router.post('/', (req: Request, res: Response) => {
  try {
    const { matrix, insights, recommendations, analyzedAt } = req.body || {};
    if (matrix === undefined || matrix === null) return res.status(400).json({ error: 'matrix 不能为空' });

    const id = AnalysisRepository.create({
      matrix,
      insights: insights ?? [],
      recommendations: recommendations || '手动创建的分析记录',
      analyzedAt: analyzedAt || new Date().toISOString(),
    });
    const created = AnalysisRepository.findById(id);
    res.status(201).json({
      success: true,
      data: {
        id: created.id,
        crawlTaskId: created.crawl_task_id,
        matrix: safeParseJSON(created.matrix, []),
        insights: safeParseJSON(created.insights || '[]', []),
        recommendations: created.recommendations,
        analyzedAt: created.analyzed_at,
        createdAt: created.created_at,
      },
    });
  } catch (error: any) {
    res.status(500).json({ error: '创建分析失败', message: error.message });
  }
});

export default router;
