/**
 * 生产鉴权中间件（P0-2 / R-总-2）
 *
 * 问题：此前整套 /api 端点无任何鉴权，部署到公网即全面暴露（含写操作：删除、
 * 重跑、行业配置写入等高危端点）。
 *
 * 方案：基于共享密钥（Bearer Token）的轻量网关式鉴权，由环境变量开关：
 *   - ENABLE_AUTH=1        开启鉴权
 *   - API_AUTH_TOKEN=xxxx  设置共享密钥
 * 两者同时设置才真正生效；仅设其一（典型误配）会在启动日志告警并降级为关闭，
 * 以避免把本地/开发环境锁死（fail-open-with-warning，生产部署务必同时设置两者）。
 *
 * 令牌可通过以下任一方式携带：
 *   - Authorization: Bearer <token>
 *   - x-api-token: <token>
 *   - ?token=<token>（便于前端 SPA 在 query 中携带，如报告下载链接）
 *
 * 豁免：/api/health（健康检查，供 LB / k8s 探活）始终放行。
 *
 * 阶段1 安全加固（2026-07-30 复盘 P0）：
 *   1. 生产 fail-closed：NODE_ENV=production 且鉴权未生效时，assertProductionAuthConfig()
 *      抛错阻止服务启动（此前仅 console.warn，属 fail-open，公网部署即裸奔）。
 *      显式逃生舱：AUTH_ALLOW_INSECURE=1 可跳过断言（内网/演示场景），但会打印高危告警。
 *   2. WebSocket（/ws）握手校验：websocket.ts 复用本模块 isTokenValid()，
 *      鉴权开启时握手期校验 ?token= / x-api-token / Authorization，失败拒绝升级。
 *   开发环境（非 production 且未配置鉴权）行为不变：完全放行。
 */

import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';

const ENABLE_AUTH = process.env.ENABLE_AUTH === '1';
const CONFIGURED_TOKEN = process.env.API_AUTH_TOKEN || '';

// 两者同时具备才启用；仅 ENABLE_AUTH=1 而缺密钥 → 误配，告警后降级关闭
const AUTH_ENABLED = ENABLE_AUTH && CONFIGURED_TOKEN.length > 0;

if (ENABLE_AUTH && !CONFIGURED_TOKEN) {
  console.warn(
    '[Auth] ENABLE_AUTH=1 但缺少 API_AUTH_TOKEN，鉴权已降级为关闭（fail-open）。' +
    '生产部署请务必同时设置两者，否则 /api 仍完全暴露。'
  );
} else if (AUTH_ENABLED) {
  console.log('[Auth] 已启用 Bearer Token 鉴权（ENABLE_AUTH=1 + API_AUTH_TOKEN 已设置）。' +
    '/api 读写均受保护，/api/health 豁免。');
}

/** 健康检查路径（请求原始 URL 以 /api/health 开头即豁免） */
const HEALTH_PREFIX = '/api/health';

function extractToken(req: Request): string | null {
  const auth = req.headers['authorization'];
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    return auth.slice('Bearer '.length).trim();
  }
  const headerToken = req.headers['x-api-token'];
  if (typeof headerToken === 'string' && headerToken) return headerToken;
  if (Array.isArray(headerToken) && headerToken.length) return headerToken[0];

  const queryToken = req.query['token'];
  if (typeof queryToken === 'string' && queryToken) return queryToken;

  return null;
}

/** 长度安全比较 + 时序攻击防护 */
function timingSafeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

export function authMiddleware(req: Request, res: Response, next: NextFunction): void {
  // 开发环境或未配置：直接放行
  if (!AUTH_ENABLED) return next();

  // 健康检查豁免（LB / k8s 探活），使用原始 URL 以确保挂载点无关
  if (req.originalUrl.startsWith(HEALTH_PREFIX)) return next();

  const token = extractToken(req);
  if (token && timingSafeEqual(token, CONFIGURED_TOKEN)) {
    return next();
  }

  res.status(401).json({
    error: 'Unauthorized',
    message: '缺少或无效的 API 令牌。请在请求头携带 Authorization: Bearer <API_AUTH_TOKEN>',
  });
}

/** 供启动自检 / 集成测试使用：返回当前鉴权是否生效 */
export function isAuthEnabled(): boolean {
  return AUTH_ENABLED;
}

/**
 * 校验一个裸令牌字符串是否有效（供 WebSocket 握手等非 Express 上下文复用）。
 * 鉴权未启用时恒返回 true（与 HTTP 中间件放行语义一致）。
 */
export function isTokenValid(token: string | null | undefined): boolean {
  if (!AUTH_ENABLED) return true;
  if (!token) return false;
  return timingSafeEqual(token, CONFIGURED_TOKEN);
}

/**
 * 生产环境鉴权配置断言（fail-closed）。
 *
 * NODE_ENV=production 且鉴权未生效时抛错，阻止服务启动 —— 此前仅告警放行
 * （fail-open），公网部署时全部写端点（删除/重跑/行业配置写入）完全暴露。
 *
 * 逃生舱：AUTH_ALLOW_INSECURE=1 显式接受风险（内网/演示），打印高危告警后放行。
 * 在 index.ts 启动流程早期调用（建 HTTP server 之前）。
 */
export function assertProductionAuthConfig(): void {
  if (process.env.NODE_ENV !== 'production' || AUTH_ENABLED) return;

  if (process.env.AUTH_ALLOW_INSECURE === '1') {
    console.warn(
      '[Auth] ⚠️⚠️ 生产环境鉴权未启用，且已通过 AUTH_ALLOW_INSECURE=1 显式跳过安全断言。' +
      '当前 /api 与 /ws 完全暴露，仅限内网/演示环境使用！'
    );
    return;
  }

  throw new Error(
    '[Auth] 生产环境（NODE_ENV=production）必须启用 API 鉴权：请设置 ENABLE_AUTH=1 与 API_AUTH_TOKEN。' +
    '若确认在受信内网运行并接受风险，可设置 AUTH_ALLOW_INSECURE=1 跳过此断言（不推荐）。'
  );
}
