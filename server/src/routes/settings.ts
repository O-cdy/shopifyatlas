/**
 * 设置路由：/api/settings/*
 * S2 / 方案 B：傻瓜式代理的「多配置」持久化 API。
 *
 * 端点总览：
 *   GET    /proxy                  读取全部脱敏 profile + 当前生效 id
 *   PUT    /proxy                  向后兼容：旧单配置 upsert（自动转为一条 profile 并生效）
 *   POST   /proxy                  新建 profile
 *   PUT    /proxy/:id              更新 profile（key/url 留空保留原值）
 *   DELETE /proxy/:id              删除 profile（可带 successorId 承接生效）
 *   POST   /proxy/:id/activate     设为生效配置（隐含启用）
 *
 * 安全边界：
 *  - 密钥 / 代理 URL 中的凭据【绝不】进入日志，GET/各响应只回脱敏掩码。
 *  - 生效切换仅在运行进程内写 process.env + 持久化 .env + 重置 proxyConfig 缓存，
 *    使下一次爬取（同进程）立即生效，无需重启。
 *  - 鉴权由全局 /api 中间件兜底（生产 ENABLE_AUTH=1 时生效；dev 放行）。
 */
import express, { Request, Response } from 'express';
import {
  listProfiles,
  createProfile,
  updateProfile,
  deleteProfile,
  activateProfile,
  legacyUpsert,
} from '../services/proxyProfiles.js';
import { type ProxyProfileMode } from '@cia/shared';
import { getProxyRuntimeStatus } from '../crawler/proxyConfig.js';

const router = express.Router();

/** 统一错误出口：业务校验错(4xx) vs 意外错(5xx)。绝不回显密钥。 */
function fail(res: Response, error: any): void {
  const msg = error?.message || '操作失败';
  // 业务层抛出的可预期错误（缺名/缺密钥/未知服务商/格式非法）判 400
  const business = /不能为空|未知代理服务商|格式非法|缺少|不支持|未知代理模式|配置不存在|必须为/.test(msg);
  if (business) {
    res.status(400).json({ error: msg });
  } else {
    console.error('[settings] 代理操作失败:', error);
    res.status(500).json({ error: '代理操作失败', message: msg });
  }
}

// GET 当前代理配置（脱敏列表 + 生效 id）
router.get('/proxy', (_req: Request, res: Response) => {
  try {
    const view = listProfiles();
    res.json({ data: view });
  } catch (error) {
    fail(res, error);
  }
});

// P2：运行时出口状态（此刻实际走直连还是代理、为什么）。必须在 /proxy/:id 之前注册。
router.get('/proxy/runtime', (req: Request, res: Response) => {
  const brand = typeof req.query.brand === 'string' ? req.query.brand : undefined;
  const host = typeof req.query.host === 'string' ? req.query.host : undefined;
  res.json({ data: getProxyRuntimeStatus(brand, host) });
});

// 向后兼容：旧单配置 PUT（自动转为一条 profile 并设为生效）
router.put('/proxy', (req: Request, res: Response) => {
  try {
    const result = legacyUpsert(req.body || {});
    res.json(result);
  } catch (error) {
    fail(res, error);
  }
});

// POST 新建 profile
router.post('/proxy', (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const view = createProfile({
      name: body.name,
      mode: (body.mode as ProxyProfileMode) || 'provider',
      provider: body.provider ?? null,
      key: body.key ?? null,
      customUrl: body.customUrl ?? null,
    });
    res.json({ data: view, message: '已新增代理配置' });
  } catch (error) {
    fail(res, error);
  }
});

// PUT 更新 profile
router.put('/proxy/:id', (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const view = updateProfile(req.params.id, {
      name: body.name,
      mode: body.mode,
      provider: body.provider,
      key: body.key,
      customUrl: body.customUrl,
      enabled: body.enabled,
    });
    res.json({ data: view, message: '已更新代理配置' });
  } catch (error) {
    fail(res, error);
  }
});

// DELETE 删除 profile（可带 successorId 承接生效）
router.delete('/proxy/:id', (req: Request, res: Response) => {
  try {
    const successorId = (req.query.successorId as string) || (req.body && req.body.successorId) || null;
    const result = deleteProfile(req.params.id, successorId);
    res.json({ data: result, message: '已删除代理配置' });
  } catch (error) {
    fail(res, error);
  }
});

// POST 设为生效配置
router.post('/proxy/:id/activate', (req: Request, res: Response) => {
  try {
    const view = activateProfile(req.params.id);
    res.json({ data: view, message: '已切换生效代理配置' });
  } catch (error) {
    fail(res, error);
  }
});

export default router;
