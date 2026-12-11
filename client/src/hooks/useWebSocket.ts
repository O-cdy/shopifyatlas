/**
 * WebSocket 连接 Hook
 *
 * 基于 chat-demo 架构: Browser (React) ←─WebSocket──→ Express Server
 */

import { useEffect, useRef, useCallback, useState } from 'react';
import { WsMessageType, type ProgressPayload } from '../services/types';
import { getApiToken } from '../services/authToken';

/**
 * WS 连接状态机（M1-A1/A2/A3）：从单一 boolean 升级为 4 态，
 * 让顶栏指示灯在「重连中 / 连接失败」等中间态也能如实反映，并提供
 * close code/reason 与最近一次错误详情，供 UI 展示可观测文案。
 *   - connecting    ：正在建立首次连接（autoConnect 起手即进入）
 *   - connected     ：连接已建立，可收发进度
 *   - reconnecting  ：连接曾断开，正在指数退避重连（携带第几次/共几次）
 *   - failed        ：重连次数耗尽（MAX_RECONNECT_ATTEMPTS），需用户手动恢复
 */
export type WsStatus = 'connecting' | 'connected' | 'reconnecting' | 'failed';

/** 最大自动重连次数（状态机 exhausting 后进入 failed）。 */
export const WS_MAX_RECONNECT_ATTEMPTS = 10;

export interface WsStatusDetail {
  status: WsStatus;
  /** 最近一次 close 的事件码（如 1006 异常关闭） */
  code?: number;
  /** 最近一次 close 的原因描述 */
  reason?: string;
  /** 最近一次错误/失败的可读描述 */
  lastError?: string | null;
  /** 当前已尝试的重连次数（reconnecting 时展示「第 N/MAX 次」） */
  attempt?: number;
}

interface UseWebSocketOptions {
  onProgress?: (data: ProgressPayload) => void;
  onAgentMessage?: (message: any) => void;
  onAgentDone?: (taskId: string, status: string, totalProducts?: number) => void;
  /** 阶段5(#430)：爬后自动管线完成（analysis→report）信息事件，前端可据此提示新报告 */
  onPipelineDone?: (payload: any) => void;
  onError?: (error: string) => void;
  onConnectedChange?: (connected: boolean) => void;
  /** M1-A1/A2：状态机变更回调（4 态 + 详情）。布局指示灯据此展示具体文案。 */
  onStatusChange?: (detail: WsStatusDetail) => void;
  autoConnect?: boolean;
}

export function useWebSocket(options: UseWebSocketOptions = {}) {
  const wsRef = useRef<WebSocket | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [status, setStatus] = useState<WsStatus>('connecting');
  const reconnectTimer = useRef<ReturnType<typeof setTimeout>>();
  const reconnectCount = useRef(0);
  const MAX_RECONNECT_ATTEMPTS = WS_MAX_RECONNECT_ATTEMPTS;
  /**
   * 组件卸载标记：组件已被拆解（页面 reload / 路由离场 / StrictMode 双挂载的第二次 unmount）
   * 后，任何「迟到的」重连定时器触发的 connect() / onerror 都属于拆解噪声，不应计入真实故障，
   * 也不应向用户弹错误 Toast。与 isIntentionalClose 同源设计（#357 注释：WS 瞬时抖动不计入），
   * 但后者只覆盖「被主动标记的 socket 实例」，覆盖不到「组件拆解后才由 pending 定时器新建的 socket」，
   * 故用组件级 disposed 兜底。注意：effect 每次 mount 会把它复位为 false，故 StrictMode 双挂载的
   * 第二次 mount 仍是 live 状态，真实运行期错误照常上报。 */
  const disposedRef = useRef(false);
  // 最近一次 close/error 的详情，供 failed/reconnecting 文案与 tooltip 使用
  const lastCloseRef = useRef<{ code?: number; reason?: string }>({});
  const lastErrorRef = useRef<string | null>(null);
  // 最新 options 引用：上层每次渲染传入新对象字面量，若直接闭包会导致
  // connect/publish 每次重建、useEffect 重跑、触发「断开→重连」风暴。
  // 故用 ref 持有最新回调，connect/publish 维持空依赖（稳定），杜绝重连抖动。
  const optionsRef = useRef(options);
  optionsRef.current = options;

  // 挂在「每个 socket 实例」上的标记：用于抑制 React StrictMode 开发模式
  // 双挂载（mount→unmount→mount）导致的首次连接被立即关闭所产生的一次性噪声。
  // 必须用实例标记而非共享 ref：被 abort 的 WS#1 的 onerror 是异步触发的，
  // 等它触发时 WS#2 已把共享 ref 重置，故只能靠 socket 自身标记来识别。
  const markIntentionalClose = (ws: WebSocket | null) => {
    if (ws) (ws as unknown as { __intentionalClose?: boolean }).__intentionalClose = true;
  };
  const isIntentionalClose = (ws: WebSocket) =>
    !!(ws as unknown as { __intentionalClose?: boolean }).__intentionalClose;

  /** 统一推进状态机并向上层（store/Layout）广播详情 */
  const publish = useCallback((next: WsStatus, extra?: Partial<WsStatusDetail>) => {
    setStatus(next);
    setIsConnected(next === 'connected');
    optionsRef.current.onStatusChange?.({
      status: next,
      code: lastCloseRef.current.code,
      reason: lastCloseRef.current.reason,
      lastError: lastErrorRef.current,
      attempt: reconnectCount.current,
      ...extra,
    });
  }, []);

  const handleMessage = useCallback((msg: any) => {
    const o = optionsRef.current;
    switch (msg.type) {
      case WsMessageType.PROGRESS_UPDATE:
        o.onProgress?.(msg.payload as ProgressPayload);
        break;

      case WsMessageType.AGENT_MESSAGE:
        o.onAgentMessage?.(msg.payload);
        break;

      case WsMessageType.AGENT_DONE:
        o.onAgentDone?.(msg.payload.taskId, msg.payload.status || 'completed', msg.payload.totalProducts);
        break;

      case 'pipeline:done':
        o.onPipelineDone?.(msg.payload);
        break;

      case WsMessageType.ERROR:
        o.onError?.(msg.payload?.message || '未知错误');
        break;

      default:
        break;
    }
  }, []);

  const connect = useCallback(() => {
    // 组件已拆解（unmount / reload）：迟到的重连调用直接 no-op，避免新建 socket 触发 onerror 噪声
    if (disposedRef.current) return;
    if (wsRef.current?.readyState === WebSocket.OPEN) return;

    // 重连场景：进入 reconnecting（首连时为 connecting，由 publish 在 onopen 前维持）
    if (reconnectCount.current > 0) publish('reconnecting');

    // 使用相对路径（Vite proxy处理开发环境）
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const token = getApiToken();
    const wsUrl = `${protocol}//${window.location.host}/ws${token ? `?token=${encodeURIComponent(token)}` : ''}`;

    try {
      const ws = new WebSocket(wsUrl);

      ws.onopen = () => {
        console.log('[WS] 已连接到服务器');
        reconnectCount.current = 0;
        optionsRef.current.onConnectedChange?.(true);
        publish('connected');

        // 订阅进度更新
        ws.send(JSON.stringify({
          type: WsMessageType.SUBSCRIBE_PROGRESS,
        }));
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          handleMessage(msg);
        } catch (e) {
          console.error('[WS] 消息解析失败:', e);
        }
      };

      ws.onclose = (event) => {
        lastCloseRef.current = { code: event.code, reason: event.reason };
        optionsRef.current.onConnectedChange?.(false);
        if (wsRef.current === ws) wsRef.current = null;

        // 主动拆解（StrictMode 双挂载第一次 unmount 的 abort socket）或组件已卸载
        // （真实 unmount / reload / 路由离场）期间产生的关闭：整段按 no-op 处理——
        // 不重连、不打印错误、不切 failed。否则被 abort 的瞬时 socket 在被拆解后
        // 异步触发 onclose 时，会因为 disconnect() 曾把 reconnectCount 置为 MAX 而误入
        // 「重连 10 次均失败」分支，把一次正常的开发期拆解噪声误报为连接故障。
        if (isIntentionalClose(ws) || disposedRef.current) return;

        // 非拆解性关闭：打印一次关闭原因（便于排查真实掉线），并按指数退避自动重连
        if (reconnectCount.current > 0 || event.code !== 1000) {
          console.log(`[WS] 连接关闭, code=${event.code}, reason=${event.reason || '(空)'}`);
        }

        // 自动重连（指数退避）；重连次数耗尽则进入 failed，等待用户手动恢复
        if (reconnectCount.current < MAX_RECONNECT_ATTEMPTS) {
          reconnectCount.current++;
          const delay = Math.min(1000 * Math.pow(2, reconnectCount.current), 30000);
          console.log(`[WS] 将在 ${delay}ms 后重连 (${reconnectCount.current}/${MAX_RECONNECT_ATTEMPTS})`);
          publish('reconnecting');
          reconnectTimer.current = setTimeout(connect, delay);
        } else {
          // 重连耗尽：进入 failed，等待用户手动恢复（前端可暴露「重连」按钮）
          const msg = `WebSocket 连接失败（code ${event.code}${event.reason ? `: ${event.reason}` : ''}），已重连 ${reconnectCount.current} 次均失败`;
          lastErrorRef.current = msg;
          console.error(`[WS] ${msg}`);
          publish('failed');
        }
      };

      ws.onerror = (error) => {
        // 主动拆解（StrictMode 双挂载）或组件已卸载产生的瞬时错误不计入真实故障，
        // 也不向用户弹错误 Toast（该连接会在重连后自愈）。
        if (isIntentionalClose(ws) || disposedRef.current) return;
        const msg = 'WebSocket 连接错误';
        lastErrorRef.current = msg;
        console.error('[WS] 连接错误:', error);
        optionsRef.current.onError?.(msg);
      };

      wsRef.current = ws;
    } catch (error) {
      // 组件已拆解（unmount / reload）：创建失败属拆解噪声，不计入、不弹错
      if (disposedRef.current) return;
      const msg = `WebSocket 创建失败: ${error instanceof Error ? error.message : String(error)}`;
      lastErrorRef.current = msg;
      console.error('[WS] 创建连接失败:', error);
      // 创建即失败也按失败态处理，避免卡在 connecting 无反馈
      publish('failed');
    }
  }, [publish, handleMessage]);

  /** 发送消息到服务器 */
  const send = useCallback((type: string, payload?: any) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type, payload }));
    } else {
      console.warn('[WS] 无法发送，连接未就绪:', type);
    }
  }, []);

  /** 手动重连（failed 后由用户触发）；重置重连计数并回到 connecting */
  const reconnect = useCallback(() => {
    clearTimeout(reconnectTimer.current);
    reconnectCount.current = 0;
    lastErrorRef.current = null;
    lastCloseRef.current = {};
    publish('connecting');
    connect();
  }, [connect, publish]);

  /** 断开连接 */
  const disconnect = useCallback(() => {
    clearTimeout(reconnectTimer.current); // 取消待执行的重连定时器（停止自动重连）
    disposedRef.current = true; // 标记组件已拆解：后续迟到的重连/错误均按噪声抑制
    const s = wsRef.current;
    if (s) {
      markIntentionalClose(s); // 标记该 socket 为主动拆解，抑制随之而来的瞬时错误日志
      s.close();
      wsRef.current = null;
    }
    setIsConnected(false);
    setStatus('connecting');
  }, []);

  useEffect(() => {
    // 每次 mount 复位拆解标记：StrictMode 双挂载的第二次 mount 仍是 live 状态，
    // 真实运行期的连接错误照常上报（disposed 仅在真正的 unmount 时被置 true）。
    disposedRef.current = false;
    if (optionsRef.current.autoConnect !== false) {
      publish('connecting');
      connect();
    }

    return () => disconnect();
  }, [connect, disconnect, publish]);

  return {
    isConnected,
    status,
    reconnect,
    send,
    connect,
    disconnect,
  };
}
