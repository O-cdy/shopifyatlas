/**
 * WebSocket 服务器
 *
 * 实时通信协议:
 * Client -> Server:
 *   crawl:cancel        - 取消爬取任务
 *   subscribe:progress  - 订阅进度更新
 *
 * Server -> Client:
 *   progress:update     - 进度更新消息（来自真实爬虫）
 *   agent:done          - 爬取执行完成
 *   error               - 错误消息
 */

import { WebSocketServer, WebSocket } from 'ws';
import type { Server as HttpServer } from 'http';
import type { IncomingMessage } from 'http';
import { getActiveCrawl } from './crawler/crawlRegistry.js';
import { isAuthEnabled, isTokenValid } from './middleware/auth.js';

// 连接的客户端集合
const clients = new Set<WebSocket>();

export interface ProgressPayload {
  taskId: string;
  brand: string;
  stage: 'init' | 'crawling' | 'parsing' | 'analyzing' | 'reporting' | 'done' | 'error' | 'cancelled';
  /** M1-B4：阶段分类（discover/parse/persist），由 stage 派生，前端 stepper 专用 */
  phase?: 'discover' | 'parse' | 'persist';
  progress: number;           // 0-100
  currentProduct?: string;    // 当前处理的产品名
  productsCompleted: number;  // 已完成产品数
  productsTotal: number;      // 总产品数
  message: string;            // 人类可读描述
  region?: string;            // C3：运行时一直在传（launchCrawl progress 转发），require→静态 import 后类型首次对账补全
  timestamp: string;
}

/**
 * 从升级请求中提取令牌（与 HTTP 中间件同一套携带方式）：
 *   - ?token=<token>（浏览器 WebSocket API 无法自定义 header，前端主用此方式）
 *   - x-api-token: <token>
 *   - Authorization: Bearer <token>
 */
function extractWsToken(req: IncomingMessage): string | null {
  try {
    const url = new URL(req.url || '', 'http://localhost');
    const queryToken = url.searchParams.get('token');
    if (queryToken) return queryToken;
  } catch { /* url 异常按无 token 处理 */ }

  const headerToken = req.headers['x-api-token'];
  if (typeof headerToken === 'string' && headerToken) return headerToken;
  if (Array.isArray(headerToken) && headerToken.length) return headerToken[0];

  const auth = req.headers['authorization'];
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    return auth.slice('Bearer '.length).trim();
  }
  return null;
}

/**
 * 设置WebSocket服务器
 *
 * 阶段1 安全加固（2026-07-30 复盘 P0）：鉴权开启时（isAuthEnabled()），
 * 在 verifyClient 握手期校验令牌，失败以 401 拒绝升级 —— 此前 /ws 与
 * /api 鉴权不对称，任意客户端可连上并直接 crawl:start 触发爬取。
 * 鉴权未启用（开发环境默认）时行为完全不变。
 */
export function setupWebSocket(server: HttpServer): void {
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    perMessageDeflate: { zlibDeflateOptions: { level: 3 } },
    verifyClient: (info: { req: IncomingMessage }, done: (ok: boolean, code?: number, message?: string) => void) => {
      if (!isAuthEnabled()) return done(true);
      if (isTokenValid(extractWsToken(info.req))) return done(true);
      console.warn('[WS] 握手鉴权失败，已拒绝连接（缺少或无效令牌）');
      done(false, 401, 'Unauthorized');
    },
  });

  wss.on('connection', (ws: WebSocket) => {
    clients.add(ws);
    console.log(`[WS] 客户端已连接，当前连接数: ${clients.size}`);

    sendTo(ws, {
      type: 'connected',
      payload: { message: 'WebSocket连接成功', serverTime: new Date().toISOString() },
    });

    ws.on('message', async (data: Buffer) => {
      try {
        const msg = JSON.parse(data.toString());
        await handleMessage(ws, msg);
      } catch (error) {
        sendTo(ws, { type: 'error', payload: { message: '无效的消息格式' } });
      }
    });

    ws.on('close', (code: number) => {
      clients.delete(ws);
      console.log(`[WS] 客户端断开，当前连接数: ${clients.size}, code=${code}`);
    });

    ws.on('error', (error: Error) => {
      console.error('[WS] 连接错误:', error.message);
      clients.delete(ws);
    });
  });

  console.log('[WS] WebSocket服务已就绪，路径: /ws');
}

/**
 * 处理客户端消息
 */
async function handleMessage(ws: WebSocket, msg: any): Promise<void> {
  switch (msg.type) {
    case 'crawl:cancel':
      handleCrawlCancel(ws, msg.payload);
      break;

    case 'subscribe:progress':
      sendTo(ws, { type: 'subscribed', payload: { topic: 'progress' } });
      break;

    case 'ping':
      sendTo(ws, { type: 'pong', payload: { timestamp: new Date().toISOString() } });
      break;

    default:
      sendTo(ws, { type: 'error', payload: { message: `未知消息类型: ${msg.type}` } });
  }
}

/**
 * 处理取消请求
 */
function handleCrawlCancel(_ws: WebSocket, payload: { taskId: string }): void {
  // 单一真源（阶段7 #432 / 4.2-#3）：取消信号统一走 crawlRegistry 登记的 CrawlManager 实例
  // （REST 与 WS 启动的爬取都在其中），移除此前与 activeTasks 并存的冗余 Map，消除状态分叉风险。
  const mgr = getActiveCrawl(payload.taskId);
  if (mgr) {
    mgr.abort?.();
    console.log(`[WS] 任务 ${payload.taskId} 已发送取消信号`);
  } else {
    console.log(`[WS] 任务 ${payload.taskId} 未在 crawlRegistry 中找到，跳过取消`);
  }
}

/**
 * 广播进度更新给所有客户端
 */
export function broadcastProgress(data: ProgressPayload): void {
  broadcast({ type: 'progress:update', payload: data });
}

/**
 * 广播消息给所有客户端
 */
export function broadcast(message: object): void {
  const data = JSON.stringify(message);
  let sentCount = 0;
  clients.forEach(client => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(data);
      sentCount++;
    }
  });
  if (sentCount === 0 && Object.keys(message).length > 0) {
    console.log(`[WS] 广播消息但无活跃连接: ${(message as any).type}`);
  }
}

/**
 * 发送消息给指定客户端
 */
function sendTo(client: WebSocket, message: object): void {
  if (client.readyState === WebSocket.OPEN) {
    client.send(JSON.stringify(message));
  }
}
