/**
 * 报告内容生成（纯函数，无 I/O、无 DB）。
 * 从 routes/reports.ts 迁出（A5-b），与 HTTP/文件写入解耦。
 * 输入：analysis_results 行（含 matrix/insights/recommendations，JSON 字符串或已解析对象）。
 * 输出：markdown / HTML 字符串。
 */
import { safeParseJSON } from '../routes/_shared.js';

/** 报告矩阵品牌列（阶段3：列集合数据驱动，不再硬编码 4 品牌） */
export interface ReportBrandColumn {
  key: string;
  display: string;
  isCompetitor?: boolean;
}

/**
 * 解析报告矩阵的品牌列（保持本模块纯函数契约——无 DB）：
 * 优先用调用方传入的 brandColumns（reportService 从 brands 表派生）；
 * 未传时从矩阵数据 brandPrices 键并集自推导（展示名=键首字母大写）。
 */
function resolveBrandColumns(matrix: any[], provided?: ReportBrandColumn[]): ReportBrandColumn[] {
  if (provided && provided.length) return provided;
  const seen = new Set<string>();
  const cols: ReportBrandColumn[] = [];
  for (const item of matrix) {
    const bp = item.brandPrices || item.brand_prices || {};
    for (const key of Object.keys(bp)) {
      if (seen.has(key)) continue;
      seen.add(key);
      cols.push({ key, display: key.charAt(0).toUpperCase() + key.slice(1) });
    }
  }
  return cols;
}

/** 概述句：有本品/竞品信息时按角色分述，否则平铺 */
function overviewSentence(cols: ReportBrandColumn[]): string {
  const primary = cols.filter(c => c.isCompetitor === false);
  const rivals = cols.filter(c => c.isCompetitor !== false);
  if (primary.length && rivals.length) {
    return `${primary.map(c => c.display).join('、')}（本品）及 ${rivals.map(c => c.display).join('、')}（竞品）`;
  }
  return cols.map(c => c.display).join('、') || '各品牌';
}

/** 生成 MD 报告内容 */
export function generateMDReport(analysis: any, brandColumns?: ReportBrandColumn[]): string {
  const matrix = safeParseJSON(analysis.matrix, []);
  const insights = safeParseJSON(analysis.insights, []);
  const cols = resolveBrandColumns(matrix, brandColumns);

  let md = `# 竞品情报分析报告

> 生成时间: ${analysis.analyzed_at || analysis.created_at}

---

## 一、概述

本报告基于对 ${overviewSentence(cols)} 的产品价格数据进行分析，
涵盖储能、太阳能板、电池包、配件四大品类，按容量和产品类型细分。

## 二、价格矩阵

| 品类 | 容量段 | 类型 ${cols.map(c => `| ${c.display}均价 `).join('')}|
|------|--------|------${cols.map(() => '|--------').join('')}|
`;

  for (const item of matrix.slice(0, 30)) {
    const bp = item.brandPrices || item.brand_prices || {};
    md += `| ${item.category} | ${item.subCategory || item.sub_category} | ${item.type} `;
    for (const col of cols) {
      const d = bp[col.key];
      md += d ? `| $${(d.avgPrice || d.avg_price || 0).toFixed(0)} ` : '| N/A ';
    }
    md += '|\n';
  }

  md += '\n## 三、分析洞察\n\n';
  for (const ins of insights.slice(0, 10)) {
    md += `### ${ins.title}\n`;
    md += `- **类型**: ${ins.type}\n`;
    md += `- **严重程度**: ${ins.severity}\n`;
    md += `- **描述**: ${ins.description}\n\n`;
  }

  md += '\n## 四、建议\n\n';
  md += analysis.recommendations || '暂无建议\n';
  md += '\n---\n*本报告由竞品情报系统自动生成*\n';
  return md;
}

/** 生成 HTML 报告内容 */
export function generateHTMLReport(analysis: any, brandColumns?: ReportBrandColumn[]): string {
  const matrix = safeParseJSON(analysis.matrix, []);
  const insights = safeParseJSON(analysis.insights, []);
  const cols = resolveBrandColumns(matrix, brandColumns);

  let html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8">
<title>竞品情报分析报告</title>
<style>
body{font-family:'Microsoft YaHei',sans-serif;max-width:1200px;margin:0 auto;padding:20px;color:#333;background:#f5f5f5}
.header{background:#00A0E9;color:white;padding:30px;border-radius:8px;margin-bottom:20px}
.header h1{margin:0;font-size:24px}
.header p{margin:8px 0 0;opacity:0.85}
.card{background:white;border-radius:8px;padding:20px;margin-bottom:16px;box-shadow:0 2px 4px rgba(0,0,0,0.1)}
h2{color:#00A0E9;border-bottom:2px solid #e5e7eb;padding-bottom:8px}
table{width:100%;border-collapse:collapse;margin:12px 0}
th,td{border:1px solid #e5e7eb;padding:8px 12px;text-align:left}
th{background:#f9fafb;font-weight:600}
.insight{margin:12px 0;padding:12px;border-left:4px solid #00A0E9;background:#f0f9ff;border-radius:0 4px 4px 0}
.insight.warning{border-color:#f39c12;background:#fff8e1}
.insight.critical{border-color:#e74c3c;background:#fff0f0}
.footer{text-align:center;color:#9ca3af;margin-top:30px;font-size:13px}
</style></head><body>
<div class="header"><h1>竞品情报分析报告</h1>
<p>生成时间: ${analysis.analyzed_at || analysis.created_at}</p></div>
<div class="card"><h2>一、概述</h2><p>基于 ${overviewSentence(cols)} 的产品价格数据分析。</p></div>
<div class="card"><h2>二、价格矩阵</h2>
<table><tr><th>品类</th><th>容量段</th><th>类型</th>${cols.map(c => `<th>${c.display}</th>`).join('')}</tr>`;

  for (const item of matrix.slice(0, 30)) {
    const bp = item.brandPrices || item.brand_prices || {};
    html += `<tr><td>${item.category}</td><td>${item.subCategory || item.sub_category}</td><td>${item.type}</td>`;
    for (const col of cols) {
      const d = bp[col.key];
      html += d ? `<td>$${(d.avgPrice || d.avg_price || 0).toFixed(0)}</td>` : '<td>N/A</td>';
    }
    html += '</tr>';
  }

  html += '</table></div><div class="card"><h2>三、分析洞察</h2>';
  for (const ins of insights.slice(0, 10)) {
    html += `<div class="insight ${ins.severity}"><strong>${ins.title}</strong> | ${ins.type}<br>${ins.description}</div>`;
  }
  html += '</div><div class="card"><h2>四、策略建议</h2><p>' + (analysis.recommendations || '暂无建议') + '</p></div>';
  html += `<div class="footer">本报告由竞品情报系统自动生成 | ${new Date().toISOString().slice(0, 10)}</div></body></html>`;

  return html;
}
