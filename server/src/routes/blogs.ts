/**
 * 博客路由：挂载于 /api/blogs
 * 数据源为独立 blogs 表（Phase A 语言级实体）+ product_blogs 关联表（Phase C 收口双写），
 * 不再读 products.blogs 内嵌 JSON。
 *   GET    /api/blogs            列表（brand/region/language/site/q 过滤 + 分页 + facets）
 *   GET    /api/blogs/export     CSV 导出（同过滤条件，UTF-8 BOM，Excel 直接打开）
 *   PUT    /api/blogs/:id        编辑（title/excerpt/url/published_at/language）
 *   DELETE /api/blogs/:id        删除（FK ON DELETE CASCADE 连带清 product_blogs）
 */
import express, { Request, Response } from 'express';
import { REGION_LABELS } from './_shared.js';
import { BlogRepository } from '../database/repositories/BlogRepository.js';
import { BrandRepository } from '../database/repositories/BrandRepository.js';

const router = express.Router();

/** 组装 WHERE 子句与参数（brand/region/language/site/q） */
function buildFilters(q: Request['query']): { where: string; params: any[] } {
  const clauses: string[] = ['1=1'];
  const params: any[] = [];
  if (q.brand) { clauses.push('bl.brand_id = ?'); params.push(parseInt(String(q.brand), 10)); }
  if (q.region) { clauses.push('bl.region = ?'); params.push(String(q.region)); }
  if (q.language) { clauses.push('bl.language = ?'); params.push(String(q.language)); }
  if (q.site) { clauses.push('bl.site_id = ?'); params.push(parseInt(String(q.site), 10)); }
  if (q.q) {
    const kw = `%${String(q.q).trim()}%`;
    clauses.push('(bl.title LIKE ? OR bl.url LIKE ? OR bl.excerpt LIKE ?)');
    params.push(kw, kw, kw);
  }
  return { where: clauses.join(' AND '), params };
}

// 列表列与排序常量已上移至 BlogRepository（SELECT_COLS / ORDER_BY），供列表/导出/详情复用（阶段6-T4 读收口）

// 列表 + facets
router.get('/', (req: Request, res: Response) => {
  try {
    const { where, params } = buildFilters(req.query);
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const pageSize = Math.min(500, Math.max(1, parseInt(String(req.query.pageSize || '50'), 10) || 50));
    const offset = (page - 1) * pageSize;

    // 阶段6-T4：收口 BlogRepository
    const total = BlogRepository.countByFilters(where, params);
    const rows = BlogRepository.findList(where, params, pageSize, offset)
      .map((r: any) => ({ ...r, region_label: REGION_LABELS[r.region] || r.region }));

    // facets（跨全表，供筛选下拉稳定展示）
    const languages = BlogRepository.facetsLanguages();
    const brands = BlogRepository.facetsBrands();
    const regions = BlogRepository.facetsRegions()
      .map((r: any) => ({ ...r, label: REGION_LABELS[r.region] || r.region }));

    res.json({ data: rows, meta: { total, page, pageSize }, facets: { languages, brands, regions } });
  } catch (error: any) {
    res.status(500).json({ error: '获取博客列表失败', message: error.message });
  }
});

/** CSV 单元格转义（含逗号/引号/换行时包引号，内部引号转双引号） */
function csvCell(v: any): string {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// CSV 导出（同过滤条件，不分页）
router.get('/export', (req: Request, res: Response) => {
  try {
    const { where, params } = buildFilters(req.query);
    // 阶段6-T4：收口 BlogRepository.findExportRows
    const rows = BlogRepository.findExportRows(where, params);

    const header = ['品牌', '区域', '语言', '标题', '链接', '摘要', '发布时间', '关联产品数', '关联产品'];
    const lines = [header.map(csvCell).join(',')];
    for (const r of rows) {
      lines.push([
        r.brand_name, REGION_LABELS[r.region] || r.region, r.language,
        r.title, r.url, r.excerpt, r.published_at, r.product_count, r.product_names,
      ].map(csvCell).join(','));
    }
    const csv = '\uFEFF' + lines.join('\r\n'); // UTF-8 BOM，Excel 中文不乱码
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="blogs_${stamp}.csv"`);
    res.send(csv);
  } catch (error: any) {
    res.status(500).json({ error: '导出博客失败', message: error.message });
  }
});

// 编辑博客（可改 title/excerpt/url/published_at/language）
router.put('/:id', (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    const exist = BlogRepository.getById(id);
    if (!exist) return res.status(404).json({ error: '博客不存在' });

    const { title, excerpt, url, published_at, language } = req.body || {};
    try {
      BlogRepository.update(id, { title, excerpt, url, published_at, language });
    } catch (e: any) {
      if (String(e.message).includes('UNIQUE')) return res.status(409).json({ error: '同站已存在相同 URL 的博客' });
      if (String(e.message).includes('不能为空')) return res.status(400).json({ error: 'url 不能为空' });
      throw e;
    }
    // 阶段6-T4：读收口 BlogRepository.findByIdDetailed
    const updated = BlogRepository.findByIdDetailed(id) as any;
    res.json({ data: { ...updated, region_label: REGION_LABELS[updated.region] || updated.region } });
  } catch (error: any) {
    res.status(500).json({ error: '更新博客失败', message: error.message });
  }
});

// 删除博客（FK CASCADE 连带清 product_blogs 关联）
router.delete('/:id', (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    const changes = BlogRepository.delete(id);
    if (changes === 0) return res.status(404).json({ error: '博客不存在' });
    res.json({ data: { id, deleted: true } });
  } catch (error: any) {
    res.status(500).json({ error: '删除博客失败', message: error.message });
  }
});

// 批量删除博客（事务内逐条 DELETE，返回成功/失败明细）
router.post('/batch-delete', (req: Request, res: Response) => {
  try {
    const ids: number[] = Array.isArray(req.body.ids)
      ? req.body.ids.map((v: any) => parseInt(v, 10)).filter((v: number) => !isNaN(v))
      : [];
    if (ids.length === 0) return res.status(400).json({ error: '请提供要删除的 ID 列表' });

    const results = BlogRepository.deleteBatch(ids);
    const deleted = results.filter(r => r.ok).length;
    res.json({ data: { deleted, total: ids.length, details: results } });
  } catch (error: any) {
    res.status(500).json({ error: '批量删除失败', message: error.message });
  }
});

/**
 * P1-1（R-总-7）：手动创建博客（运营补录自主权）。
 * 必填 brand_id / region / language / url；title/excerpt/published_at/image_url/site_id 可选。
 * 命中 UNIQUE(url) 转 409（与 PUT 行为一致）。
 */
router.post('/', (req: Request, res: Response) => {
  try {
    const { brand_id, region, language, url, title, excerpt, published_at, image_url, site_id } = req.body || {};
    if (brand_id === undefined || isNaN(parseInt(String(brand_id), 10))) {
      return res.status(400).json({ error: 'brand_id 无效' });
    }
    if (!region || !String(region).trim()) return res.status(400).json({ error: 'region 不能为空' });
    if (!language || !String(language).trim()) return res.status(400).json({ error: 'language 不能为空' });
    if (!url || !String(url).trim()) return res.status(400).json({ error: 'url 不能为空' });

    // 阶段6-T4：收口 BrandRepository.getById
    const brand = BrandRepository.getById(parseInt(String(brand_id), 10));
    if (!brand) return res.status(404).json({ error: '品牌不存在' });

    let id: number;
    try {
      id = BlogRepository.create({
        brand_id: parseInt(String(brand_id), 10),
        region: String(region).trim(),
        language: String(language).trim().toLowerCase(),
        url: String(url).trim(),
        title, excerpt, published_at: published_at ?? null, image_url, site_id: site_id != null ? Number(site_id) : null,
      });
    } catch (e: any) {
      if (String(e.message).includes('UNIQUE')) return res.status(409).json({ error: '同站已存在相同 URL 的博客' });
      throw e;
    }
    // 阶段6-T4：收口 BlogRepository.findByIdDetailed
    const created = BlogRepository.findByIdDetailed(id) as any;
    res.status(201).json({ data: { ...created, region_label: REGION_LABELS[created.region] || created.region } });
  } catch (error: any) {
    res.status(500).json({ error: '创建博客失败', message: error.message });
  }
});

export default router;
