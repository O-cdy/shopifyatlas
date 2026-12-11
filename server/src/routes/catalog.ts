/**
 * 品牌 / 站点 / 发现 / 区域 路由：挂载于 /api
 *   /api/brands, /api/brands/:id/sites, /api/sites, /api/site-alerts
 *   /api/brands/:id/discover, /api/discover/all, /api/site-alerts/:id/ack, /api/regions
 */
import express, { Request, Response } from 'express';
import { ALLOWED_REGIONS, REGION_LABELS } from './_shared.js';
import { SiteDiscoverer } from '../crawler/SiteDiscoverer.js';
import { BrandRepository } from '../database/repositories/BrandRepository.js';
import { BrandSiteRepository } from '../database/repositories/BrandSiteRepository.js';
import { SiteAlertRepository } from '../database/repositories/SiteAlertRepository.js';
import { ProductRepository } from '../database/repositories/ProductRepository.js';

const router = express.Router();

// 品牌列表
router.get('/brands', (_req: Request, res: Response) => {
  try {
    res.json({ data: BrandRepository.list() });
  } catch (error: any) {
    res.status(500).json({ error: '获取品牌列表失败', message: error.message });
  }
});

// 阶段5 #439：手动登记品牌（填补"只能经 discover 隐式建"的自主权缺口）。
//   必填 name；其余字段可选。重名（大小写不敏感）返回现有品牌（created:false），不重复插入。
router.post('/brands', (req: Request, res: Response) => {
  try {
    const { name, website, logo_url, is_competitor, sort_order, default_region } = req.body || {};
    if (typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: '品牌名称必填' });
    }
    const { brand, created } = BrandRepository.create({
      name: name.trim(),
      website,
      logo_url,
      is_competitor: typeof is_competitor === 'boolean' ? (is_competitor ? 1 : 0) : undefined,
      sort_order: typeof sort_order === 'number' ? sort_order : undefined,
      default_region,
    });
    res.status(created ? 201 : 200).json({ ok: true, created, brand });
  } catch (error: any) {
    res.status(500).json({ error: '创建品牌失败', message: error.message });
  }
});

// 单个品牌的区域站点清单
router.get('/brands/:id/sites', (req: Request, res: Response) => {
  try {
    const brandId = parseInt(req.params.id, 10);
    res.json({ data: BrandSiteRepository.listByBrand(brandId) });
  } catch (error: any) {
    res.status(500).json({ error: '获取品牌站点失败', message: error.message });
  }
});

// C4：品牌重命名 / 元数据更新（用户自治 CRUD）
//   允许字段：name / website / logo_url / is_competitor / sort_order / default_region
router.put('/brands/:id', (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    const brand = BrandRepository.getById(id);
    if (!brand) return res.status(404).json({ error: '品牌不存在' });
    const { name, website, logo_url, is_competitor, sort_order, default_region } = req.body || {};
    const next = {
      name: typeof name === 'string' && name.trim() ? name.trim() : brand.name,
      website: typeof website === 'string' ? website.trim() : brand.website,
      logo_url: typeof logo_url === 'string' ? logo_url : brand.logo_url,
      is_competitor: typeof is_competitor === 'boolean' ? (is_competitor ? 1 : 0) : brand.is_competitor,
      sort_order: typeof sort_order === 'number' ? sort_order : brand.sort_order,
      default_region: typeof default_region === 'string' && default_region ? default_region : brand.default_region,
    };
    const updated = BrandRepository.update(id, next);
    res.json({ ok: true, brand: updated });
  } catch (error: any) {
    res.status(500).json({ error: '更新品牌失败', message: error.message });
  }
});

// C4：删除品牌（级联守卫：含已接入站点则拒绝，须先删站点）
router.delete('/brands/:id', (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    const brand = BrandRepository.getById(id);
    if (!brand) return res.status(404).json({ error: '品牌不存在' });
    const siteCount = BrandRepository.siteCount(id);
    if (siteCount > 0) {
      return res.status(409).json({
        error: '该品牌含已接入站点',
        message: `请先删除其 ${siteCount} 个站点后再删除品牌。`,
        siteCount,
      });
    }
    // P0-1（R-总-1）+ D-1：blogs.brand_id 与 site_discovery_alerts.brand_id 均为 NO ACTION 外键，
    // 直删品牌会被 FK 阻断（站点删除只级联清了 site_id 非空的博客，site_id=NULL 的博客仍持 brand_id）。
    // 语义取 CASCADE：博客/发现预警是品牌所有物，随品牌删除（product_blogs 由 blogs 级联清理）。
    // 级联删除收口到 BrandRepository.deleteCascade（事务内统一清理）。
    BrandRepository.deleteCascade(id);
    res.json({ ok: true });
  } catch (error: any) {
    res.status(500).json({ error: '删除品牌失败', message: error.message });
  }
});

// 全部已发现站点（跨品牌）
router.get('/sites', (_req: Request, res: Response) => {
  try {
    res.json({ data: BrandSiteRepository.listAll() });
  } catch (error: any) {
    res.status(500).json({ error: '获取站点列表失败', message: error.message });
  }
});

// P3-A2：编辑站点（region / locale / is_active 等）
router.put('/sites/:id', (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    const site = BrandSiteRepository.getById(id);
    if (!site) return res.status(404).json({ error: '站点不存在' });
    const { region, locale, is_active } = req.body || {};
    const nextRegion = typeof region === 'string' && region ? region : site.region;
    const nextLocale = typeof locale === 'string' ? locale : site.locale;
    const nextActive = typeof is_active === 'boolean' ? (is_active ? 1 : 0) : site.is_active;
    BrandSiteRepository.update(id, { region: nextRegion, locale: nextLocale, is_active: nextActive });
    // region 变化时重算该品牌站点树（market_group + 父子关系）
    if (nextRegion !== site.region) {
      const disc = new SiteDiscoverer();
      disc.rebuildSiteTree(site.brand_id);
    }
    const updated = BrandSiteRepository.getById(id);
    const brandName = BrandRepository.getById(updated.brand_id)?.name;
    res.json({ ok: true, site: { ...updated, brand_name: brandName } });
  } catch (error: any) {
    res.status(500).json({ error: '更新站点失败', message: error.message });
  }
});

// P3-A2：删除站点（不可删含子站点的规范主站，须先删子站点）
router.delete('/sites/:id', (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    const site = BrandSiteRepository.getById(id);
    if (!site) return res.status(404).json({ error: '站点不存在' });
    const children = BrandSiteRepository.childrenCount(id);
    if (children > 0) {
      return res.status(409).json({
        error: '该站点是规范主站，含子站点',
        message: `请先删除其 ${children} 个子站点后再删除本站点。`,
        childrenCount: children,
      });
    }
    BrandSiteRepository.delete(id);
    res.json({ ok: true });
  } catch (error: any) {
    res.status(500).json({ error: '删除站点失败', message: error.message });
  }
});

// P1（ShopifyAtlas）：任意 Shopify URL 驱动的站点接入
//   body: { urls: string[] }（每项一个站点 URL；非 Shopify 站点 fail-fast 拒绝，不落库）
router.post('/sites/discover', async (req: Request, res: Response) => {
  try {
    const raw = Array.isArray(req.body?.urls) ? req.body.urls : [];
    const urls = raw.filter((u: unknown): u is string => typeof u === 'string' && !!u.trim());
    if (!urls.length) return res.status(400).json({ error: '请提供至少一个站点 URL（urls: string[]）' });
    if (urls.length > 10) return res.status(400).json({ error: '单次最多提交 10 个 URL' });
    const disc = new SiteDiscoverer();
    const results = [];
    for (const u of urls) results.push(await disc.discoverForUrl(u));
    res.json({ ok: true, results });
  } catch (error: any) {
    res.status(500).json({ error: 'URL 站点接入失败', message: error.message });
  }
});

// 站点发现告警（支持 ?status=pending 过滤）
router.get('/site-alerts', (req: Request, res: Response) => {
  try {
    const status = req.query.status as string | undefined;
    res.json({ data: SiteAlertRepository.list(status) });
  } catch (error: any) {
    res.status(500).json({ error: '获取告警失败', message: error.message });
  }
});

// 触发单品牌站点扫描发现
router.post('/brands/:id/discover', async (req: Request, res: Response) => {
  try {
    const brandId = parseInt(req.params.id, 10);
    const brand = BrandRepository.getBasic(brandId);
    if (!brand) return res.status(404).json({ error: '品牌不存在' });
    const disc = new SiteDiscoverer();
    const alerts = await disc.discoverForBrand(brand.id, brand.website);
    res.json({ ok: true, brandId: brand.id, brandName: brand.name, newAlerts: alerts });
  } catch (error: any) {
    res.status(500).json({ error: '站点发现失败', message: error.message });
  }
});

// 触发全品牌站点扫描发现
router.post('/discover/all', async (_req: Request, res: Response) => {
  try {
    const disc = new SiteDiscoverer();
    const results = await disc.discoverAll();
    res.json({ ok: true, results });
  } catch (error: any) {
    res.status(500).json({ error: '全量站点发现失败', message: error.message });
  }
});

// 确认 / 驳回站点发现告警
router.post('/site-alerts/:id/ack', (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    const status = (req.body?.status as string) || 'confirmed';
    SiteAlertRepository.ack(id, status, req.body?.notes || '');
    res.json({ ok: true });
  } catch (error: any) {
    res.status(500).json({ error: '确认告警失败', message: error.message });
  }
});

// 区域清单：已采集区域 = 可选；候选但未采集 = 灰显（available=false）
router.get('/regions', (_req: Request, res: Response) => {
  try {
    const have = ProductRepository.regionCounts();
    const data = ALLOWED_REGIONS.map((code) => {
      const count = have[code] || 0;
      // F3: 仅"已有产品"的区域可选；仅有站点未爬取的区域灰显，避免点击后空结果
      const available = count > 0;
      return { code, label: REGION_LABELS[code] || code, available, productCount: count };
    });
    res.json({ data });
  } catch (error: any) {
    res.status(500).json({ error: '获取区域失败', message: error.message });
  }
});

export default router;
