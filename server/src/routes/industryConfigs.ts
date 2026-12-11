/**
 * 行业配置路由：/api/industry-configs/*
 * G3：通用行业字段自动推断的落库与查询。
 */
import express, { Request, Response } from 'express';
import {
  listConfigs, getConfig, upsertConfig,
  inferForSite, inferAndPersistForSite,
  cleanupOrphanConfigs,
} from '../services/industryConfigService.js';

const router = express.Router();

// 列表（F2/#349：每次列表请求时自动清理孤儿配置）
router.get('/', (_req: Request, res: Response) => {
  try {
    const cleaned = cleanupOrphanConfigs();
    if (cleaned.length > 0) {
      console.log('[industryConfigs] 自动清理孤儿行业:', cleaned);
    }
    res.json({ data: listConfigs(), total: listConfigs().length });
  } catch (error: any) {
    console.error('[industryConfigs] GET / 失败:', error);
    res.status(500).json({ error: '获取行业配置列表失败', message: error.message });
  }
});

// 详情
router.get('/:key', (req: Request, res: Response) => {
  try {
    const cfg = getConfig(req.params.key);
    if (!cfg) return res.status(404).json({ error: '行业配置不存在' });
    res.json({ data: cfg });
  } catch (error: any) {
    console.error('[industryConfigs] GET /:key 失败:', error);
    res.status(500).json({ error: '获取行业配置失败', message: error.message });
  }
});

// 手动覆盖 / 确认保存（auto_generated=0）
router.put('/:key', (req: Request, res: Response) => {
  try {
    const saved = upsertConfig(req.params.key, req.body || {});
    res.json({ data: saved });
  } catch (error: any) {
    console.error('[industryConfigs] PUT /:key 失败:', error);
    res.status(500).json({ error: '保存行业配置失败', message: error.message });
  }
});

// 站点推断预览（不落库）
router.post('/sites/:id/infer-schema', (req: Request, res: Response) => {
  try {
    const siteId = Number(req.params.id);
    if (!Number.isInteger(siteId)) return res.status(400).json({ error: '站点 ID 无效' });
    const ind = inferForSite(siteId);
    if (!ind) return res.status(404).json({ error: '该站点无可用产品样本（需先爬取）' });
    res.json({ data: ind, persisted: false });
  } catch (error: any) {
    console.error('[industryConfigs] POST /sites/:id/infer-schema 失败:', error);
    res.status(500).json({ error: '推断行业字段失败', message: error.message });
  }
});

// 站点推断 + 落库（自动配置）
router.post('/sites/:id/apply-schema', (req: Request, res: Response) => {
  try {
    const siteId = Number(req.params.id);
    if (!Number.isInteger(siteId)) return res.status(400).json({ error: '站点 ID 无效' });
    const ind = inferAndPersistForSite(siteId);
    if (!ind) return res.status(404).json({ error: '该站点无可用产品样本（需先爬取）' });
    const cfg = getConfig(ind.industryKey);
    res.json({
      data: ind,
      persisted: !!cfg,
      config: cfg,
      note: ind.sampleSize < 5 ? '样本过小，仅预览未自动播种（≥5 产品才落库）' : '已自动播种行业配置',
    });
  } catch (error: any) {
    console.error('[industryConfigs] POST /sites/:id/apply-schema 失败:', error);
    res.status(500).json({ error: '应用行业配置失败', message: error.message });
  }
});

export default router;
