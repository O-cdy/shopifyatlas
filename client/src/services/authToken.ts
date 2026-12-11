/**
 * 前端鉴权令牌单源（阶段1 #435）。
 *
 * 仅在部署时配置 VITE_API_AUTH_TOKEN 才注入；本地 dev 缺省为空字符串 → 零行为变化。
 * 必须与 server 端 API_AUTH_TOKEN 使用同一共享密钥：部署方在前端构建环境变量与
 * 后端环境变量中配置相同值，前端据此在 HTTP 头（Bearer / x-api-token）与 WS query（?token=）
 * 携带，server 端 middleware/auth.ts 与 websocket.ts verifyClient 共用 isTokenValid 校验。
 */
export function getApiToken(): string {
  const tok = (import.meta.env.VITE_API_AUTH_TOKEN as string | undefined) ?? '';
  return tok.trim();
}
