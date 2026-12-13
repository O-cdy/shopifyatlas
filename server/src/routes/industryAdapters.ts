/**
 * L5 组件契约端点：/api/industry-adapters
 * ================================================================================
 * 前端筛选器 / 表格列 / 图表预设从本端点取 IndustryAdapter，
 * 杜绝在组件里继续硬编码储能字段。语义由 scope/adapterService 单点决定。
 */
import express, { Request, Response } from 'express';
import {
  AdapterScopeRequired,
  adapterContractForScope,
  findAdapterForKey,
} from '../scope/adapterService.js';
import { isScopeNotFound } from '../scope/queryScope.js';

const router = express.Router();

/** 按项目取契约：GET /api/industry-adapters?p=<slug|id> */
router.get('/', (req: Request, res: Response) => {
  try {
    const p = typeof req.query.p === 'string' ? req.query.p : '';
    const contract = adapterContractForScope(p);
    res.json(contract);
  } catch (error: any) {
    if (error instanceof AdapterScopeRequired) {
      return res.status(400).json({ error: error.message });
    }
    if (isScopeNotFound(error)) {
      return res.status(400).json({ error: error.message });
    }
    console.error('[industryAdapters] GET / 失败:', error);
    return res.status(500).json({ error: '获取行业适配器失败', message: error.message });
  }
});

/** 按 key 取契约（调试 / 非项目场景）：GET /api/industry-adapters/:key */
router.get('/:key', (req: Request, res: Response) => {
  try {
    const adapter = findAdapterForKey(req.params.key);
    if (!adapter) return res.status(404).json({ error: `行业适配器「${req.params.key}」不存在` });
    res.json({ data: adapter });
  } catch (error: any) {
    console.error('[industryAdapters] GET /:key 失败:', error);
    return res.status(500).json({ error: '获取行业适配器失败', message: error.message });
  }
});

export default router;
