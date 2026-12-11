/**
 * 爬取服务层（C3 收口）：launchCrawl 从 routes/crawl.ts 抽出。
 *
 * 动机：launchCrawl 是 /start、/tasks/:id/rerun、/resume、WS crawl:start 四路共用的
 * 单一启动入口（A1/A4/A5-c 收口成果），但此前定义在 HTTP 路由文件里，且内部用
 * require() 动态引用 websocket/industryConfigService —— 服务逻辑住在路由层 + 破坏
 * 静态可分析性。本次迁移为 verbatim 搬移（A5-a 范式），行为零改动：
 *  - require('../websocket.js')                 → 静态 import（websocket.ts 对本模块无静态依赖，无循环）
 *  - require('../services/industryConfigService.js') → 静态 import（该模块仅依赖 db + SchemaInference）
 *  - CrawlManager 保持懒加载 await import()（重依赖 puppeteer，按需加载是刻意设计）
 */
import { getDb } from '../database/db.js';
import { CrawlTaskRepository } from '../database/repositories/CrawlTaskRepository.js';
import { BrandSiteRepository } from '../database/repositories/BrandSiteRepository.js';
import { safeParseJSON } from '../routes/_shared.js';
import { registerCrawl, unregisterCrawl } from './crawlRegistry.js';
import { stageToPhase } from './types.js';
import { broadcastProgress, broadcast } from '../websocket.js';
import { inferAndPersistForSite } from '../services/industryConfigService.js';
// 品牌身份（归一化 + 运行期真源）统一由 services/brandKeys 拥有；本模块单向依赖，
// 消除此前两者互相 import 的循环依赖。旧符号在此 re-export，外部调用方零改动。
import {
  toExecBrandKey, dispName, getRuntimeBrandKeys,
} from '../services/brandKeys.js';
export { CANON, toExecBrandKey, dispName } from '../services/brandKeys.js';

/**
 * R4（#561 后续加固）：展示品牌与执行品牌「单一真源」推导，杜绝双源分支分歧。
 *
 * 旧实现：crawl.ts /start 用两段独立代码算 displayBrands（L269-285）与 brandsList（L309-313），
 * 二者须人工保持分支一致；曾因「siteIds 模式缺 brands 回退 getRuntimeBrandKeys()」导致
 * 单站点 Anker 爬取被错误扩成全 4 品牌（task#35）。本函数一次算出两者，消除分歧面。
 *
 * 返回 null = 范围不明确（既无 brands 也无 siteIds 且未显式 allBrands）→ 调用方须 fail-fast，
 * 不再静默扩成全品牌（R1）。
 *
 * 优先级：allBrands（显式全量）> 显式 brands（含空数组 []，如实使用）> siteIds 反查 > null。
 */
export interface DerivedScope {
  displayBrands: string[]; // 规范展示名（Bluetti / Anker Solix ...）
  brandsList: string[];    // 小写执行键（bluetti / anker ...），写入 config.execBrands 供 rerun 忠实重放
}

/**
 * R4（#561 后续加固）：展示品牌与执行品牌「单一真源」推导，杜绝双源分支分歧。
 *
 * 旧实现：crawl.ts /start 用两段独立代码算 displayBrands 与 brandsList，二者须人工保持分支一致；
 * 曾因「siteIds 模式缺 brands 回退 getRuntimeBrandKeys()」导致单站点 Anker 被错误扩成全 4 品牌（task#35）。
 * 本函数一次算出两者，并内联 R5 断言，消除分歧面。
 *
 * 关键语义（须与 CrawlManager.execute 实际执行口径一致）：
 *  - siteIds 模式：实际执行 = 站点反查品牌（branch A）+ 显式 brands 补充主站（branch B）。
 *    → brandsList 若传空数组 [] 表示「不补主站、仅爬站点」，实际执行仍是站点品牌；
 *      因此 R5 以「站点品牌 ∪ brandsList」为真执行集，而非仅凭 brandsList 判等。
 *  - 非 siteIds 模式：实际执行 = brandsList（或 allBrands 全量）。
 *
 * 返回 null = 范围不明确（既无 brands 也无 siteIds 且未显式 allBrands）→ 调用方须 fail-fast（R1）。
 */
export function deriveScope(
  siteRows: Array<{ name: string }>,
  targetBrands: string[] | undefined,
  allBrands = false,
): DerivedScope | null {
  const dedupe = (xs: string[]) => Array.from(new Set(xs));
  // 展示名归一走 brandKeys.dispName（DB 驱动单源）：静态 CANON 未收录的新品牌
  // 若原样返回会让「Keychron」与「keychron」大小写不等，误报 scope mismatch。
  const toCanon = (b: string): string => dispName(b);

  // 1) 显式「全量爬取」：运行期所有品牌键（brands 表驱动，空表回落种子）
  if (allBrands) {
    const keys = getRuntimeBrandKeys();
    const displayBrands = dedupe(keys.map((b) => toCanon(b)));
    const brandsList = dedupe(keys);
    assertScopeConsistent(displayBrands, brandsList);
    return { displayBrands, brandsList };
  }

  // 2) siteIds 模式：站点反查品牌恒爬（branch A）；显式 brands 补充主站（branch B）
  if (siteRows.length) {
    const siteExecKeys = siteRows.map((r) => toExecBrandKey(r.name));
    const brandsList = Array.isArray(targetBrands)
      ? dedupe(targetBrands.map((b) => toExecBrandKey(b)))
      : dedupe(siteExecKeys);
    const displayBrands = dedupe([
      ...siteRows.map((r) => r.name),
      ...(Array.isArray(targetBrands) ? targetBrands.map((b) => toCanon(b)) : []),
    ]);
    // R5：真执行集 = 站点品牌 ∪ brandsList（siteIds 模式 brandsList 空不表示少爬）
    assertScopeConsistent(displayBrands, brandsList, siteExecKeys);
    return { displayBrands, brandsList };
  }

  // 3) 传统 brands 模式（含空数组 []，如实使用）
  if (Array.isArray(targetBrands)) {
    const displayBrands = dedupe(targetBrands.map((b) => toCanon(b)));
    const brandsList = dedupe(targetBrands.map((b) => toExecBrandKey(b)));
    assertScopeConsistent(displayBrands, brandsList);
    return { displayBrands, brandsList };
  }

  // 4) 范围不明确：不静默扩成全品牌，交由调用方 fail-fast（R1）
  return null;
}

/**
 * R5 防呆：展示品牌集（规范名）必须与「实际执行品牌集」表示同一组品牌，否则任务创建即抛错，
 * 开发期立即暴露 display/exec 分歧（替代等爬完才在历史里发现错配）。
 * @param siteBrandKeys 当次为 siteIds 模式时，由站点反查的执行键（CrawlManager branch A 恒爬的集）；
 *        传入则真执行集 = dedupe(siteBrandKeys ∪ brandsList)，避免把「brandsList 空=仅爬站点」误判为不一致。
 */
export function assertScopeConsistent(
  displayBrands: string[],
  brandsList: string[],
  siteBrandKeys?: string[],
): void {
  // 展示名归一走 brandKeys.dispName（DB 驱动单源）：静态 CANON 未收录的新品牌
  // 若原样返回会让「Keychron」与「keychron」大小写不等，误报 scope mismatch。
  const toCanon = (b: string): string => dispName(b);
  const execSet = Array.from(new Set([...(siteBrandKeys || []), ...brandsList])).map(toCanon);
  const norm = (xs: string[]) => Array.from(new Set(xs.map(toCanon))).sort().join('|');
  const d = norm(displayBrands);
  const e = norm(execSet);
  if (d !== e) {
    throw new Error(
      `[scope mismatch] 展示品牌(${JSON.stringify(displayBrands)}) 与执行品牌(${JSON.stringify(brandsList)}${siteBrandKeys ? ` +站点(${JSON.stringify(siteBrandKeys)})` : ''}) 不一致`,
    );
  }
}

export interface LaunchCrawlOpts {
  /** 历史展示品牌（规范名，如 Bluetti/Anker Solix） */
  displayBrands: string[];
  /** 执行品牌键（小写，如 bluetti/anker，与 CrawlManager 契约一致） */
  brandsList: string[];
  /** 执行区域（传给 CrawlManager.execute；siteIds 模式下补主站 Path B 依赖它） */
  regions: string[];
  /** 展示区域（写入 config 供历史透明展示；缺省 = regions）。
   *  siteIds 模式下 /start 会用站点反查区域做展示，但执行仍用请求区域 —— 二者必须分离。 */
  configRegions?: string[];
  types: string[];
  siteIds: number[];
  /** 限流模式：本次任务同 host 最小请求间隔（ms）；不传则沿用 CRAWL_MIN_GAP_MS 环境变量 */
  minGapMs?: number;
  /** 额外写入 config 的字段（如 rerunOf 溯源） */
  extraConfig?: Record<string, any>;
  /** 断点续跑：跳过的「品牌×区域」组列表（仅 /resume 传入） */
  resumeFromGroups?: string[];
}

/**
 * 创建任务记录并异步启动爬取（不阻塞调用方）。
 * 返回 taskId。config 中持久化 execBrands（执行键快照），保证 rerun 忠实重放：
 * 有 siteIds 时不额外补品牌主站、无 siteIds 时按原品牌集执行。
 */
export function launchCrawl(opts: LaunchCrawlOpts): string {
    const { displayBrands, brandsList, regions, types, siteIds, extraConfig, minGapMs } = opts;
  // R5 防呆：展示品牌集必须与执行品牌集一致，否则任务创建即失败（开发期立即暴露错配）。
  // siteIds 模式下「实际执行集 = 站点反查品牌 ∪ brandsList」，故把站点品牌键一并纳入断言真源。
  const siteBrandKeys = (siteIds && siteIds.length)
    ? BrandSiteRepository.findByIdsWithBrand(siteIds).map((r: any) => toExecBrandKey(r.name))
    : [];
  assertScopeConsistent(displayBrands, brandsList, siteBrandKeys);
  const configRegions = (opts.configRegions && opts.configRegions.length) ? opts.configRegions : regions;
  const db = getDb();
  const taskId = `crawl-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`;
  const brandsJSON = JSON.stringify(displayBrands);

  const crawlTaskId = CrawlTaskRepository.create({
    taskId,
    brandsJSON,
    config: {
      brands: displayBrands,
      execBrands: brandsList,
      regions: configRegions,
      execRegions: regions,
      types,
      siteIds: siteIds.length ? siteIds : undefined,
      minGapMs: (typeof minGapMs === 'number' && minGapMs >= 200) ? minGapMs : undefined,
      ...(extraConfig || {}),
    },
  });

  const runCrawl = async () => {
    try {
      const { CrawlManager } = await import('./CrawlManager.js');
      const manager = new CrawlManager();
      registerCrawl(taskId, manager);

      manager.on('progress', (event: any) => {
        const payload = {
          taskId,
          brand: event.brand,
          stage: event.stage,
          // M1-B4：阶段分类（discover/parse/persist）。CrawlManager 直发对象未带 phase，
          // 此处统一派生（即便 BaseCrawler 已带，也以派生结果兜底），前端 stepper 据此渲染。
          phase: event.phase ?? stageToPhase(event.stage),
          progress: event.progress,
          productsCompleted: event.productsCompleted,
          productsTotal: event.productsTotal,
          message: event.message,
          region: event.region,
          timestamp: new Date().toISOString(),
        };
        broadcastProgress(payload);
        // M1-C1：看门狗心跳 —— 每次非终态进度更新刷新 last_progress_at，
        // 供 taskWatchdog 判定「running 但超时无进度」的卡死任务。
        const terminal = event.stage === 'done' || event.stage === 'error' || event.stage === 'cancelled';
        if (!terminal) CrawlTaskRepository.updateHeartbeat(taskId, payload.timestamp);
      });

      const result = await manager.execute({ brands: brandsList as any, regions, types, crawlTaskId, siteIds: siteIds.length ? siteIds : undefined, resumeFromGroups: opts.resumeFromGroups, minGapMs: (typeof minGapMs === 'number' && minGapMs >= 200) ? minGapMs : undefined });
      const wasAborted = manager.aborted;
      const totalProducts = Object.values(result.byBrand).reduce((sum: number, v: any) => sum + (typeof v === 'number' ? v : 0), 0) || 0;

      // S2：发现校验 —— 某品牌发现 0 产品时不再静默"completed 0"，
      // 而是写入告警（error_message）+ 在 config 记 per-brand 计数，供任务历史透明展示。
      const zeroBrands: string[] = [];
      for (const [b, c] of Object.entries(result.byBrand)) {
        if (typeof c === 'number' && c === 0) zeroBrands.push(dispName(b));
      }
      const byBrandDisp: Record<string, number> = {};
      for (const [b, c] of Object.entries(result.byBrand)) {
        byBrandDisp[dispName(b)] = (typeof c === 'number' ? c : 0);
      }

      let finalStatus = 'completed';
      let errorMsg: string | null = null;
      if (wasAborted) finalStatus = 'cancelled';
      // 博客独立模式（仅勾博客、未勾产品）本就 0 产品，不以 S2 判失败
      const isBlogOnly = types.includes('blog') && !types.includes('product');
      if (totalProducts === 0 && zeroBrands.length > 0 && !isBlogOnly) {
        finalStatus = 'failed';
        errorMsg = `所有目标品牌均发现 0 产品（${zeroBrands.join('、')}）。可能站点结构变化或网络受限，建议检查爬虫配置后重试。`;
      } else if (zeroBrands.length > 0) {
        errorMsg = `⚠️ 部分品牌发现 0 产品：${zeroBrands.join('、')}（可能站点结构变化，其余品牌正常入库）。`;
      }

      const newConfig = {
        ...(safeParseJSON((db.prepare('SELECT config FROM crawl_tasks WHERE task_id = ?').get(taskId) as any)?.config, {})),
        perBrand: byBrandDisp,
        zeroDiscovery: zeroBrands,
      };

      CrawlTaskRepository.complete(taskId, {
        status: finalStatus,
        totalProducts,
        errorMsg,
        config: newConfig,
      });

      // 冗余终态信号：再广播一次 agent:done（与 progress:update 的 done 形成双信号）。
      // WS 的 done 为瞬时推送，开发代理/重连抖动中可能丢失；双重信号 + 前端任务状态对账，
      // 确保即便单条消息丢失，前端也能可靠进入 completed/cancelled 终态（不再卡 95%）。
      try {
        broadcast({
          type: 'agent:done',
          payload: {
            taskId,
            status:
              finalStatus === 'completed' ? 'completed'
              : finalStatus === 'cancelled' ? 'cancelled' : 'failed',
            totalProducts,
          },
        });
      } catch {
        /* WS 未就绪不阻塞主流程 */
      }

      // G3（通用字段自动推断）：爬取成功后对本次站点自动推断并播种行业配置
      // 防御式：失败仅日志，绝不阻断爬取主流程（R-G3-1）。原仅 /resume 有，
      // A4 统一到共享 runCrawl，使 /start /rerun /resume 三路径均受益。
      if (!wasAborted && siteIds.length) {
        try {
          for (const sid of siteIds) {
            try { inferAndPersistForSite(sid); }
            catch (e2: any) { console.error('[crawl] 站点自动推断跳过 site=', sid, e2?.message || e2); }
          }
        } catch (e: any) { console.error('[crawl] 行业配置自动播种失败（已跳过）:', e?.message || e); }
      }

      // 阶段2（逻辑链闭环 / 2026-07-30 复盘 P0）：爬取成功后自动串联 分析→报告。
      // 触发条件：completed + 含产品爬取（博客独立模式无价格数据可析）+ 未被 AUTO_ANALYSIS=0 关闭。
      // 防御式（与 G3 同范式）：流水线内部全捕获，任何失败仅日志 + pipeline:done(ok:false)，
      // 绝不改写已落库的任务终态；终态信号（agent:done）已在此之前发出，时序不受影响。
      if (finalStatus === 'completed' && types.includes('product')) {
        try {
          const { isAutoPipelineEnabled, runPostCrawlPipeline } = await import('../services/postCrawlPipeline.js');
          if (isAutoPipelineEnabled()) {
            await runPostCrawlPipeline(taskId, crawlTaskId);
          } else {
            console.log(`[Pipeline] AUTO_ANALYSIS=0，任务 ${taskId} 跳过自动分析`);
          }
        } catch (e: any) { console.error('[crawl] 爬后自动流水线加载失败（已跳过）:', e?.message || e); }
      }
    } catch (err: any) {
      CrawlTaskRepository.fail(taskId, err.message || '未知错误');
    } finally {
      unregisterCrawl(taskId);
    }
  };

  // 启动爬取（不 await）
  runCrawl();
  return taskId;
}
