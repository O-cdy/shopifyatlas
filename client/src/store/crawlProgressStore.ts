/**
 * crawlProgressStore — 爬取进度「单一真相源」（P3-4 / D-6 / R-总-4）
 * ----------------------------------------------------
 * 消除 useDashboardData(62-109) 与 CrawlManagement(275-334) 两套平行的
 * 「WS 进度订阅 + REST 对账自愈」逻辑。两处推导规则完全一致
 * （终态映射 / 合成进度 / 品牌级映射），但此前各写一份，长期必漂移。
 *
 * 本模块把「进度状态 + 摄入 + 单一对账轮询」收敛为单例：
 *   - ingestProgress / ingestAgentDone：WS 事件唯一摄入点（幂等，latest-wins）
 *   - 单一 REST 自愈轮询（2s，模块加载即常驻，作 backstop）
 *   - React 侧经 useCrawlProgress()（useSyncExternalStore）读取
 *   - useCrawlProgressSocket()：唯一持有 useWebSocket 的钩子，仅由 Layout 根级常驻挂载一处
 *
 * ============================================================================
 * #606 根因级修复（DB 为横幅终态唯一权威）
 * ----------------------------------------------------------------------------
 * 旧模型的根病：reconcileOnce / poller 内有一道闸门
 *   `if (state.activeTaskId && task.task_id !== state.activeTaskId) return;`
 * 一旦前端 activeTaskId 与服务端真实 task_id 不一致（API 返回结构差异 / Vite HMR
 * 错位 / setActiveTask 未调到），DB 对账便**静默 no-op**，横幅只能听命于不可靠的 WS，
 * 于是永久出现「横幅=解析中 / 暂停按钮可点 / 任务行=已 failed」三方矛盾。
 *
 * 新模型（根治）：
 *   1. reconcileAgainstDb() **无条件信任 DB 最新任务**——彻底删除 activeTaskId 闸门。
 *      只要 DB 最新任务进入终态，横幅一律翻到 DB 真实终态（done/error/cancelled）。
 *   2. WS 仅作「乐观展示」：
 *      - 非终态 progress：仅在横幅当前不是「DB 确认的终态」时才更新数字；
 *        一旦横幅已锁（DB 确认的终态），任何 WS 事件都不得翻回「解析中」。
 *      - 终结态 progress（含 agent:done）：WS 写入的是「乐观终态」(dbConfirmed=false)，
 *        可被后续任意一次 reconcileAgainstDb 覆盖（DB 才是权威）。
 *   3. ingestAgentDone() 不再直接写横幅，只触发 reconcileAgainstDb()——
 *      agent:done 是「去查 DB」的信号，终态由 DB 决定。
 *   4. 对账 backstop 在**模块加载即常驻**（每 2s 一跑），且不因取消/终态而停止，
 *      保证横幅永远向 DB 终态收敛，杜绝「卡死在陈旧进度」。
 *
 * 正交边界：本模块只管「进度状态」，不碰 stats/summary/tasks 等业务数据
 * （那些各自页面保留自己的 fetch）。
 */
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useWebSocket, type WsStatus } from '../hooks/useWebSocket';
import { getCrawlTasks } from '../services/api';
import type { ProgressPayload } from '../services/types';

const TERMINAL = ['done', 'error', 'cancelled'] as const;
const isTerminal = (stage?: string) => !!stage && (TERMINAL as readonly string[]).includes(stage);

/** DB status → 横幅 stage 映射（后端 crawl_tasks.status 取值）。 */
const DB_STAGE_MAP: Record<string, string> = {
  completed: 'done',
  failed: 'error',
  cancelled: 'cancelled',
};

export interface CrawlProgressState {
  progress: ProgressPayload | null;
  isCrawling: boolean;
  crawlActive: boolean;
  activeTaskId: string | null;
  brandProgress: Record<string, any>;
  /** 全局唯一 WS 连接状态（由 useCrawlProgressSocket 内单一连接驱动，避免各处重复建连） */
  isConnected: boolean;
  /** M1-A1/A2：WS 连接状态机（4 态），顶栏指示灯据此展示具体文案 */
  wsStatus: WsStatus;
  /** M1-A3：最近一次失败的可读详情（close code/reason/error），用于 tooltip 展示 */
  wsError: string | null;
  /** M1-A2：当前已尝试的重连次数（reconnecting 时展示「第 N/MAX 次」） */
  wsAttempt: number;
  /** 自愈信号：每次 WS 重连并与后端真实状态对账后自增，供任务历史列表等订阅者触发重新拉取（丢弃幽灵行）。 */
  reconnectNonce: number;
}

let state: CrawlProgressState = {
  progress: null,
  isCrawling: false,
  crawlActive: false,
  activeTaskId: null,
  brandProgress: {},
  isConnected: false,
  wsStatus: 'connecting',
  wsError: null,
  wsAttempt: 0,
  reconnectNonce: 0,
};

const listeners = new Set<() => void>();
function emit() { for (const l of listeners) l(); }
function setState(partial: Partial<CrawlProgressState>) {
  state = { ...state, ...partial };
  emit();
}

function resolveTaskId(task: any): string {
  return String(task?.task_id ?? task?.id ?? '');
}

// ===================== DB 权威对账（横幅终态唯一真相源） ===================== */
let pollerTimer: ReturnType<typeof setInterval> | null = null;
function startPoller() {
  if (pollerTimer) return; // 已运行，不重复
  // #606：测试环境下不自动启动常驻轮询，避免遗留 setInterval 导致 vitest 退出挂死。
  // 应用环境（浏览器，无 VITEST / NODE_ENV!=='test'）才常驻 backstop。
  if (typeof process !== 'undefined' && (process.env.VITEST || process.env.NODE_ENV === 'test')) return;
  // #606：模块加载即常驻 backstop，每 2s 对齐一次 DB 终态。
  // 不再在终态 / 取消时 stopPoller —— 横幅必须永远向 DB 真实状态收敛。
  pollerTimer = setInterval(() => { void reconcileAgainstDb(); }, 2000);
}

/** #606：确保对账轮询在跑。幂等：已运行则 no-op。供 WS connected / setActiveTask 等多入口复用。 */
export function ensurePollerRunning() {
  if (pollerTimer) return;
  startPoller();
}

/**
 * #606 根因级对账：DB 为横幅终态唯一权威。
 *
 * - 彻底移除旧模型 `if (state.activeTaskId && task.task_id !== state.activeTaskId) return;`
 *   这道闸门——无论前端活跃任务 ID 是否与服务端一致，只要 DB 最新任务进入终态，
 *   横幅一律无条件翻到 DB 真实终态。
 * - DB 任务仍 running：仅同步 activeTaskId + 标记 crawlActive=true（让 WS 进度归属对齐、
 *   并让「进行中」横幅在页面加载中途也能显示），但不碰横幅数字（留给 WS 乐观展示）。
 */
export async function reconcileAgainstDb(): Promise<void> {
  try {
    const data = await getCrawlTasks(1, 1);
    const task: any = data?.data?.[0];
    if (!task) return;
    const stage = DB_STAGE_MAP[task.status];
    const tid = resolveTaskId(task);
    if (!stage) {
      // 仍在 running / queued：仅同步 activeTaskId，让后续 WS 进度事件归属对齐
      // （#539 守卫依赖它）。不动横幅数字、不改 crawlActive —— 交给 WS 乐观展示
      // 或下一轮 reconcile。这样即便页面在中途加载，也不会误把横幅清掉/误标 active。
      if (state.activeTaskId !== tid) {
        setState({ activeTaskId: tid });
      }
      return;
    }
    // ★ DB 终态 = 权威：无条件覆盖横幅（不受任何 activeTaskId 闸门限制）。
    setState({
      activeTaskId: tid,
      progress: {
        ...(state.progress || {}),
        taskId: tid,
        brand: 'system',
        stage: stage as any,
        progress: 100,
        productsCompleted: task.total_products || 0,
        productsTotal: task.total_products || 0,
        message:
          stage === 'done'
            ? `爬取完成 · 共 ${task.total_products || 0} 个产品入库`
            : stage === 'error'
              ? (task.error_message || '爬取异常')
              : '爬取已取消',
        timestamp: new Date().toISOString(),
        dbConfirmed: true, // 标记为 DB 确认 —— 此后任何 WS 事件都不得覆盖（见 ingestProgress 守卫）
      } as any,
      isCrawling: false,
      crawlActive: false,
    });
  } catch {
    /* 对账请求失败不阻塞，下一轮重试 */
  }
}

/** 兼容别名（旧测试 / 旧调用点）。等价于 reconcileAgainstDb。 */
export const reconcileOnce = reconcileAgainstDb;

/* ===================== 唯一 WS 摄入点（仅乐观展示） ===================== */
export function ingestProgress(data: ProgressPayload) {
  // #539（修复「瞬间显示取消」）：进度横幅「单一真相源」防串台。
  // 仅当以下情况才摄入：
  //   · 当前没有激活任务（启动初期 / 单任务场景，放行一切事件）；或
  //   · 事件归属当前激活任务（data.taskId === state.activeTaskId）。
  // 否则（并行爬取、或陈旧/已结束爬取回灌的终态事件）直接丢弃，避免覆盖真实 running 任务的横幅。
  if (state.activeTaskId && data.taskId && data.taskId !== state.activeTaskId) return;

  const terminal = isTerminal(data.stage);
  const current = state.progress as any;
  const currentTerminal = !!current && isTerminal(current.stage);
  // ★ #606：DB 已确认的终态横幅 = 锁。WS 任何事件（无论终态/非终态）都不得覆盖横幅
  //   （progress / isCrawling / crawlActive）；终态只能由 reconcileAgainstDb（DB 权威）改写。
  //   但 brandProgress 与横幅**正交**（CrawlProgress 终态分支不渲染品牌卡片），
  //   故无论横幅是否锁定，brandProgress 仍按真实 brand 持续更新。
  const currentAuthoritative = currentTerminal && current?.dbConfirmed === true;
  // 横幅写阻塞条件：
  //   ① 已锁（DB 确认终态）——任何 WS 事件都不得覆盖；
  //   ② 当前横幅已是终态、但本次又来「非终态」progress——禁止把已结束的爬取翻回「正在解析」。
  const blockBanner = currentAuthoritative || (currentTerminal && !terminal);

  // 走到这里：可以写。brandProgress 与横幅正交，始终按真实 brand 更新；
  // 横幅字段（progress / isCrawling / crawlActive）仅在未被阻塞时写入（乐观展示）。
  //   注：dbConfirmed 仅由 reconcileAgainstDb（DB 权威）产生；此处透传调用方传入值
  //   （生产 WS 永不带 dbConfirmed → false；测试可用它模拟 poller 写入）。
  setState({
    ...(blockBanner
      ? {}
      : {
          progress: { ...(data as any), dbConfirmed: !!(data as any).dbConfirmed },
          isCrawling: !terminal,
          crawlActive: terminal ? false : state.crawlActive,
        }),
    // 仅当事件带真实 brand（非空、非 'system'）时才写入 brandProgress；
    // system 级聚合事件（整体启动/扫描中消息、终态横幅）不再污染品牌级列表——
    // 避免 CrawlProgress 渲染出「system 等待中」幽灵行。
    brandProgress: data.brand && data.brand !== 'system'
      ? {
          ...state.brandProgress,
          [data.brand]: { ...data, updatedAt: Date.now() },
        }
      : state.brandProgress,
  });
}

export function ingestAgentDone(taskId: string, status: string, totalProducts?: number) {
  // #606：agent:done 是服务端在 complete() 之后广播的权威终态信号（携带真实 status + totalProducts），
  // 故立即写入终态（dbConfirmed=true）以获得即时反馈；同时触发一次 DB 对账，
  // 确保即使本信号的 status 与 DB 真实终态有出入（极罕见竞态），横幅最终仍收敛到 DB 真实状态。
  // 核心守卫：写入的是 dbConfirmed=true 的终态 → 后续任何 WS 非终态事件都被 ingestProgress
  // 的「DB 确认锁」阻断，杜绝「横幅=已取消 / 任务行=运行中 / DB=failed」三方不一致。
  const STAGE_MAP: Record<string, string> = {
    completed: 'done', failed: 'error', cancelled: 'cancelled',
  };
  const stage = STAGE_MAP[status];
  const tp = typeof totalProducts === 'number' && totalProducts >= 0 ? totalProducts : 0;
  if (stage) {
    setState({
      progress: {
        ...(state.progress || {}),
        taskId,
        brand: 'system',
        stage: stage as any,
        progress: 100,
        productsCompleted: tp,
        productsTotal: tp,
        message:
          status === 'completed' ? `爬取完成 · 共 ${tp} 个产品入库`
            : status === 'failed' ? '爬取失败'
              : '爬取已取消',
        timestamp: new Date().toISOString(),
        dbConfirmed: true,
      } as any,
      isCrawling: false,
      crawlActive: false,
    });
  } else {
    setState({ isCrawling: false, crawlActive: false });
  }
  // DB 仍为最终权威：触发对账兜底
  void reconcileAgainstDb();
}

export function setActiveTask(taskId: string | null) {
  // A1（Issue A 根因①）：新爬取任务激活时，强制清空上一任务的残留进度状态
  // （横幅 progress + 品牌级 brandProgress + isCrawling 标志）。wsProgress 是跨爬取
  // 持久单例，此前不清空 → 上一任务 cancelled 横幅残留在单例上，盖上新任务横幅，
  // 造成「状态条 / 任务行不一致」。crawlActive 置 true，由对账 backstop 在 DB 终态时重写。
  setState({ activeTaskId: taskId, crawlActive: true, progress: null, brandProgress: {}, isCrawling: false });
  startPoller(); // 确保 backstop 在跑（持久，不再 stop）
}

export function setCrawlActive(active: boolean) {
  // A1（同上）：激活（active=true）即代表一次新的爬取会话 / 取消等待窗口开始，
  // 同步清空残留进度状态，避免陈旧横幅；取消等场景由对账 backstop 在 DB 终态时重写。
  // M1-D1：保留 agent:done / poller 已写入的权威终态（dbConfirmed=true）——
  // 否则 handleCancelCrawl 等场景会清掉真实 failed 终态。
  // M1-D2：brandProgress 是「按爬取」状态（每个 crawl 独立），必须无条件清空。
  // 区分两个状态维度：state.progress 是「按任务」横幅（含终态保留语义），
  // state.brandProgress 是「按爬取」进度条（每次爬取全新）。
  if (active) {
    const isCurrentTerminal = isTerminal(state.progress?.stage as any);
    setState({
      crawlActive: true,
      // 无条件清空品牌级 map（按爬取维度）
      brandProgress: {},
      // 仅 state.progress（横幅）按终态保留语义分叉
      ...(isCurrentTerminal
        ? {}
        : { progress: null, isCrawling: false }),
    });
    startPoller();
  } else {
    setState({ crawlActive: false });
    // #606：不再 stopPoller() —— 对账 backstop 持久运行，确保横幅始终与 DB 终态一致
  }
}

/* ===================== WS 重连自愈（消除前端残影 · #601 收尾） ===================== */
/**
 * 问题背景：后端重启 / 长会话中 WS 断线重连后，store 内的 brandProgress（品牌级卡片）
 * 与冻结的横幅 progress 不会自动清空——上一爬取的「bluetti 异常 —」卡片、或后端恢复前的
 * 脏任务历史行会一直残留在 UI，让用户误以为「只勾 anker 却爬了四品牌 / 还在爬」。
 *
 * 修复：每次 WS 建立 / 重连成功后，用后端 /api/crawl/tasks 的真实状态对账：
 *   · 存在 running 任务 → setActiveTask(该任务) 接管进度（清空上一会话残影 + 启动对账轮询）；
 *   · 无 running 任务（含后端重启丢失的内存态爬取）→ 清空所有陈旧进度残影，
 *     但保留「权威终态横幅」（done/error/cancelled，通常带 dbConfirmed），避免成功/失败
 *     横幅在瞬时抖动后消失。
 * 无论对账结果如何，末尾自增 reconnectNonce，驱动任务历史列表重新拉取、丢弃幽灵行。
 *
 * #606 注意：此处不再 stopPoller（backstop 由模块加载常驻），仅做前端残影清理；
 * 真正的终态收敛交由 reconcileAgainstDb 在每次轮询 / 每次重连时完成。
 */
let healing = false;
export async function selfHealOnReconnect() {
  if (healing) return; // 防重入（重连风暴期间可能被多次触发）
  healing = true;
  try {
    const data = await getCrawlTasks(1, 20);
    const list: any[] = (data as any)?.data || [];
    const running = list.find((t: any) => t.status === 'running');
    if (running) {
      // 后端确有在跑任务 → 接管其进度（清空上一会话残影 + 启动对账轮询）
      setActiveTask(String(running.task_id ?? running.id));
    } else {
      // 无在跑任务（含后端重启丢失的内存态爬取）→ 清空所有陈旧进度残影
      const isCurrentTerminal = isTerminal(state.progress?.stage as any);
      setState({
        activeTaskId: null,
        crawlActive: false,
        isCrawling: false,
        brandProgress: {}, // 按爬取维度，后端重启 / 重连后必清
        // 仅当横幅处于「非终态（冻结的半截爬取）」时才清空：后端重启后该爬取已死，
        // 残留半截横幅会让人误以为「还在爬」；终态横幅属权威终态，重连不应抹掉。
        ...(isCurrentTerminal ? {} : { progress: null }),
      });
    }
  } catch {
    // 对账请求失败不阻塞：保留原状，下一轮重连再试
  } finally {
    healing = false;
    // 通知订阅者（任务历史列表）重新拉取，丢弃可能存在的幽灵行
    setState({ reconnectNonce: state.reconnectNonce + 1 });
  }
}

/* ===================== 爬后管线完成（pipeline:done）事件总线 ===================== */
/** 阶段5(#430)：爬取完成自动触发 analysis→report 后，后端广播 pipeline:done。
 *  本模块做全局转发总线，页面按需订阅，避免各自建 WS 连接（保持单连接纪律）。 */
let pipelineListeners = new Set<(payload: any) => void>();
export function onPipelineDone(cb: (payload: any) => void) {
  pipelineListeners.add(cb);
  return () => { pipelineListeners.delete(cb); };
}
export function notifyPipelineDone(payload: any) {
  for (const cb of pipelineListeners) {
    try { cb(payload); } catch (e) { console.error('[pipeline:done] listener error', e); }
  }
}

/* ===================== React 绑定 ===================== */
export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function getSnapshot() { return state; }

export function useCrawlProgress() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * 仅订阅 WS 连接状态（布尔）。用于 Layout 顶栏指示灯等只关心"是否连上"的场景，
 * 避免每次进度事件（爬取期间高频）都触发整页重渲染——否则会令虚拟化的 ProductTable
 * 在交互瞬间节点漂移（#322 flake 的诱因之一）。
 */
export function useCrawlConnected(): boolean {
  // 派生自 wsStatus，单一真相源（M1-A1：避免 isConnected 与 4 态状态机分叉）
  return useSyncExternalStore(
    subscribe,
    () => getSnapshot().wsStatus === 'connected',
    () => getSnapshot().wsStatus === 'connected',
  );
}

/** M1-A1/A2：订阅 WS 状态机（4 态），轻量（primitive），顶栏指示灯专用。 */
export function useWsStatus(): WsStatus {
  return useSyncExternalStore(
    subscribe,
    () => getSnapshot().wsStatus,
    () => getSnapshot().wsStatus,
  );
}

/** M1-A3：订阅最近一次失败详情（close code/reason/error），用于 tooltip 展示。 */
export function useWsError(): string |null {
  return useSyncExternalStore(
    subscribe,
    () => getSnapshot().wsError,
    () => getSnapshot().wsError,
  );
}

/** M1-A2：订阅已尝试的重连次数（reconnecting 时展示「第 N/MAX 次」）。 */
export function useWsAttempt(): number {
  return useSyncExternalStore(
    subscribe,
    () => getSnapshot().wsAttempt,
    () => getSnapshot().wsAttempt,
  );
}

/** 订阅 pipeline:done（在组件卸载时自动退订）。 */
export function usePipelineDone(cb: (payload: any) => void) {
  useEffect(() => onPipelineDone(cb), [cb]);
}

/** 唯一持有 useWebSocket 的钩子；仅由 Layout 根级常驻挂载一处以驱动进度摄入。 */
export function useCrawlProgressSocket() {
  // #601 收尾：记录「上一刻是否已连接」，仅在「未连接 → 已连接」上升沿触发自愈，
  // 避免状态机内部抖动（reconnecting→connecting）或重复 onStatusChange 触发多次对账。
  const wasConnectedRef = useRef(false);
  const { isConnected, reconnect } = useWebSocket({
    autoConnect: true,
    onProgress: ingestProgress,
    onAgentDone: ingestAgentDone,
    onPipelineDone: notifyPipelineDone,
    // M1-A1/A2/A3：捕获 WS 状态机详情，写入单例（wsStatus / wsError / isConnected）
    onStatusChange: (d) => {
      setState({
        wsStatus: d.status,
        isConnected: d.status === 'connected',
        wsError: d.lastError ?? null,
        wsAttempt: d.attempt ?? 0,
      });
      // #601 收尾：每次 WS 建立 / 重连成功后，与后端真实状态对账，清空陈旧残影
      // （上一爬取的「bluetti 异常 —」卡片、冻结的「在爬」横幅、以及任务历史幽灵行）。
      if (d.status === 'connected') {
        // #606：WS 连通即启动全局终态对账 backstop（REST 轮询），不再依赖 setActiveTask——
        // 历史 bug：若启动爬取时 setActiveTask 因 Vite HMR / API 返回结构差异等未调到，
        // poller 永不启动，banner 永久卡在 75% 1166/1333 之类的进度，后端任务早已 failed。
        // 此处无论 wasConnectedRef 是否首次连接，都 ensurePollerRunning()（已幂等）——
        // 这样 WS 一连上就立刻拉到真实终态，覆盖陈旧进度；同时不会与 setActiveTask 重复启动
        // （startPoller 内有 `if (pollerTimer) return`）。
        ensurePollerRunning();
        // #606：WS 重连 / 首次连通后立即对账一次（不等 2 秒首轮 interval），
        // 把 banner 从陈旧进度立刻翻到真实终态（failed/done/cancelled）。
        // 注意：reconcileAgainstDb 已**无条件信任 DB 最新任务**（去掉 activeTaskId 闸门），
        // 故即便前端 activeTaskId 与服务端 task_id 不一致，也能正确纠错。
        void reconcileAgainstDb();
        if (!wasConnectedRef.current) {
          wasConnectedRef.current = true;
          selfHealOnReconnect();
        }
      } else {
        wasConnectedRef.current = false;
      }
    },
  });
  return { isConnected, reconnect };
}

// #606：模块加载即常驻对账 backstop——横幅终态永远向 DB 收敛，
// 彻底杜绝「横幅卡死在陈旧进度、与 DB 任务行矛盾」的复发。
startPoller();
