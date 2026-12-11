/**
 * 运行时可观测端点（P3）：GET /api/system/metrics
 * 聚合限流冷却、发现缓存命中、出口策略三处运行时状态，
 * 供运营/排障一次性读取，替代高频日志轮询。只读，无副作用。
 */
import express from 'express';
import { getDiscoveryCacheStats } from '../crawler/discoveryFetchCache.js';
import { listHostStates } from '../crawler/hostHealth.js';
import { getProxyRuntimeStatus } from '../crawler/proxyConfig.js';

const router = express.Router();

router.get('/metrics', (_req, res) => {
  res.json({
    data: {
      at: new Date().toISOString(),
      discoveryCache: getDiscoveryCacheStats(),
      hosts: listHostStates(),
      proxy: getProxyRuntimeStatus(),
    },
  });
});

export default router;
