/**
 * 报告路由：/api/reports/*
 * 注意：本文件位于 server/dist/routes/，reportsDir 需用 '../../../data/reports'
 * （比 app.ts 多一层目录深度）。
 */
import express, { Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import { formatReport } from './_shared.js';
import { resolveScope, projectScopeClause, isScopeNotFound } from '../scope/queryScope.js';
import { ReportsRepository } from '../database/repositories/ReportsRepository.js';
import { AnalysisRepository } from '../database/repositories/AnalysisRepository.js';
import { generateReports } from '../report/reportService.js';

const router = express.Router();

/**
 * 删除单条报告：删磁盘文件（缺失则忽略）+ 删 DB 行。
 * 供 DELETE /:id 与 POST /batch-delete 共用，保证双路径行为一致（文件+行一致清理）。
 */
function deleteReportById(id: string | number): { found: boolean; deleted: boolean } {
  const report = ReportsRepository.getById(id);
  if (!report) return { found: false, deleted: false };
  if (report.file_path) {
    try {
      if (fs.existsSync(report.file_path)) fs.unlinkSync(report.file_path);
    } catch (fileErr: any) {
      console.warn(`[Report] 删除文件失败（已忽略）: ${report.file_path} - ${fileErr.message}`);
    }
  }
  const changes = ReportsRepository.delete(id);
  return { found: true, deleted: changes > 0 };
}

// 报告列表（支持 ?analysis_id= 按来源分析筛选）
router.get('/', (req: Request, res: Response) => {
  try {
    const { page = '1', pageSize = '20', analysis_id } = req.query as Record<string, string>;
    const pageNum = Math.max(1, parseInt(page) || 1);
    const pageSizeNum = Math.min(100, Math.max(1, parseInt(pageSize) || 20));
    const offset = (pageNum - 1) * pageSizeNum;
    const analysisFilter = analysis_id && analysis_id !== '' ? Number(analysis_id) : null;

    let whereClause = '';
    const filterParams: any[] = [];

    if (analysisFilter != null && !isNaN(analysisFilter)) {
      whereClause = ' WHERE r.analysis_id = ?';
      filterParams.push(analysisFilter);
    }

    // S1 作用域：项目事实表按 project_id 收窄；与 analysis_id 过滤正交叠加。
    // SQL 片段一律取自 queryScope 单一真相源，禁止路由内联（sql-verify 守卫）。
    const scope = resolveScope((req.query as Record<string, string>).p);
    const scopeClause = projectScopeClause(scope, 'r');
    if (scope.scoped) {
      whereClause += whereClause ? scopeClause.sql : ' WHERE ' + scopeClause.sql.trim().replace(/^AND\s+/, '');
      filterParams.push(...scopeClause.params);
    }

    const countResult = { total: ReportsRepository.countWithFilter(whereClause, filterParams) };
    const reports = ReportsRepository.listWithFilter(whereClause, filterParams, pageSizeNum, offset);

    res.json({
      data: reports.map((r: any) => formatReport(r)),
      total: countResult.total,
      page: pageNum,
      pageSize: pageSizeNum,
      scope: { scoped: scope.scoped, projectId: scope.projectId, slug: scope.slug },
    });
  } catch (error: any) {
    if (isScopeNotFound(error)) return res.status(400).json({ error: error.message });
    res.status(500).json({ error: '获取报告列表失败', message: error.message });
  }
});

// 删除报告（P4：DB 行 + 磁盘文件；N1：共用 deleteReportById）
router.delete('/:id', (req: Request, res: Response) => {
  try {
    const id = req.params.id;
    const { found, deleted } = deleteReportById(id);
    if (!found) {
      return res.status(404).json({ error: '报告不存在' });
    }
    res.json({ data: { id: Number(id), deleted } });
  } catch (error: any) {
    res.status(500).json({ error: '删除报告失败', message: error.message });
  }
});

// 批量删除报告（N1：消解 P4 R4 累积；共用 deleteReportById 保证文件+行一致清理）
router.post('/batch-delete', (req: Request, res: Response) => {
  try {
    const { ids } = req.body || {};
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ error: '请提供要删除的报告 ID 列表' });
    }
    const details: { id: number; ok: boolean; reason: string }[] = [];
    for (const id of ids) {
      const { found, deleted } = deleteReportById(id);
      details.push({
        id: Number(id),
        ok: deleted,
        reason: !found ? 'not-found' : deleted ? 'ok' : 'delete-failed',
      });
    }
    res.json({
      data: {
        deleted: details.filter((d) => d.ok).length,
        total: ids.length,
        details,
      },
    });
  } catch (error: any) {
    res.status(500).json({ error: '批量删除报告失败', message: error.message });
  }
});

// 报告下载
router.get('/:id/download', (req: Request, res: Response) => {
  try {
    const report = ReportsRepository.getById(req.params.id) as any;

    if (!report || !report.file_path) {
      return res.status(404).json({ error: '报告文件不存在' });
    }

    res.download(report.file_path, `${report.title}.${report.format}`);
  } catch (error: any) {
    res.status(500).json({ error: '下载报告失败', message: error.message });
  }
});

// 报告预览
router.get('/:id/preview', (req: Request, res: Response) => {
  try {
    const report = ReportsRepository.getById(req.params.id) as any;

    if (!report || !report.file_path) {
      return res.status(404).json({ error: '报告文件不存在' });
    }

    // HTML 报告直接返回内容，其他格式返回下载链接
    if (report.format === 'html') {
      import('fs').then(fs => {
        const content = fs.readFileSync(report.file_path, 'utf-8');
        res.send(content);
      });
    } else {
      res.json({
        format: report.format,
        title: report.title,
        downloadUrl: `/api/reports/${report.id}/download`,
        message: '非 HTML 格式，请点击下载查看',
      });
    }
  } catch (error: any) {
    res.status(500).json({ error: '预览报告失败', message: error.message });
  }
});

// 生成报告（A5-b：生成逻辑迁至 server/src/report/，路由仅做 HTTP 编排）
router.post('/generate', async (req: Request, res: Response) => {
  try {
    const { format: requestedFormat } = req.body || {};

    // 获取最新分析结果（阶段6-T4：读收口 AnalysisRepository.findLatest）
    const analysis = AnalysisRepository.findLatest() as any;

    if (!analysis) {
      return res.status(400).json({ error: '请先执行分析' });
    }

    // reportsDir 保留在路由侧按自身 __dirname 深度解析（与 app.ts 同基准），
    // 避免 report/ 模块内相对路径因编译目录深度错位（R-A5-b-1）
    const reportsDir = path.join(__dirname, '../../../data/reports');
    const generatedReports = await generateReports(analysis, requestedFormat, reportsDir);

    res.json({
      success: true,
      message: `已生成 ${generatedReports.length} 个报告`,
      reports: generatedReports,
    });
  } catch (error: any) {
    res.status(500).json({ error: '生成报告失败', message: error.message });
  }
});

/**
 * P1-1（R-总-7）：手动创建报告（运营补录自主权）。
 * 必填 title / format（md/html/json/pdf）；analysis_id 可选（溯源），task_id 缺省 NULL（非爬取产生）。
 */
router.post('/', (req: Request, res: Response) => {
  try {
    const { title, format, status, analysis_id, summary, file_path, file_size, task_id } = req.body || {};
    if (!title || String(title).trim() === '') return res.status(400).json({ error: 'title 不能为空' });
    const allowedFmt = ['md', 'html', 'json', 'pdf'];
    if (!format || !allowedFmt.includes(format)) {
      return res.status(400).json({ error: `format 取值非法（应为 ${allowedFmt.join('/')}）` });
    }
    const id = ReportsRepository.create({
      title: String(title).trim(),
      format,
      file_path: file_path || '',
      file_size: file_size ?? 0,
      status: status || 'manual',
      analysis_id: analysis_id != null ? Number(analysis_id) : null,
      task_id: task_id != null ? Number(task_id) : null,
      summary: summary ?? {},
    });
    const created = ReportsRepository.getById(id);
    res.status(201).json({ success: true, data: formatReport(created) });
  } catch (error: any) {
    res.status(500).json({ error: '创建报告失败', message: error.message });
  }
});

// P1-1：编辑报告（白名单 title/format/status/summary/analysis_id）
router.put('/:id', (req: Request, res: Response) => {
  try {
    const id = req.params.id;
    const exist = ReportsRepository.getById(id);
    if (!exist) return res.status(404).json({ error: '报告不存在' });

    const { title, format, status, analysis_id, summary } = req.body || {};
    const changes = ReportsRepository.update(Number(id), {
      title, format, status,
      analysis_id: analysis_id === undefined ? undefined : (analysis_id === null ? null : Number(analysis_id)),
      summary,
    });
    if (changes === 0) return res.status(400).json({ error: '无可更新字段' });

    const updated = ReportsRepository.getById(id);
    res.json({ success: true, data: formatReport(updated) });
  } catch (error: any) {
    res.status(500).json({ error: '更新报告失败', message: error.message });
  }
});

export default router;
