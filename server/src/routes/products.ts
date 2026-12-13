/**
 * 产品路由：/api/products/*
 * 注意：/brands 必须在 /:id 之前注册，避免被 :id 捕获。
 */
import express, { Request, Response } from 'express';
import fs from 'fs';
import { ProductRepository } from '../database/repositories/ProductRepository.js';
import { VariantRepository } from '../database/repositories/VariantRepository.js';
import { BrandRepository } from '../database/repositories/BrandRepository.js';
import { PriceHistoryRepository } from '../database/repositories/PriceHistoryRepository.js';
import { QUALITY_FACET_VALUES, qualityPredicate } from '../database/productQuality.js';
import { formatProductRow, safeParseJSON } from './_shared.js';
import { resolveScope, brandScopeClause, isScopeNotFound } from '../scope/queryScope.js';
import type { ProjectScope } from '@cia/shared';

const router = express.Router();

/**
 * S1 作用域注入：解析 ?p= 并把品牌集并入产品 WHERE（与原有筛选同源）。
 * 无 p → legacy 全库；非法 p → 400。列表/分面/导出共用，杜绝三处口径漂移。
 */
function scopedFilters(query: Request['query']): { whereSQL: string; params: any[]; scope: ProjectScope } {
  const scope = resolveScope((query as Record<string, string>).p);
  const built = buildProductFilters(query);
  const clause = brandScopeClause(scope);
  return { whereSQL: built.whereSQL + clause.sql, params: [...built.params, ...clause.params], scope };
}

/** 响应里附带作用域元数据，供上下文头/审计验证「数据确实按项目收窄」 */
function scopeMeta(scope: ProjectScope) {
  return { scoped: scope.scoped, projectId: scope.projectId, slug: scope.slug, brandIds: scope.brandIds };
}

/**
 * M2-A 健壮性：内联编辑 PUT 入参校验。
 * 防止：① 空/空字符串写入 NOT NULL 列（导致 500 或产品名被清空）；
 *       ② 负数 / 非数字写入 REAL 列；③ 非法 type 枚举；④ 非对象 specs。
 * 返回 errors 时调用方应回 400，而非让 DB 抛异常或静默写入脏数据。
 */
const PRODUCT_TYPE_VALUES = ['组合品', '单品'];
const NUMERIC_FIELDS = ['price', 'original_price', 'capacity_kwh', 'power_watt'];

function validateProductPatch(body: Record<string, any>): Record<string, string> {
  const errors: Record<string, string> = {};
  const nonEmpty = (k: string) => {
    if (body[k] === undefined) return;
    if (typeof body[k] !== 'string' || body[k].trim() === '') {
      errors[k] = `${k} 不能为空`;
    }
  };

  nonEmpty('name');
  nonEmpty('category');
  nonEmpty('sub_category');
  nonEmpty('spec_type');

  if (body.type !== undefined && !PRODUCT_TYPE_VALUES.includes(body.type)) {
    errors.type = `type 取值非法（应为 ${PRODUCT_TYPE_VALUES.join('/')}）`;
  }

  for (const f of NUMERIC_FIELDS) {
    if (body[f] === undefined) continue;
    if (body[f] === null) continue; // 允许清空（置空）
    const n = Number(body[f]);
    if (!Number.isFinite(n) || n < 0) {
      errors[f] = `${f} 必须为非负数字`;
    }
  }

  if (body.specs !== undefined && body.specs !== null && typeof body.specs !== 'object') {
    errors.specs = 'specs 必须为对象';
  }

  return errors;
}


/** 组装产品 WHERE 子句与参数（与 GET / 和 GET /export 共用，避免过滤逻辑漂移） */
function buildProductFilters(query: Request['query'], exclude?: string): { whereSQL: string; params: any[] } {
  let whereSQL = 'WHERE p.is_active = 1';
  const params: any[] = [];
  const { search, brand, category, sub_category, type, region, quality } = query as Record<string, string>;

  // 品牌筛选（支持逗号分隔多品牌）
  if (brand && exclude !== 'brand') {
    const brands = brand.split(',').map(b => b.trim());
    whereSQL += ` AND b.name IN (${brands.map(() => '?').join(',')})`;
    params.push(...brands);
  }
  if (category && exclude !== 'category') { whereSQL += ' AND p.category = ?'; params.push(category); }
  if (sub_category && exclude !== 'sub_category') { whereSQL += ' AND p.sub_category = ?'; params.push(sub_category); }
  if (type && exclude !== 'type') { whereSQL += ' AND p.type = ?'; params.push(type); }
  // 参数化防注入；仅作为等值过滤
  if (region && exclude !== 'region') { whereSQL += ' AND p.region = ?'; params.push(region); }
  // S3：按数据质量缺陷筛选。阶段2(#461)：谓词收口至 database/productQuality.ts 单源，
  // 与 /facets 的 quality 分面计数共用同一份判据，杜绝「分面显示 N、筛出 M」的口径漂移。
  if (quality && exclude !== 'quality') {
    const q = qualityPredicate(quality);
    whereSQL += ` AND ${q.sql}`;
    params.push(...q.params);
  }
  if (search && exclude !== 'search') {
    whereSQL += ' AND (p.name LIKE ? OR p.description LIKE ?)';
    params.push(`%${search}%`, `%${search}%`);
  }
  return { whereSQL, params };
}

// 产品列表（支持 search/brand/category/sub_category/type/region/quality/sortBy 筛选）
router.get('/', (req: Request, res: Response) => {
  try {
    const {
      page = '1', pageSize = '20', sortBy = 'updated_at', sortOrder = 'DESC',
    } = req.query as Record<string, string>;

    const pageNum = Math.max(1, parseInt(page) || 1);
    // F1: 放开单页上限以支撑"全量加载 + 品牌分组"展示（前端默认传 5000）
    const pageSizeNum = Math.min(5000, Math.max(1, parseInt(pageSize) || 20));
    const offset = (pageNum - 1) * pageSizeNum;

    const { whereSQL, params, scope } = scopedFilters(req.query);

    // 排序
    const allowedSortCols: Record<string, string> = {
      price: 'p.price', name: 'p.name', capacity: 'p.capacity_kwh',
      updated_at: 'p.updated_at', created_at: 'p.created_at',
      last_crawled_at: 'p.last_crawled_at', // S3：按最近爬取时间排序
    };
    const orderCol = allowedSortCols[sortBy] || 'p.updated_at';
    const orderDir = sortOrder === 'ASC' ? 'ASC' : 'DESC';

    // 总数（阶段6-T4：收口 ProductRepository.countByFilters）
    const countResult = { total: ProductRepository.countByFilters(whereSQL, params) };

    // 数据（阶段6-T4：收口 ProductRepository.listByFilters）
    const data = ProductRepository.listByFilters({ whereSQL, params, orderCol, orderDir, limit: pageSizeNum, offset });

    res.json({
      data: data.map(row => formatProductRow(row)),
      total: countResult.total,
      page: pageNum,
      pageSize: pageSizeNum,
      scope: scopeMeta(scope),
    });
  } catch (error: any) {
    if (isScopeNotFound(error)) return res.status(400).json({ error: error.message });
    res.status(500).json({ error: '获取产品数据失败', message: error.message });
  }
});

// 获取品牌列表
router.get('/brands', (_req: Request, res: Response) => {
  try {
    const brands = BrandRepository.list();
    res.json({ data: brands });
  } catch (error: any) {
    res.status(500).json({ error: '获取品牌列表失败', message: error.message });
  }
});

/**
 * 阶段C(#456)：筛选分面预显 —— 返回各维度在「其他已选筛选」下的命中数，供下拉避免盲筛。
 * 对每个维度 dim 调用 buildProductFilters(exclude=dim) 排除自身后再 GROUP BY，得到标准分面计数。
 * 维度固定为 brand/category/sub_category/type/region（均为单列、值与下拉 option 一致）。
 *
 * 阶段2(#461)：补齐 quality 维度。它是多值语义（quality_flags JSON + 列空形态叠加），
 * 无法 GROUP BY，改为对每个候选值套用 database/productQuality.ts 的同一份谓词做条件计数，
 * 保证「分面数 == 选中该值后的列表 total」。零命中项保留 count:0（明确告知"筛了也没有"，
 * 优于其他维度那样直接不出现——后者会让用户分不清是 0 还是未统计）。
 */
router.get('/facets', (req: Request, res: Response) => {
  try {
    const scope = resolveScope((req.query as Record<string, string>).p);
    const clause = brandScopeClause(scope);
    const dims = ['brand', 'category', 'sub_category', 'type', 'region'] as const;
    const data: Record<string, Array<{ value: string; count: number }>> = {};
    for (const dim of dims) {
      const { whereSQL, params } = buildProductFilters(req.query, dim);
      data[dim] = ProductRepository.facetCounts(dim, whereSQL + clause.sql, [...params, ...clause.params]);
    }
    // quality：排除自身筛选后，逐候选值条件计数（与列表筛选同源谓词）
    const { whereSQL: qWhere, params: qParams } = buildProductFilters(req.query, 'quality');
    data.quality = ProductRepository.qualityFacetCounts(
      qWhere + clause.sql,
      [...qParams, ...clause.params],
      QUALITY_FACET_VALUES.map(v => ({ value: v, ...qualityPredicate(v) })),
    );
    res.json({ data, scope: scopeMeta(scope) });
  } catch (error: any) {
    if (isScopeNotFound(error)) return res.status(400).json({ error: error.message });
    res.status(500).json({ error: '获取筛选分面失败', message: error.message });
  }
});

/**
 * 产品 CSV / JSON 导出（同筛选条件，不分页；UTF-8 BOM 便于 Excel 直开）。
 * 与 GET / 共用 buildProductFilters，保证「界面所见 = 导出所得」。
 * 子表（变体计数）以 LEFT JOIN 聚合；级联删除不影响此处只读。
 */
router.get('/export', (req: Request, res: Response) => {
  try {
    const { whereSQL, params } = scopedFilters(req.query);
    const format = String((req.query as Record<string, string>).format || 'csv').toLowerCase();

    // 阶段6-T4：收口 ProductRepository.exportRows（SQL 原样迁移，行为 verbatim）
    const rows = ProductRepository.exportRows(whereSQL, params);

    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');

    if (format === 'json') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="products_${stamp}.json"`);
      return res.send(JSON.stringify(rows, null, 2));
    }

    // CSV（UTF-8 BOM，Excel 中文不乱码）
    const header = [
      'ID', '品牌', '产品名称', '来源URL', '品类', '子品类(容量段)', '类型',
      '价格', '原价', '货币', '容量(kWh)', '功率(W)', '规格类型', '区域', '是否组合品',
      '最近爬取', '质量标记', '变体数', '创建时间', '更新时间',
    ];
    const esc = (v: any): string => {
      const s = v === null || v === undefined ? '' : String(v);
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [header.map(esc).join(',')];
    for (const r of rows) {
      lines.push([
        r.id, r.brand_name, r.name, r.url, r.category, r.sub_category, r.type,
        r.price, r.original_price, r.currency, r.capacity_kwh, r.power_watt, r.spec_type,
        r.region, r.is_bundle ? '是' : '否', r.last_crawled_at, r.quality_flags, r.variant_count,
        r.created_at, r.updated_at,
      ].map(esc).join(','));
    }
    const csv = '\uFEFF' + lines.join('\r\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="products_${stamp}.csv"`);
    res.send(csv);
  } catch (error: any) {
    if (isScopeNotFound(error)) return res.status(400).json({ error: error.message });
    res.status(500).json({ error: '导出产品失败', message: error.message });
  }
});

// 产品详情
router.get('/:id', (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json({ error: '无效的产品ID' });
    // 阶段6-T4：收口 ProductRepository.findById
    const row = ProductRepository.findById(id) as any;
    if (!row) return res.status(404).json({ error: '产品不存在' });
    // 阶段6-T4：收口 BrandRepository.getById
    const brand = BrandRepository.getById(row.brand_id as number) as any;
    // 变体（组合品各 SKU / 单品单变体）：逐条返回，含当前价（阶段6-T4：收口 ProductRepository.findVariantsByProductId）
    const variants = ProductRepository.findVariantsByProductId(id) as any[];
    res.json({
      ...formatProductRow(row),
      brand_name: brand?.name || '',
      variants: variants.map(v => ({
        id: v.id,
        sourceVariantId: v.source_variant_id || null,
        sourceProductId: v.source_product_id || null,
        title: v.title || '',
        sku: v.sku || null,
        price: v.price,
        compareAtPrice: v.compare_at_price,
        currency: v.currency,
        available: v.available === null ? null : !!v.available,
        option1: v.option1 || null,
        option2: v.option2 || null,
        option3: v.option3 || null,
        position: v.position,
      })),
    });
  } catch (error: any) {
    res.status(500).json({ error: '获取产品详情失败', message: error.message });
  }
});

// 产品溯源数据
router.get('/:id/source', (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json({ error: '无效的产品ID' });
    // 阶段6-T4：收口 ProductRepository.findSourceMetaById
    const row = ProductRepository.findSourceMetaById(id) as any;
    if (!row) return res.status(404).json({ error: '产品不存在' });
    if (!row.source_data_path) {
      return res.status(404).json({ error: '暂无原始爬取数据', message: '该产品缺少 source_data_path' });
    }
    if (!fs.existsSync(row.source_data_path)) {
      return res.status(404).json({ error: '原始数据文件不存在', message: row.source_data_path });
    }
    const raw = fs.readFileSync(row.source_data_path, 'utf-8');
    res.json({
      productId: id,
      name: row.name,
      url: row.url,
      sourceDataPath: row.source_data_path,
      rawData: safeParseJSON(raw, null),
    });
  } catch (error: any) {
    res.status(500).json({ error: '获取溯源数据失败', message: error.message });
  }
});

/**
 * 价格历史时间序列（供前端价格趋势图消费）。
 * 返回按 crawled_at 升序排列的全部记录：price / currency / source_url / crawled_at。
 */
router.get('/:id/price-history', (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json({ error: '无效的产品ID' });
    // 阶段6-T4：收口 ProductRepository.findById（存在性校验）
    const row = ProductRepository.findById(id);
    if (!row) return res.status(404).json({ error: '产品不存在' });
    // 阶段6-T4：收口 PriceHistoryRepository.findByProduct
    const history = PriceHistoryRepository.findByProduct(id) as any[];
    res.json({
      productId: id,
      count: history.length,
      history: history.map((h) => ({
        id: h.id,
        price: h.price,
        currency: h.currency,
        sourceUrl: h.source_url,
        crawledAt: h.crawled_at,
      })),
    });
  } catch (error: any) {
    res.status(500).json({ error: '获取价格历史失败', message: error.message });
  }
});

// 变体价格历史（逐 SKU 趋势，组合品各变体独立追踪）
router.get('/:id/variants/:vid/price-history', (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    const vid = parseInt(req.params.vid, 10);
    if (isNaN(id) || isNaN(vid)) return res.status(400).json({ error: '无效的产品/变体 ID' });
    // 阶段4（T2）遗留的 GET 路由裸读：归属校验收口 VariantRepository.findOwnership
    const vrow = VariantRepository.findOwnership(vid);
    if (!vrow || vrow.product_id !== id) return res.status(404).json({ error: '变体不存在或不属于该产品' });
    // 阶段6-T4：收口 VariantRepository.findVariantPriceHistory
    const history = VariantRepository.findVariantPriceHistory(vid) as any[];
    res.json({
      productId: id,
      variantId: vid,
      count: history.length,
      history: history.map((h) => ({
        id: h.id,
        price: h.price,
        compareAtPrice: h.compare_at_price,
        currency: h.currency,
        available: h.available === null ? null : !!h.available,
        sourceUrl: h.source_url,
        crawledAt: h.crawled_at,
      })),
    });
  } catch (error: any) {
    res.status(500).json({ error: '获取变体价格历史失败', message: error.message });
  }
});

/**
 * P1-1（R-总-7）：手动创建变体（运营补录自主权）。
 * 必填 title；price 可选（非负校验），缺失则留 NULL；创建时一并写入一条初始 variant_price_history，
 * 保证前端价史视图非空。整段包事务（变体 + 初始价史原子）。
 */
router.post('/:id/variants', (req: Request, res: Response) => {
  try {
    const productId = parseInt(req.params.id, 10);
    if (isNaN(productId)) return res.status(400).json({ error: '无效的产品ID' });
    const product = ProductRepository.findById(productId);
    if (!product) return res.status(404).json({ error: '产品不存在' });

    const { title, sku, price, compare_at_price, currency, available, option1, option2, option3, position } = req.body || {};
    if (title === undefined || String(title).trim() === '') return res.status(400).json({ error: '变体 title 不能为空' });
    const priceNum = price === undefined ? null : Number(price);
    if (priceNum !== null && (!Number.isFinite(priceNum) || priceNum < 0)) {
      return res.status(400).json({ error: 'price 必须为非负数字' });
    }

    // 阶段4（T2/P-MOD-2）：SQL 收口 VariantRepository（校验留路由，数据访问进仓库）
    const vid = VariantRepository.createManual(
      productId, (product as any).source_product_id ?? null, product.url ?? null,
      {
        title: String(title).trim(), sku, price: priceNum, compare_at_price,
        currency, available, option1, option2, option3, position,
      },
    );
    res.status(201).json({ success: true, variant: VariantRepository.findManualById(vid) });
  } catch (error: any) {
    res.status(500).json({ error: '创建变体失败', message: error.message });
  }
});

// P1-1：编辑变体（白名单 title/price/compare_at_price/currency/available/option1-3）
router.put('/:id/variants/:vid', (req: Request, res: Response) => {
  try {
    const productId = parseInt(req.params.id, 10);
    const vid = parseInt(req.params.vid, 10);
    if (isNaN(productId) || isNaN(vid)) return res.status(400).json({ error: '无效的产品/变体 ID' });
    // 阶段4（T2/P-MOD-2）：SQL 收口 VariantRepository（白名单校验留路由，patch 应用进仓库）
    const vrow = VariantRepository.findOwnership(vid);
    if (!vrow || vrow.product_id !== productId) return res.status(404).json({ error: '变体不存在或不属于该产品' });

    const { title, price, compare_at_price, currency, available, option1, option2, option3 } = req.body || {};
    const patch: Record<string, any> = {};

    if (title !== undefined) { if (String(title).trim() === '') return res.status(400).json({ error: 'title 不能为空' }); patch.title = String(title).trim(); }
    if (price !== undefined) { const n = Number(price); if (!Number.isFinite(n) || n < 0) return res.status(400).json({ error: 'price 必须为非负数字' }); patch.price = price === null ? null : n; }
    if (compare_at_price !== undefined) patch.compare_at_price = compare_at_price ?? null;
    if (currency !== undefined) patch.currency = currency || 'USD';
    if (available !== undefined) patch.available = available ?? null;
    if (option1 !== undefined) patch.option1 = option1 ?? null;
    if (option2 !== undefined) patch.option2 = option2 ?? null;
    if (option3 !== undefined) patch.option3 = option3 ?? null;

    if (Object.keys(patch).length === 0) return res.status(400).json({ error: '无可更新字段' });
    VariantRepository.updateManualFields(vid, patch);
    res.json({ success: true, variant: VariantRepository.findManualById(vid) });
  } catch (error: any) {
    res.status(500).json({ error: '更新变体失败', message: error.message });
  }
});

// P1-1：删除变体（先清 variant_price_history 关联，再删变体，事务原子）
router.delete('/:id/variants/:vid', (req: Request, res: Response) => {
  try {
    const productId = parseInt(req.params.id, 10);
    const vid = parseInt(req.params.vid, 10);
    if (isNaN(productId) || isNaN(vid)) return res.status(400).json({ error: '无效的产品/变体 ID' });
    // 阶段4（T2/P-MOD-2）：SQL 收口 VariantRepository（历史清理+删除事务在仓库内原子）
    const vrow = VariantRepository.findOwnership(vid);
    if (!vrow || vrow.product_id !== productId) return res.status(404).json({ error: '变体不存在或不属于该产品' });

    const changes = VariantRepository.deleteManual(vid);
    res.json({ data: { id: vid, deleted: changes > 0 } });
  } catch (error: any) {
    res.status(500).json({ error: '删除变体失败', message: error.message });
  }
});

// S3：产品来源复核——轻量探测来源 URL 当前是否仍可达
//
// §31 增强：
//   1) 先发 HEAD（轻量，不下载 body），5 秒超时
//   2) HEAD 被禁时降级 GET（同样 5 秒）
//   3) 明确区分「源站明确拒绝」vs「网络不可达/超时」vs「DNS 失败」
//   4) 返回 note 字段包含可操作建议（而非裸 HTTP 0）
router.get('/:id/verify', async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json({ error: '无效的产品ID' });
    // 阶段6-T4：收口 ProductRepository.findById（含 name/url）
    const row = ProductRepository.findById(id) as any;
    if (!row) return res.status(404).json({ error: '产品不存在' });
    if (!row.url) {
      return res.json({ productId: id, url: null, alive: false, status: 0, checkedAt: new Date().toISOString(), note: '无来源网址，无法复核' });
    }

    const TIMEOUT_MS = 5000; // 5 秒超时（原 8s 偏长）
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

    // 分类错误信息，给用户可操作提示
    const classifyError = (e: any): string => {
      if (e?.name === 'AbortError') return `连接超时(${TIMEOUT_MS / 1000}s)，目标站响应过慢或当前环境无外网访问`;
      const msg = String(e?.message || e || '').toLowerCase();
      if (msg.includes('enotfound') || msg.includes('dns') || msg.includes('getaddrinfo')) {
        return 'DNS 解析失败（域名不存在或 DNS 不可用）';
      }
      if (msg.includes('econnrefused') || msg.includes('connect')) {
        return '连接被拒绝（目标服务器关闭或防火墙拦截）';
      }
      if (msg.includes('reset') || msg.includes('socket hang up')) {
        return '连接被重置（可能被 WAF/防火墙拦截爬虫请求）';
      }
      return `网络异常: ${e?.message || '未知错误'}`;
    };

    let status = 0;
    let note = '';
    let alive = false;

    try {
      // 先尝试 HEAD（轻量探测，大部分 CDN/Shopify 站支持）
      const headResp = await fetch(row.url, {
        method: 'HEAD',
        redirect: 'follow',
        signal: controller.signal,
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CI-Verify/1.0)' },
      });
      clearTimeout(timer);
      status = headResp.status;
      alive = status >= 200 && status < 400;
      note = alive ? '来源可达' : `HTTP ${status}`;
    } catch (headErr: any) {
      // HEAD 不支持（部分站返回 405），降级 GET
      clearTimeout(timer);
      if (typeof headErr?.message === 'string' && headErr.message.includes('405')) {
        const ctrl2 = new AbortController();
        const t2 = setTimeout(() => ctrl2.abort(), TIMEOUT_MS);
        try {
          const getResp = await fetch(row.url, {
            method: 'GET',
            redirect: 'follow',
            signal: ctrl2.signal,
            headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CI-Verify/1.0)' },
          });
          clearTimeout(t2);
          status = getResp.status;
          alive = status >= 200 && status < 400;
          note = alive ? '来源可达' : `HTTP ${status}`;
        } catch (getErr: any) {
          clearTimeout(t2);
          note = classifyError(getErr);
        }
      } else {
        note = classifyError(headErr);
      }
    }

    res.json({
      productId: id,
      url: row.url,
      alive,
      status,
      checkedAt: new Date().toISOString(),
      note,
    });
  } catch (error: any) {
    res.status(500).json({ error: '复核失败', message: error.message });
  }
});

// M2-A：产品字段编辑（内联纠错）
router.put('/:id', (req: Request, res: Response) => {
  try {
    // C3：删除冗余 require —— ProductRepository 已在文件顶部静态导入
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json({ error: '无效的产品ID' });

    const body = req.body || {};
    const fieldErrors = validateProductPatch(body);
    if (Object.keys(fieldErrors).length > 0) {
      return res.status(400).json({ error: '参数校验失败', fields: fieldErrors });
    }
    const updated = ProductRepository.update(id, {
      name: body.name,
      category: body.category,
      sub_category: body.sub_category,
      capacity_kwh: body.capacity_kwh !== undefined ? body.capacity_kwh : undefined,
      type: body.type,
      price: body.price !== undefined ? body.price : undefined,
      original_price: body.original_price !== undefined ? body.original_price : undefined,
      power_watt: body.power_watt !== undefined ? body.power_watt : undefined,
      spec_type: body.spec_type,
      specs: body.specs,
    });
    if (!updated) return res.status(404).json({ error: '产品不存在' });
    res.json({ success: true, product: formatProductRow(updated as any) });
  } catch (error: any) {
    res.status(500).json({ error: '更新产品失败', message: error.message });
  }
});

/**
 * 删除单条产品（级联）。
 * 子表依赖 products(id) 的 FK ON DELETE CASCADE，自动级联清除：
 *   price_history / product_variants / variant_price_history（经 variant）/ product_blogs。
 * 共享的 blogs 文章本身保留（仅清本产品的关联行）。
 * 包在事务内，保证「产品 + 子表」原子删除。
 */
router.delete('/:id', (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json({ error: '无效的产品ID' });
    const exist = ProductRepository.findById(id);
    if (!exist) return res.status(404).json({ error: '产品不存在' });
    const deleted = ProductRepository.hardDelete(id); // FK cascade 清子表
    res.json({ data: { id, deleted } });
  } catch (error: any) {
    res.status(500).json({ error: '删除产品失败', message: error.message });
  }
});

/**
 * 批量删除产品（事务内逐条，返回成功/失败明细）。
 * 逐条校验存在性；不存在的记为失败原因，不中断其余。
 */
router.post('/batch-delete', (req: Request, res: Response) => {
  try {
    const ids: number[] = Array.isArray(req.body?.ids)
      ? (req.body.ids as any[]).map((v: any) => parseInt(v, 10)).filter((v: number) => !isNaN(v))
      : [];
    if (ids.length === 0) return res.status(400).json({ error: '请提供要删除的 ID 列表' });

    const results = ProductRepository.hardDeleteBatch(ids); // 事务内逐条，FK cascade 清子表
    const deleted = results.filter(r => r.ok).length;
    res.json({ data: { deleted, total: ids.length, details: results } });
  } catch (error: any) {
    res.status(500).json({ error: '批量删除失败', message: error.message });
  }
});

/**
 * P1-1（R-总-7）：手动创建产品（运营补录自主权）。
 * brandId 必填且须存在；name/category/sub_category/type 必填（复用 validateProductPatch 校验）；
 * spec_type 缺省按 '未识别'。其余字段可选，缺省走 DB 默认值。
 */
router.post('/', (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const brandId = parseInt(body.brandId ?? body.brand_id, 10);
    if (isNaN(brandId)) return res.status(400).json({ error: 'brandId 无效' });
    // 阶段6-T4：收口 BrandRepository.getById
    const brand = BrandRepository.getById(brandId);
    if (!brand) return res.status(404).json({ error: '品牌不存在' });

    if (!body.spec_type) body.spec_type = '未识别'; // 缺省兜底，避免校验失败
    const fieldErrors = validateProductPatch(body);
    if (Object.keys(fieldErrors).length > 0) {
      return res.status(400).json({ error: '参数校验失败', fields: fieldErrors });
    }

    const id = ProductRepository.create({
      brandId,
      name: body.name, category: body.category, sub_category: body.sub_category, type: body.type,
      url: body.url, capacity_kwh: body.capacity_kwh, price: body.price, original_price: body.original_price,
      currency: body.currency, specs: body.specs, description: body.description, image_urls: body.image_urls,
      seo_keywords: body.seo_keywords, is_bundle: body.is_bundle, region: body.region, power_watt: body.power_watt,
      spec_type: body.spec_type, source_handle: body.source_handle, source_sku: body.source_sku,
      source_product_id: body.source_product_id, source_variant_id: body.source_variant_id,
    });
    const created = ProductRepository.findById(id);
    res.status(201).json({ success: true, product: formatProductRow(created as any) });
  } catch (error: any) {
    res.status(500).json({ error: '创建产品失败', message: error.message });
  }
});

export default router;
