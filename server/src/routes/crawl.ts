/**
 * 爬取路由：/api/crawl/*
 */
import express, { Request, Response } from 'express';
import { CrawlTaskRepository } from '../database/repositories/CrawlTaskRepository.js';
import { BrandSiteRepository } from '../database/repositories/BrandSiteRepository.js';
import { ALLOWED_REGIONS, safeParseJSON } from './_shared.js';
import { SiteDiscoverer } from '../crawler/SiteDiscoverer.js';
import { unregisterCrawl, getActiveCrawl } from '../crawler/crawlRegistry.js';
import { launchCrawl, deriveScope, toExecBrandKey, dispName } from '../crawler/crawlService.js';
import { getRuntimeBrandKeys } from '../services/brandKeys.js';
import { resolveScope, projectScopeClause, isScopeNotFound } from '../scope/queryScope.js';

// C3 兼容 re-export：历史调用方（如 WS 层）曾经 import('./routes/crawl.js') 取 launchCrawl；
// 现权威定义在 crawler/crawlService.ts，此处仅转发，勿在本文件再写启动逻辑。
export { launchCrawl } from '../crawler/crawlService.js';

const router = express.Router();

// 爬取任务列表
router.get('/tasks', (req: Request, res: Response) => {
  try {
    const { page = '1', pageSize = '20' } = req.query as Record<string, string>;
    const pageNum = Math.max(1, parseInt(page) || 1);
    const pageSizeNum = Math.min(100, Math.max(1, parseInt(pageSize) || 20));
    const offset = (pageNum - 1) * pageSizeNum;

    // S1 作用域：任务表按 project_id 收窄（无 p 保持 legacy 全库）
    const scope = resolveScope((req.query as Record<string, string>).p);
    const clause = projectScopeClause(scope);

    // 阶段6-T4：收口 CrawlTaskRepository（count/list）
    const countResult = { total: CrawlTaskRepository.countAll(clause.sql, clause.params) };
    const tasks = CrawlTaskRepository.list(pageSizeNum, offset, clause.sql, clause.params);

    res.json({
      data: tasks.map((t: any) => ({
        ...t,
        brands: safeParseJSON(t.brands, []),
        config: safeParseJSON(t.config, {}),
      })),
      total: countResult.total,
      page: pageNum,
      pageSize: pageSizeNum,
      scope: { scoped: scope.scoped, projectId: scope.projectId, slug: scope.slug },
    });
  } catch (error: any) {
    if (isScopeNotFound(error)) return res.status(400).json({ error: error.message });
    res.status(500).json({ error: '获取爬取任务失败', message: error.message });
  }
});

// P3-A3：爬取任务详情（含各品牌产品计数，供透明展示）
router.get('/tasks/:id', (req: Request, res: Response) => {
  try {
    const id = req.params.id;
    // 阶段6-T4：收口 CrawlTaskRepository.findByRef
    const task = CrawlTaskRepository.findByRef(id);
    if (!task) return res.status(404).json({ error: '任务不存在' });
    // 各品牌产品计数（最近一次该任务覆盖的品牌）
    const rawBrands = safeParseJSON(task.brands, []);
    const brands: string[] = Array.isArray(rawBrands) ? rawBrands : [];
    const cfg = safeParseJSON(task.config, {}) as any;
    // P3（#633）：诚实计数口径 —— 拆分「本次入库」与「品牌在库累计」，杜绝 2297/500 歧义。
    //   perBrandProducts   = 本次入库（来自任务 config.perBrand，真实历史事实，不随后续重爬变动）
    //   perBrandCumulative = 品牌在库累计（跨全部站点，含历史；来自 products 表实时计数）
    const perBrandProducts: Record<string, number> = {};
    const perBrandCumulative: Record<string, number> = {};
    for (const b of brands) {
      if (typeof b !== 'string' || !b) continue;
      perBrandProducts[b] = (cfg.perBrand && typeof cfg.perBrand[b] === 'number') ? cfg.perBrand[b] : 0;
      perBrandCumulative[b] = CrawlTaskRepository.countProductsByBrandName(b);
    }
    res.json({
      ...task,
      brands,
      config: cfg,
      perBrandProducts,
      perBrandCumulative,
    });
  } catch (error: any) {
    console.error('[crawl] GET /tasks/:id 详情失败(id=', req.params.id, '):', error);
    res.status(500).json({ error: '获取任务详情失败', message: error.message });
  }
});

// P3-A3：删除爬取任务记录（级联清理所有 FK 引用）
// FK 链：products.crawl_result_id + reports.task_id + analysis_results.crawl_task_id → crawl_tasks(id)
// 策略：产品/报告/分析结果均 SET NULL 解关联（保留数据，仅断开与任务的链接），再删任务本身。
router.delete('/tasks/:id', (req: Request, res: Response) => {
  try {
    const id = req.params.id;
    if (!CrawlTaskRepository.findByRef(id)) return res.status(404).json({ error: '任务不存在' });
    // D-2：级联清理（产品断链 + 报告/分析删除）收口到 CrawlTaskRepository.deleteCascade，
    // 不再在 router 内直写 db.prepare 事务。
    const changes = CrawlTaskRepository.deleteCascade(id);
    res.json({ ok: true, deleted: changes });
  } catch (error: any) {
    res.status(500).json({ error: '删除任务失败', message: error.message });
  }
});

// 批量删除爬取任务（逐条级联清理，产品解关联、报告/分析删除）
router.post('/tasks/batch-delete', (req: Request, res: Response) => {
  try {
    const { ids } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) return res.status(400).json({ error: 'ids 必须为非空数组' });
    // D-2：级联清理收口到 CrawlTaskRepository.deleteBatchCascade（事务内逐条，跳过不存在任务）。
    const deleted = CrawlTaskRepository.deleteBatchCascade(ids);
    res.json({ ok: true, deleted, requested: ids.length });
  } catch (error: any) {
    res.status(500).json({ error: '批量删除失败', message: error.message });
  }
});

// A1：编辑任务范围（regions/types/siteIds/brands）——仅限非运行中任务；
// 编辑的是「下次重跑的范围」，不回改已完成爬取的历史事实（perBrand 等结果字段保留）。
router.put('/tasks/:id', (req: Request, res: Response) => {
  try {
    const id = req.params.id;
    // 阶段6-T4：收口 CrawlTaskRepository.findByRef
    const task = CrawlTaskRepository.findByRef(id);
    if (!task) return res.status(404).json({ error: '任务不存在' });
    if (task.status === 'running') {
      return res.status(400).json({ error: '运行中的任务不可编辑', message: '请先取消爬取或等待完成后再编辑。' });
    }

    const { regions: reqRegions, types: reqTypes, siteIds: reqSiteIds, brands: reqBrands } = req.body || {};
    const cfg = safeParseJSON(task.config, {}) as Record<string, any>;

    if (Array.isArray(reqRegions)) {
      const regions = reqRegions.filter((r: any) => typeof r === 'string' && ALLOWED_REGIONS.includes(r));
      if (!regions.length) return res.status(400).json({ error: '区域不合法', message: `可选区域：${ALLOWED_REGIONS.join(', ')}` });
      cfg.regions = regions;
      cfg.execRegions = regions; // 显式编辑区域 = 执行区域同步更新
    }
    if (Array.isArray(reqTypes)) {
      const types = reqTypes.filter((t: any) => ['product', 'blog'].includes(t));
      if (!types.length) return res.status(400).json({ error: '数据类型不合法', message: '可选类型：product / blog' });
      cfg.types = types;
    }
    if (Array.isArray(reqSiteIds)) {
      // 允许清空（转为品牌模式）；非空时校验站点存在
      const siteIds = reqSiteIds.map((x: any) => Number(x)).filter((n: number) => Number.isInteger(n) && n > 0);
      if (siteIds.length) {
        // 阶段6-T4：收口 CrawlTaskRepository.findSiteIds
        const found = CrawlTaskRepository.findSiteIds(siteIds);
        const missing = siteIds.filter(s => !found.includes(s));
        if (missing.length) return res.status(400).json({ error: '站点不存在', message: `无效站点 id：${missing.join(', ')}` });
      }
      cfg.siteIds = siteIds.length ? siteIds : undefined;
    }
    let brandsCol = task.brands;
    if (Array.isArray(reqBrands)) {
      const brands = reqBrands.filter((b: any) => typeof b === 'string' && b.trim()).map((b: string) => dispName(b.trim()));
      if (!brands.length) return res.status(400).json({ error: '品牌不能为空' });
      cfg.brands = brands;
      cfg.execBrands = brands.map(toExecBrandKey);
      brandsCol = JSON.stringify(brands);
    }

    CrawlTaskRepository.updateByRef(id, brandsCol, JSON.stringify(cfg));

    // 阶段6-T4：收口 CrawlTaskRepository.findByRef
    const updated = CrawlTaskRepository.findByRef(id);
    res.json({
      ok: true,
      task: { ...updated, brands: safeParseJSON(updated.brands, []), config: safeParseJSON(updated.config, {}) },
    });
  } catch (error: any) {
    res.status(500).json({ error: '编辑任务失败', message: error.message });
  }
});

// A1：按历史任务配置重跑（创建新任务保留历史，config 记 rerunOf 溯源）
router.post('/tasks/:id/rerun', (req: Request, res: Response) => {
  try {
    if (getActiveCrawl()) {
      return res.status(409).json({ error: '已有爬取进行中', message: '请等待当前爬取完成或取消后再重跑。' });
    }
    const id = req.params.id;
    // 阶段6-T4：收口 CrawlTaskRepository.findByRef
    const task = CrawlTaskRepository.findByRef(id);
    if (!task) return res.status(404).json({ error: '任务不存在' });
    if (task.status === 'running') {
      return res.status(400).json({ error: '任务仍在运行', message: '运行中的任务无需重跑。' });
    }

    const cfg = safeParseJSON(task.config, {}) as Record<string, any>;
    const siteIds: number[] = Array.isArray(cfg.siteIds)
      ? cfg.siteIds.map((x: any) => Number(x)).filter((n: number) => Number.isInteger(n) && n > 0)
      : [];
    // 执行区域优先 execRegions（忠实重放）；老任务无此字段回退展示 regions
    const rawRegions: string[] = Array.isArray(cfg.execRegions) && cfg.execRegions.length
      ? cfg.execRegions
      : (Array.isArray(cfg.regions) ? cfg.regions : []);
    const regions = rawRegions.filter((r: string) => ALLOWED_REGIONS.includes(r));
    const finalRegions = regions.length ? regions : ['US'];
    const types: string[] = (Array.isArray(cfg.types) ? cfg.types : []).filter((t: string) => ['product', 'blog'].includes(t));
    const finalTypes = types.length ? types : ['product'];

    // 展示品牌：config.brands（规范名）→ 回退 brands 列
    const rawDisplay: string[] = Array.isArray(cfg.brands) && cfg.brands.length
      ? cfg.brands
      : (safeParseJSON(task.brands, []) as string[]);
    const displayBrands = rawDisplay.filter((b: any) => typeof b === 'string' && b);
    // 执行品牌：优先 execBrands 快照（新任务）；老任务回退展示名反映射
    const brandsList: string[] = Array.isArray(cfg.execBrands) && cfg.execBrands.length
      ? cfg.execBrands
      : displayBrands.map(toExecBrandKey);
    if (!brandsList.length && !siteIds.length) {
      return res.status(400).json({ error: '任务配置缺失', message: '该任务既无品牌也无站点信息，无法重跑。' });
    }

    // 站点存在性校验（站点可能已被删除）：过滤失效站点；全部失效则回退品牌模式
    let finalSiteIds = siteIds;
    if (siteIds.length) {
      // 阶段6-T4：收口 CrawlTaskRepository.findActiveSiteIds
      const found = CrawlTaskRepository.findActiveSiteIds(siteIds);
      finalSiteIds = siteIds.filter(s => found.includes(s));
      if (!finalSiteIds.length && !brandsList.length) {
        return res.status(400).json({ error: '站点已失效', message: '原任务的站点均已删除/停用，且无品牌信息可回退，无法重跑。' });
      }
    }

    // ⚠️ 保真度：siteIds 模式下若无品牌快照，绝不回填默认四品牌 ——
    // v5 合并模式会为 brands 中无显式 job 的品牌补主站，导致重跑范围大于原任务。
    const fallbackBrands = finalSiteIds.length ? [] : getRuntimeBrandKeys(); // 阶段3：brands 表单源
    const taskId = launchCrawl({
      displayBrands: displayBrands.length ? displayBrands : brandsList.map(dispName),
      brandsList: brandsList.length ? brandsList : fallbackBrands,
      regions: finalRegions,
      configRegions: Array.isArray(cfg.regions) && cfg.regions.length ? cfg.regions : finalRegions,
      types: finalTypes,
      siteIds: finalSiteIds,
      extraConfig: { rerunOf: String(task.task_id || task.id) },
    });

    res.json({
      taskId,
      status: 'running',
      rerunOf: String(task.task_id || task.id),
      skippedSiteIds: siteIds.filter(s => !finalSiteIds.includes(s)),
      message: '重跑任务已创建并开始执行',
    });
  } catch (error: any) {
    res.status(500).json({ error: '重跑任务失败', message: error.message });
  }
});

// 启动爬取
router.post('/start', async (req: Request, res: Response) => {
  try {
    // #540（修复「瞬间显示取消」）：并发守卫 —— 与 /rerun(L165)、/resume 对齐。
    // 禁止在已有爬取进行时并行启动新爬取：否则「续跑(网络失败)+开始」会并行，
    // 续跑的终态事件经 WS 串台覆盖新任务的进度横幅（#539 现象的根源之一）。
    if (getActiveCrawl()) {
      return res.status(409).json({ error: '已有爬取进行中', message: '请等待当前爬取完成或取消后再开始。' });
    }
    const { brands: targetBrands, regions: reqRegions, types: reqTypes, siteIds: reqSiteIds, minGapMs: reqMinGapMs, allBrands: reqAllBrands } = req.body || {};
    // 限流模式：合法区间 [200, 30000] ms；非法/缺失则 undefined（沿用 CRAWL_MIN_GAP_MS 环境变量）。
    const minGapMs = (typeof reqMinGapMs === 'number' && Number.isFinite(reqMinGapMs))
      ? Math.min(30000, Math.max(200, Math.round(reqMinGapMs)))
      : undefined;

    // F2: 爬取范围可选 —— 区域 + 数据类型
    const regions: string[] = Array.isArray(reqRegions) && reqRegions.length
      ? reqRegions.filter((r: string) => ALLOWED_REGIONS.includes(r))
      : ['US'];
    const types: string[] = Array.isArray(reqTypes) && reqTypes.length
      ? reqTypes.filter((t: string) => ['product', 'blog'].includes(t))
      : ['product'];

    // P0-B: 显式站点选择（站点级精确定制）
    const siteIds: number[] = Array.isArray(reqSiteIds)
      ? reqSiteIds.map((x: any) => Number(x)).filter((n: number) => Number.isInteger(n))
      : [];
    // 任务展示用区域（透明化：siteIds 模式下由所选站点反查真实区域；否则用请求区域）
    let configRegions = regions;
    // siteIds 模式下反查站点所属品牌/区域（供 configRegions 使用；执行品牌由 deriveScope 推导）
    const siteRows: Array<{ name: string; region: string }> = siteIds.length
      ? BrandSiteRepository.findByIdsWithBrand(siteIds)
      : [];
    if (siteIds.length) {
      configRegions = Array.from(new Set(siteRows.map((r: any) => r.region)));
    }

    // 非 US 区域必须有已发现且启用的 brand_site，否则给出引导
    // （显式选择 siteIds 时跳过此守卫：所选站点本身即来源依据）
    if (regions.some((r) => r !== 'US') && !siteIds.length) {
      // 阶段6-T4：收口 BrandSiteRepository.distinctActiveRegions
      const siteRegions = BrandSiteRepository.distinctActiveRegions();
      const missing = regions.filter((r) => r !== 'US' && !siteRegions.includes(r));
      if (missing.length) {
        return res.status(400).json({
          error: '该区域尚未发现站点',
          message: `区域 [${missing.join(', ')}] 暂无已发现的品牌站点，请先在「站点发现」中运行扫描或手动添加站点后再爬取。`,
          missingRegions: missing,
        });
      }
    }

    // R1+R4：展示品牌与执行品牌由 deriveScope 单一真源推导（一次性算出，杜绝双源分歧）。
    // 既无 brands 也无 siteIds 且未显式 allBrands → 不静默扩成全品牌，fail-fast 400。
    const derived = deriveScope(siteRows, targetBrands, reqAllBrands === true);
    if (!derived) {
      return res.status(400).json({
        error: '爬取范围不明确',
        message: '请选择品牌或站点，或使用「全量爬取」模式（allBrands）。',
      });
    }
    const { displayBrands, brandsList } = derived;

    // A1：任务创建 + 异步执行统一收口 launchCrawl（与 /tasks/:id/rerun 共享，杜绝双份漂移）
    // 执行区域 = 请求 regions（与旧行为一致）；展示区域 = configRegions（siteIds 模式下站点反查）
    const taskId = launchCrawl({
      displayBrands, brandsList, regions, configRegions, types, siteIds, minGapMs,
    });

    res.json({
      taskId,
      status: 'running',
      minGapMs: minGapMs ?? null,
      message: '爬取任务已创建并开始执行',
    });
  } catch (error: any) {
    res.status(500).json({ error: '启动爬取失败', message: error.message });
  }
});

// 断点续跑（细粒度：按「品牌×区域」组跳过已完成部分）
router.post('/resume', async (_req: Request, res: Response) => {
  try {
    // #540（修复「瞬间显示取消」）：并发守卫 —— 与 /rerun(L165)、/start 对齐。
    // 已有爬取进行时禁止再启动续跑，杜绝并行爬取导致 WS 进度事件串台覆盖横幅。
    if (getActiveCrawl()) {
      return res.status(409).json({ error: '已有爬取进行中', message: '请等待当前爬取完成或取消后再开始续跑。' });
    }
    // 阶段6-T4：收口 CrawlTaskRepository.findLastByStatus
    const lastTask = CrawlTaskRepository.findLastByStatus(['running', 'cancelled']);

    if (!lastTask) {
      return res.status(400).json({ error: '没有可恢复的爬取任务', message: '请先启动一次完整爬取' });
    }

    // 读取检查点（含原始请求快照 + 已完成组）
    const { CrawlManager } = await import('../crawler/CrawlManager.js');
    const checkpoint = CrawlManager.readCheckpoint('default');
    if (!checkpoint) {
      return res.status(400).json({ error: '没有可恢复的断点', message: '请先启动一次完整爬取' });
    }

    // 从检查点恢复原始请求（忠实重建任务）+ 已完成「品牌×区域」组
    const reqSnapshot = checkpoint.request || {};
    const resumeFromGroups: string[] = checkpoint.completedGroups || [];
    const brands: string[] = (Array.isArray(reqSnapshot.brands) && reqSnapshot.brands.length)
      ? reqSnapshot.brands
      : (JSON.parse(lastTask.brands || '[]') as string[]);
    const regions: string[] = (Array.isArray(reqSnapshot.regions) && reqSnapshot.regions.length)
      ? reqSnapshot.regions : ['US'];
    const types: string[] = (Array.isArray(reqSnapshot.types) && reqSnapshot.types.length)
      ? reqSnapshot.types : ['product'];
    const siteIds: number[] = (Array.isArray(reqSnapshot.siteIds) && reqSnapshot.siteIds.length)
      ? reqSnapshot.siteIds : [];

    // A4 统一收口（R-A1-2 / R-A3-4）：复用 launchCrawl 的共享 runCrawl，删除内联副本。
    // resumeFromGroups 透传 CrawlManager.execute（跳过已完成组）+ 写入 config（历史溯源）；
    // S2 零发现校验 / G3 行业配置播种 / agent:done 双信号均在共享路径内，三路径同受益。
    const taskId = launchCrawl({
      displayBrands: brands,
      brandsList: brands,
      regions,
      types,
      siteIds,
      resumeFromGroups,
      extraConfig: { resumeFromGroups },
    });

    res.json({
      taskId,
      status: 'running',
      resumedBrands: brands,
      completedGroups: resumeFromGroups,
      remainingGroups: resumeFromGroups.length,
      message: '断点续跑已启动（按已完成「品牌×区域」组跳过）',
    });
  } catch (error: any) {
    res.status(500).json({ error: '启动续跑失败', message: error.message });
  }
});

// 取消进行中的爬取（走共享登记处，精准命中正在跑的实例）
// 与 WS handleCrawlCancel 同语义：发中止信号 → 共享 runCrawl 经 manager.aborted 标记 cancelled → 注销实例
router.post('/cancel', async (req: Request, res: Response) => {
  try {
    const { taskId } = (req.body || {}) as any;
    const mgr = getActiveCrawl(taskId || undefined);
    if (!mgr) {
      return res.status(404).json({ error: '没有进行中的爬取', message: '无需取消' });
    }
    mgr.abort?.();
    if (taskId) unregisterCrawl(taskId);
    res.json({ ok: true, message: '已发送取消信号' });
  } catch (error: any) {
    res.status(500).json({ error: '取消失败', message: error.message });
  }
});

export default router;
