/**
 * 报告生成服务（A5-b 从 routes/reports.ts 迁出）。
 * 职责：根据分析结果，按请求格式（md/html/pdf）生成文件并落库。
 * 纯内容生成见 generateReport.ts；本模块只做「编排 + I/O + DB」。
 *
 * 注意：reportsDir 由调用方（路由）按自身 __dirname 深度解析后传入，
 * 避免在 report/ 模块内用相对路径导致 data 目录错位（R-A5-b-1）。
 */
import fs from 'fs';
import path from 'path';
import { ReportsRepository } from '../database/repositories/ReportsRepository.js';
import { generateMDReport, generateHTMLReport } from './generateReport.js';
import type { ReportBrandColumn } from './generateReport.js';
import { getRuntimeBrandPairs } from '../services/brandKeys.js';

export interface GeneratedReport {
  format: string;
  path: string;
}

/**
 * 生成报告（同步写文件 + 落库，行为等价原 routes/reports.ts 内联逻辑）。
 * @param analysis   analysis_results 行（含 matrix/insights/recommendations）
 * @param requestedFormat 'md' | 'html' | 'pdf' | undefined（缺省 ['md','html']）
 * @param reportsDir     报告输出目录（绝对/相对，由路由按深度解析）
 */
export async function generateReports(
  analysis: any,
  requestedFormat: string | undefined,
  reportsDir: string,
): Promise<GeneratedReport[]> {
  const validFormats = ['md', 'html', 'pdf'];
  const formats: string[] =
    requestedFormat && validFormats.includes(requestedFormat)
      ? [requestedFormat]
      : ['md', 'html'];

  if (!fs.existsSync(reportsDir)) fs.mkdirSync(reportsDir, { recursive: true });

  // 阶段3：品牌列从 brands 表派生（generateReport 保持纯函数，列由编排层注入）
  const brandColumns: ReportBrandColumn[] = getRuntimeBrandPairs();

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const reportBase = path.join(reportsDir, `report-${timestamp}`);
  const generatedReports: GeneratedReport[] = [];

  for (const fmt of formats) {
    try {
      let content: string;
      let fileExt: string;
      let storedFormat: string;
      let label: string;
      if (fmt === 'md') {
        content = generateMDReport(analysis, brandColumns);
        fileExt = 'md'; storedFormat = 'md'; label = 'md';
      } else if (fmt === 'html') {
        content = generateHTMLReport(analysis, brandColumns);
        fileExt = 'html'; storedFormat = 'html'; label = 'html';
      } else {
        // PDF：先生成HTML再用 puppeteer 打印（降级为 HTML + 提示）
        content = generateHTMLReport(analysis, brandColumns);
        fileExt = 'html'; storedFormat = 'pdf-html'; label = 'pdf(降级为HTML)';
      }
      const filePath = `${reportBase}.${fileExt}`;
      fs.writeFileSync(filePath, content);
      ReportsRepository.create({
        title: `竞品分析报告-${timestamp}`,
        format: storedFormat,
        file_path: filePath,
        file_size: content.length,
        status: 'completed',
        analysis_id: analysis.id,
      });
      generatedReports.push({ format: label, path: filePath });
    } catch (genErr: any) {
      console.error(`[Report] 生成${fmt}报告失败:`, genErr.message);
    }
  }

  // 与原路由一致：写库后留 500ms 缓冲（前端轮询/文件落盘稳定）
  await new Promise((resolve) => setTimeout(resolve, 500));
  return generatedReports;
}
