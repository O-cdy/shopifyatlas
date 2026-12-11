/**
 * 单元测试：crawlProgressStore（A1 修复验证）
 *
 * 验证「新爬取任务激活时清空上一任务残留进度」——Issue A 根因①的修复。
 * 此前 wsProgress 为跨爬取持久单例，setActiveTask / setCrawlActive(true) 不清空
 * progress / brandProgress / isCrawling，导致上一任务 cancelled 横幅残留在单例上、
 * 盖上新任务（状态条 / 任务行不一致）。
 *
 * 无真实网络依赖：mock ../services/api.getCrawlTasks，并在 afterEach 停掉单一对账
 * 轮询，避免测试进程因未关闭的 setInterval 挂起。
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  setActiveTask,
  setCrawlActive,
  ingestProgress,
  ingestAgentDone,
  getSnapshot,
  reconcileOnce,
  reconcileAgainstDb,
  ensurePollerRunning,
} from '../store/crawlProgressStore';

/** 测试间状态隔离：彻底重置单例，避免「上一测试残留 progress/brandProgress」污染下一测试。
 *  注：仅 setCrawlActive(false) 不够——它只清 crawlActive + 停轮询，不清 progress/brandProgress，
 *  会导致 #605+(权威终态守卫)测试边界场景残留旧状态。 */
function resetStore() {
  setActiveTask(null);
  setCrawlActive(false);
}

vi.mock('../services/api', () => ({
  getCrawlTasks: vi.fn().mockResolvedValue({ data: [] }),
}));

import { getCrawlTasks } from '../services/api';

describe('crawlProgressStore A1：新任务激活清空残留进度', () => {
  afterEach(() => {
    resetStore();
  });

  it('setActiveTask 激活新任务时清空 progress / brandProgress / isCrawling（覆盖上一任务终态残留）', () => {
    // 模拟上一任务（任务 16）残留：Anker 品牌 done + system cancelled 横幅
    ingestProgress({
      brand: 'Anker Solix', stage: 'done', progress: 100,
      productsCompleted: 27, productsTotal: 27, message: '已落库',
    } as any);
    ingestProgress({
      brand: 'system', stage: 'cancelled', progress: 0,
      productsCompleted: 0, productsTotal: 0, message: '爬取已取消',
    } as any);

    expect(getSnapshot().progress?.stage).toBe('cancelled');
    expect(getSnapshot().brandProgress['Anker Solix']).toBeTruthy();

    // 激活新任务（任务 17）
    setActiveTask('task-17');

    expect(getSnapshot().activeTaskId).toBe('task-17');
    expect(getSnapshot().crawlActive).toBe(true);
    expect(getSnapshot().progress).toBeNull();
    expect(getSnapshot().brandProgress).toEqual({});
    expect(getSnapshot().isCrawling).toBe(false);
  });

  it('setCrawlActive(true) 同样清空残留进度状态（非终态 → 按 A1 行为清空）', () => {
    // M1-D1 修复后：setCrawlActive(true) 在「非终态」时仍按 A1 行为清空；
    // 「终态」保留见下方 M1-D1 描述块。
    ingestProgress({
      brand: 'system', stage: 'crawling', progress: 30,
      productsCompleted: 0, productsTotal: 0, message: 'crawling',
    } as any);
    expect(getSnapshot().progress).not.toBeNull();

    setCrawlActive(true);

    expect(getSnapshot().crawlActive).toBe(true);
    expect(getSnapshot().progress).toBeNull();
    expect(getSnapshot().brandProgress).toEqual({});
    expect(getSnapshot().isCrawling).toBe(false);
  });

  it('setCrawlActive(false) 保留终态横幅、仅停止轮询（幂等收尾，不清空残留）', () => {
    ingestProgress({
      brand: 'system', stage: 'done', progress: 100,
      productsCompleted: 3, productsTotal: 3, message: '完成',
    } as any);
    setCrawlActive(false);
    // 终态横幅保留，仅停止轮询 / 标记非活跃
    expect(getSnapshot().crawlActive).toBe(false);
    expect(getSnapshot().progress?.stage).toBe('done');
  });
});

/**
 * #539（修复「瞬间显示取消」）：进度横幅防串台守卫。
 * 仅当无激活任务、或事件归属当前激活任务时才摄入；否则（并行/陈旧爬取回灌的
 * 终态事件）丢弃，避免覆盖真实 running 任务横幅。单一对账轮询(poller)事件不带
 * taskId，须放行。
 */
describe('crawlProgressStore #539：ingestProgress 仅摄入归属当前激活任务的进度', () => {
  afterEach(() => {
    resetStore();
  });

  it('有激活任务时，丢弃 taskId 不匹配的终态事件（防「续跑失败」串台覆盖 running 横幅）', () => {
    setActiveTask('task-21'); // 当前真实 running 任务
    expect(getSnapshot().progress).toBeNull();

    // 模拟「续跑」(task-99) 网络失败，经 WS 回灌 cancelled 终态事件
    ingestProgress({
      taskId: 'task-99', brand: 'system', stage: 'cancelled', progress: 0,
      productsCompleted: 0, productsTotal: 0, message: '爬取已取消',
    } as any);

    // 关键断言：横幅不应被 task-99 的 cancelled 覆盖，仍保持 null（running 状态）
    expect(getSnapshot().progress).toBeNull();
    expect(getSnapshot().brandProgress).toEqual({});
  });

  it('有激活任务时，摄入 taskId 匹配的进度事件', () => {
    setActiveTask('task-21');

    ingestProgress({
      taskId: 'task-21', brand: 'Bluetti', stage: 'init', progress: 5,
      productsCompleted: 0, productsTotal: 100, message: '初始化',
    } as any);

    expect(getSnapshot().progress?.stage).toBe('init');
    expect(getSnapshot().progress?.taskId).toBe('task-21');
    expect(getSnapshot().brandProgress['Bluetti']).toBeTruthy();
  });

  it('单一对账轮询事件（不带 taskId）仍被摄入，不因激活任务而丢失', () => {
    setActiveTask('task-21');

    // 不带 taskId 的补丁事件（模拟 poller 对账）应被放行
    ingestProgress({
      brand: 'system', stage: 'done', progress: 100,
      productsCompleted: 12, productsTotal: 12, message: '爬取完成',
    } as any);

    expect(getSnapshot().progress?.stage).toBe('done');
  });
});

/**
 * M1-D1：终态权威性守卫。
 * 修复「横幅=已取消 / 任务行=运行中 / DB=failed」三方不一致。
 *
 * 场景还原（用户截图 bug）：
 *   1. 任务 T1 启动 → 实际失败（0 产品）→ complete() 写 DB='failed'
 *      → agent:done 广播 status='failed' → store 写入 stage='error' dbConfirmed=true。
 *   2. 用户在任务完成后又点了「停止」→ manager.abort() 在已完成的 manager 上
 *      仍发出 stage='cancelled' WS 事件。
 *   3. 此前该 cancelled 事件会覆盖 store 的 stage='error'，导致横幅与 DB 不一致。
 *
 * 修复点：
 *   - ingestAgentDone 现在使用 status 写入真实终态（标 dbConfirmed=true）。
 *   - ingestProgress 守卫：若当前 store.progress 已有终态（dbConfirmed=true），
 *     新事件是终态但 stage 不同且带 taskId（WS 实时），则阻断覆盖。
 *   - setCrawlActive(true) 不清空终态（避免 handleCancelCrawl 场景下覆盖真实终态）。
 */
describe('crawlProgressStore M1-D1：终态权威性守卫（agent:done 写库 + WS 阻断）', () => {
  afterEach(() => {
    resetStore();
  });

  it('agent:done(failed) 写入 stage=error + dbConfirmed=true（不再忽略 _status）', () => {
    setActiveTask('T1');
    // 模拟 manager 成功路径先发 'done'（0 产品）
    ingestProgress({
      taskId: 'T1', brand: 'system', stage: 'done', progress: 100,
      productsCompleted: 0, productsTotal: 0, message: '全部完成',
      timestamp: new Date().toISOString(),
    } as any);
    expect(getSnapshot().progress?.stage).toBe('done');

    // agent:done 到达，status='failed'（DB 真实终态）
    ingestAgentDone('T1', 'failed');

    const s = getSnapshot();
    expect(s.progress?.stage).toBe('error');
    expect(s.progress?.dbConfirmed).toBe(true);
    expect(s.progress?.message).toBe('爬取失败');
    expect(s.isCrawling).toBe(false);
    expect(s.crawlActive).toBe(false);
  });

  it('用户原 bug 复现：agent:done(failed) 后 abort() 的 cancelled 事件被守卫阻断', () => {
    setActiveTask('T1');
    // 任务失败：DB='failed' → agent:done 写入 store
    ingestAgentDone('T1', 'failed');
    expect(getSnapshot().progress?.stage).toBe('error');

    // 用户后点「停止」→ manager.abort() 发出 stage='cancelled'（带 taskId）
    ingestProgress({
      taskId: 'T1', brand: 'system', stage: 'cancelled', progress: 0,
      productsCompleted: 0, productsTotal: 0,
      message: '用户取消爬取任务', timestamp: new Date().toISOString(),
    } as any);

    // 关键断言：cancelled 不应覆盖 failed（DB 真实终态）
    const s = getSnapshot();
    expect(s.progress?.stage).toBe('error');
    expect(s.progress?.message).toBe('爬取失败');
    expect(s.progress?.dbConfirmed).toBe(true);
  });

  it('poller 写入（dbConfirmed=true）后，WS cancelled 同样被守卫阻断', () => {
    setActiveTask('T1');
    // 模拟 poller 写入（无 taskId，标 dbConfirmed=true）
    ingestProgress({
      brand: 'system', stage: 'error', progress: 100,
      productsCompleted: 0, productsTotal: 0,
      message: '爬取异常', dbConfirmed: true,
    } as any);
    expect(getSnapshot().progress?.stage).toBe('error');

    // WS cancelled 事件被阻断
    ingestProgress({
      taskId: 'T1', brand: 'system', stage: 'cancelled', progress: 0,
      productsCompleted: 0, productsTotal: 0,
      message: '用户取消', timestamp: new Date().toISOString(),
    } as any);

    expect(getSnapshot().progress?.stage).toBe('error');
  });

  it('同 stage 终态事件幂等放行（agent:done(failed) 重复到达不破坏状态）', () => {
    setActiveTask('T1');
    ingestAgentDone('T1', 'failed');
    expect(getSnapshot().progress?.stage).toBe('error');

    ingestAgentDone('T1', 'failed');
    expect(getSnapshot().progress?.stage).toBe('error');
    expect(getSnapshot().progress?.dbConfirmed).toBe(true);
  });

  it('非终态 progress 仍正常被新事件覆盖（守卫不阻塞正常运行态切换）', () => {
    setActiveTask('T1');
    ingestProgress({
      taskId: 'T1', brand: 'Bluetti', stage: 'init', progress: 5,
      productsCompleted: 0, productsTotal: 100, message: 'init',
      timestamp: new Date().toISOString(),
    } as any);
    expect(getSnapshot().progress?.stage).toBe('init');

    ingestProgress({
      taskId: 'T1', brand: 'Bluetti', stage: 'crawling', progress: 30,
      productsCompleted: 5, productsTotal: 100, message: 'crawling',
      timestamp: new Date().toISOString(),
    } as any);
    expect(getSnapshot().progress?.stage).toBe('crawling');
  });

  it('setCrawlActive(true) 不清空终态 progress（避免 handleCancelCrawl 覆盖真实 failed）', () => {
    setActiveTask('T1');
    ingestAgentDone('T1', 'failed');
    expect(getSnapshot().progress?.stage).toBe('error');

    // 模拟 handleCancelCrawl 调用 setCrawlActive(true)
    setCrawlActive(true);

    const s = getSnapshot();
    expect(s.crawlActive).toBe(true);
    // 关键断言：终态 progress 应被保留（不被清空后遭后续 WS 覆盖）
    expect(s.progress?.stage).toBe('error');
    expect(s.progress?.dbConfirmed).toBe(true);
  });

  it('M1-D2：setCrawlActive(true) 无条件清空 brandProgress（防止上轮品牌残留进新轮）', () => {
    // 上一轮：bluetti + anker 都进过 brandProgress（先有真实 brand 事件）
    setActiveTask('T-prev');
    ingestProgress({
      taskId: 'T-prev', brand: 'Bluetti', stage: 'crawling', progress: 50,
      productsCompleted: 5, productsTotal: 10, message: '爬取中',
    } as any);
    ingestProgress({
      taskId: 'T-prev', brand: 'Anker Solix', stage: 'init', progress: 0,
      productsCompleted: 0, productsTotal: 10, message: '初始化',
    } as any);
    expect(Object.keys(getSnapshot().brandProgress).sort()).toEqual(['Anker Solix', 'Bluetti']);

    // 上一轮结束（failed 终态）
    ingestAgentDone('T-prev', 'failed');
    expect(getSnapshot().progress?.stage).toBe('error');

    // 新一轮：setActiveTask 已经会清空 brandProgress（上一轮兜底）
    // 模拟「仅 setCrawlActive(true) 路径」（如 handleCancelCrawl / 重启 poller）
    setCrawlActive(true);

    const s = getSnapshot();
    // 关键断言：brandProgress 必须无条件清空（不能保留上一轮的 bluetti/anker）
    expect(s.brandProgress).toEqual({});
    // state.progress（横幅）按 M1-D1 终态保留语义保留
    expect(s.progress?.stage).toBe('error');
  });

  it('M1-D2：新爬取仅添加真实 brand（验证 brandProgress 清空后只留新轮品牌）', () => {
    // 上一轮：bluetti 已入 brandProgress
    setActiveTask('T-prev');
    ingestProgress({
      taskId: 'T-prev', brand: 'Bluetti', stage: 'crawling', progress: 30,
      productsCompleted: 3, productsTotal: 10, message: '爬取中',
    } as any);
    ingestAgentDone('T-prev', 'completed');
    expect(getSnapshot().brandProgress['Bluetti']).toBeTruthy();

    // 新一轮只爬 anker
    setCrawlActive(true); // 模拟中途激活（不经过 setActiveTask）
    ingestProgress({
      brand: 'Anker Solix', stage: 'crawling', progress: 10,
      productsCompleted: 1, productsTotal: 20, message: '爬取中',
    } as any);

    const s = getSnapshot();
    // 关键断言：只有 anker，bluetti 不残留
    expect(Object.keys(s.brandProgress)).toEqual(['Anker Solix']);
    expect(s.brandProgress['Bluetti']).toBeUndefined();
  });

  it('setCrawlActive(true) 在非终态时仍按 A1 行为清空（不影响原有清空逻辑）', () => {
    setActiveTask('T1');
    ingestProgress({
      taskId: 'T1', brand: 'system', stage: 'crawling', progress: 30,
      productsCompleted: 0, productsTotal: 0, message: 'crawling',
      timestamp: new Date().toISOString(),
    } as any);
    expect(getSnapshot().progress).not.toBeNull();

    setCrawlActive(true);

    expect(getSnapshot().crawlActive).toBe(true);
    expect(getSnapshot().progress).toBeNull();
  });
});

/**
 * system 事件不污染 brandProgress。
 * 修复前：`brandProgress[data.brand || 'system']` 会把 poller/整体消息聚合成 'system' 行，
 * 让 CrawlProgress 渲染出「system 等待中」幽灵行。
 * 修复后：brandProgress 仅接收真实 brand（truthy 且非 'system'）事件；
 * system 级事件仍写入 state.progress（用于横幅摘要），但不进 brandProgress。
 */
describe('crawlProgressStore：system 事件不污染 brandProgress', () => {
  afterEach(() => {
    resetStore();
  });

  it('brand=system 事件不写入 brandProgress（仅写入 state.progress 用于横幅）', () => {
    setActiveTask('T1');
    ingestProgress({
      taskId: 'T1', brand: 'system', stage: 'crawling', progress: 5,
      productsCompleted: 0, productsTotal: 0, message: '扫描产品链接中…',
    } as any);

    expect(getSnapshot().progress?.brand).toBe('system');
    expect(getSnapshot().progress?.message).toBe('扫描产品链接中…');
    expect(getSnapshot().brandProgress).toEqual({});
    expect(getSnapshot().brandProgress['system']).toBeUndefined();
  });

  it('brand=undefined 事件也不写入 brandProgress', () => {
    setActiveTask('T1');
    ingestProgress({
      taskId: 'T1', stage: 'crawling', progress: 5,
      productsCompleted: 0, productsTotal: 0, message: '整体进度',
    } as any);

    expect(getSnapshot().brandProgress).toEqual({});
  });

  it('真实 brand 事件正常写入 brandProgress（并行回归保护）', () => {
    setActiveTask('T1');
    ingestProgress({
      taskId: 'T1', brand: 'Anker Solix', stage: 'crawling', progress: 50,
      productsCompleted: 5, productsTotal: 10, message: '爬取中',
    } as any);

    expect(getSnapshot().brandProgress['Anker Solix']).toBeTruthy();
    expect(getSnapshot().brandProgress['Anker Solix'].progress).toBe(50);
  });

  it('先 system 消息后真实 brand：brandProgress 只含真实 brand，system 横幅独立保留', () => {
    setActiveTask('T1');
    // 整体启动消息（system）
    ingestProgress({
      taskId: 'T1', brand: 'system', stage: 'init', progress: 0,
      productsCompleted: 0, productsTotal: 0, message: '启动中',
    } as any);
    // 真实 anker 进度
    ingestProgress({
      taskId: 'T1', brand: 'Anker Solix', stage: 'crawling', progress: 30,
      productsCompleted: 3, productsTotal: 10, message: '爬取中',
    } as any);
    // 又一条 system 消息（poller 对账或整体更新）
    ingestProgress({
      brand: 'system', stage: 'crawling', progress: 30,
      productsCompleted: 3, productsTotal: 10, message: '整体进度',
    } as any);

    expect(getSnapshot().brandProgress).toEqual({
      'Anker Solix': expect.objectContaining({ progress: 30 }),
    });
    expect(getSnapshot().brandProgress['system']).toBeUndefined();
    // 横幅反映最后一条 system 消息
    expect(getSnapshot().progress?.brand).toBe('system');
  });

  it('poller 写入的 system 终态（dbConfirmed=true）也不进 brandProgress', () => {
    setActiveTask('T1');
    ingestProgress({
      brand: 'system', stage: 'error', progress: 100,
      productsCompleted: 0, productsTotal: 0,
      message: '爬取失败', dbConfirmed: true,
    } as any);

    expect(getSnapshot().brandProgress).toEqual({});
    expect(getSnapshot().progress?.stage).toBe('error');
  });
});

/**
 * #605 回归：WS agent:done 丢失 / 对账轮询未启动 → banner 卡在陈旧 running（如 75%/1166-1333）
 * 的根治保证。验证「REST 对账（reconcileOnce）必须把 banner 翻到 DB 真实终态」，
 * 使「进度条还在跑 / 下边已 failed」这类三方不一致无法静默复发。
 */
describe('crawlProgressStore #605 回归：WS 终态丢失后 REST 对账翻 banner', () => {
  afterEach(() => {
    resetStore(); // 彻底清 progress / brandProgress，避免 #605+(权威守卫)测试间状态污染
    vi.clearAllMocks();
    (getCrawlTasks as any).mockResolvedValue({ data: [] });
  });

  it('reconcileOnce 覆盖陈旧 running 横幅（复现截图 75%/1166-1333 → failed）', async () => {
    // 模拟 WS 实时进度停在 75%（agent:done 已丢失，横幅冻结）
    ingestProgress({
      brand: 'system', stage: 'crawling', progress: 75,
      productsCompleted: 1166, productsTotal: 1333,
      message: '正在处理 anker [US]',
    } as any);
    expect(getSnapshot().progress?.stage).toBe('crawling');

    // DB 真相：该任务已 failed（单品牌 Anker Solix）
    (getCrawlTasks as any).mockResolvedValue({
      data: [{
        task_id: 'crawl-x', status: 'failed', brands: '["Anker Solix"]',
        total_products: 0, error_message: '所有目标品牌均发现 0 产品（Anker Solix）',
      }],
    });

    await reconcileOnce();

    const s = getSnapshot();
    expect(s.progress?.stage).toBe('error'); // 覆盖 75% running
    expect(s.progress?.dbConfirmed).toBe(true);
    expect(s.progress?.message).toContain('所有目标品牌均发现 0 产品');
    expect(s.crawlActive).toBe(false); // banner 收尾，不再 active
  });

  it('reconcileOnce：无激活任务时按「最新任务」对账（bug 场景 activeTaskId 为空）', async () => {
    // 不调用 setActiveTask（模拟 handleStartCrawl 取不到 taskId 的分支）
    (getCrawlTasks as any).mockResolvedValue({
      data: [{
        task_id: 'crawl-x', status: 'failed', brands: '["Anker Solix"]',
        total_products: 0, error_message: '爬取超时',
      }],
    });
    await reconcileOnce();
    expect(getSnapshot().progress?.stage).toBe('error');
  });

  it('reconcileOnce：DB 任务 running → 不动横幅（不误清正在进行的爬取）', async () => {
    (getCrawlTasks as any).mockResolvedValue({
      data: [{ task_id: 'crawl-x', status: 'running', total_products: 0 }],
    });
    await reconcileOnce();
    const s = getSnapshot();
    // running 不应被写入终态；横幅保持调用前状态（null）
    const isTerminal = (st?: string) => !!st && ['done', 'error', 'cancelled'].includes(st);
    expect(isTerminal(s.progress?.stage)).toBe(false);
    expect(s.crawlActive).toBe(false);
  });

  it('ensurePollerRunning 幂等：重复调用不抛错、不产生多轮询', () => {
    expect(() => { ensurePollerRunning(); ensurePollerRunning(); }).not.toThrow();
    setCrawlActive(false); // cleanup
  });
});

/**
 * #606 根因级回归（DB 为横幅终态唯一权威）：
 * 旧模型 reconcileOnce / poller 内有一道闸门
 *   `if (state.activeTaskId && task.task_id !== state.activeTaskId) return;`
 * 一旦前端 activeTaskId 与服务端 task_id 不一致（API 结构差异 / Vite HMR 错位 /
 * setActiveTask 未调到），DB 对账便静默 no-op，横幅永久卡在 WS 陈旧进度，
 * 而任务行已是 failed —— 这正是用户反复遇到的「上边解析中 / 下边已失败」病根。
 *
 * 本组用例固化：① 即便 activeTaskId 与 DB 不一致，reconcile 仍纠正横幅；
 * ② DB 权威可覆盖即便 agent:done 误报的乐观终态。
 */
describe('crawlProgressStore #606 根因级：DB 为横幅唯一权威（去 activeTaskId 闸门）', () => {
  afterEach(() => {
    resetStore();
    vi.clearAllMocks();
    (getCrawlTasks as any).mockResolvedValue({ data: [] });
  });

  it('activeTaskId 与 DB task_id 不一致时，reconcile 仍把横幅翻到 DB 真实终态（核心回归）', async () => {
    // 复现病根：前端 activeTaskId 是旧任务 T-old（API 结构差异 / HMR 错位导致），
    // 但 DB 最新任务 T-new 已 failed。
    setActiveTask('T-old');
    ingestProgress({
      taskId: 'T-old', brand: 'system', stage: 'crawling', progress: 50,
      productsCompleted: 580, productsTotal: 1333, message: '正在处理 anker [US]',
    } as any);
    expect(getSnapshot().progress?.stage).toBe('crawling'); // 陈旧横幅冻结

    // DB 真相：最新任务 T-new 已 failed（Anker Solix 0 产品）
    (getCrawlTasks as any).mockResolvedValue({
      data: [{
        task_id: 'T-new', status: 'failed', brands: '["Anker Solix"]',
        total_products: 0, error_message: '所有目标品牌均发现 0 产品（Anker Solix）',
      }],
    });

    await reconcileAgainstDb();

    const s = getSnapshot();
    // ★ 关键断言：旧代码因闸门 `activeTaskId(T-old) !== T-new` 会直接 return，
    //   横幅永久卡在 crawling；新代码无条件信任 DB，翻到 error。
    expect(s.progress?.stage).toBe('error');
    expect(s.progress?.dbConfirmed).toBe(true);
    expect(s.progress?.message).toContain('所有目标品牌均发现 0 产品');
    expect(s.crawlActive).toBe(false);
    // 且 activeTaskId 已同步到 DB 最新任务（供 WS 后续事件归属对齐）
    expect(s.activeTaskId).toBe('T-new');
  });

  it('DB 权威覆盖 agent:done 的乐观终态（agent:done=completed 但 DB=failed → 收口为 error）', async () => {
    setActiveTask('T1');
    (getCrawlTasks as any).mockResolvedValue({
      data: [{ task_id: 'T1', status: 'failed', total_products: 0, error_message: 'DB 真实失败' }],
    });

    // 服务端极罕见竞态：agent:done 误报 completed
    ingestAgentDone('T1', 'completed');
    expect(getSnapshot().progress?.stage).toBe('done'); // 乐观写入（即时反馈）

    // DB 对账兜底：强制收口到 DB 真实 failed（不受 agent:done 乐观态绑架）
    await reconcileAgainstDb();
    const s = getSnapshot();
    expect(s.progress?.stage).toBe('error');
    expect(s.progress?.dbConfirmed).toBe(true);
  });

  it('DB 任务 running 时不会误把横幅翻成终态（仅同步 activeTaskId，不碰数字）', async () => {
    setActiveTask('T-old');
    ingestProgress({
      taskId: 'T-old', brand: 'Anker Solix', stage: 'crawling', progress: 40,
      productsCompleted: 400, productsTotal: 1000, message: '爬取中',
    } as any);

    (getCrawlTasks as any).mockResolvedValue({
      data: [{ task_id: 'T-new', status: 'running', total_products: 0 }],
    });
    await reconcileAgainstDb();

    const s = getSnapshot();
    const isTerminal = (st?: string) => !!st && ['done', 'error', 'cancelled'].includes(st);
    expect(isTerminal(s.progress?.stage)).toBe(false); // 横幅仍为 running 态
    expect(s.progress?.stage).toBe('crawling'); // 未被误改
    expect(s.activeTaskId).toBe('T-new'); // 已同步，供 WS 后续对齐
  });
});

/**
 * #605+(第二层收尾)：权威终态不可被非终态覆盖守卫。
 *
 * 设计层面真正缺失的不变量：一旦 store.progress.stage 是终态（done/error/cancelled，
 * 来自 reconcileOnce / agent:done / 前序 ingestProgress），任何后续 in-flight
 * 非终态 progress 事件都必须被阻断写入 ——
 *   · 不依赖 taskId（即便 taskId 精确归属也阻断）；
 *   · 不依赖 dbConfirmed（即便新事件带 dbConfirmed 也阻断非终态覆盖）；
 *   · 不依赖 data.brand。
 *
 * 触发场景（用户 8/25 10:01 截图）：
 *   · backend agent:done 写 DB='failed' 时 WS 因 ECONNABORTED 抖动丢失 → store 停留在最后一条
 *     in-flight progress=100 stage='persist' brand='Anker Solix' 的事件上（绿底蓝面板）；
 *   · poller/reconcileOnce 已把 banner 翻到 stage='error'（红 ✗ 终态），
 *   · 但**任意一条**后续 WS progress:update（带 taskId、stage='parsing'/persist/crawling 等
 *     非终态）会反向把 banner 翻回「正在解析」绿色面板 + 暂停按钮亮 + 用户再次误判。
 *
 * 重置路径（仅以下三条能再写非终态）：
 *   · setActiveTask(新 taskId)        → 新一轮爬取开始
 *   · setCrawlActive(true)            → 同上
 *   · selfHealOnReconnect 找到 running → setActiveTask 接管
 */
describe('crawlProgressStore #605+：权威终态不可被非终态覆盖（防 WS 抖动后 in-flight 覆盖真实失败）', () => {
  afterEach(() => {
    resetStore();
  });

  it('终态 error 已写入后，in-flight parsing 事件被守卫阻断（不依赖 taskId）', () => {
    setActiveTask('T1');
    // poller 写入 DB 真实终态（无 taskId）
    ingestProgress({
      brand: 'system', stage: 'error', progress: 100,
      productsCompleted: 0, productsTotal: 0,
      message: '所有目标品牌均发现 0 产品', dbConfirmed: true,
    } as any);
    expect(getSnapshot().progress?.stage).toBe('error');

    // 后续 in-flight WS progress 事件（带 taskId，stage=非终态）应被阻断
    ingestProgress({
      taskId: 'T1', brand: 'Anker Solix', stage: 'parsing', progress: 80,
      productsCompleted: 1000, productsTotal: 1333, message: '正在解析',
      timestamp: new Date().toISOString(),
    } as any);

    // 关键断言：banner 保持红底 error 终态，没被反向翻回蓝底「正在解析」
    expect(getSnapshot().progress?.stage).toBe('error');
    expect(getSnapshot().progress?.message).toContain('所有目标品牌均发现 0 产品');
    expect(getSnapshot().crawlActive).toBe(false);
  });

  it('终态 cancelled 已写入后，persist/progress=100 in-flight 事件被阻断（用户截图同款）', () => {
    setActiveTask('T1');
    // DB 真实失败（agent:done 写入 stage=error）
    ingestAgentDone('T1', 'failed');
    expect(getSnapshot().progress?.stage).toBe('error');

    // 复现用户 8/25 截图：crawler 残余推送 stage='persist' progress=100 in-flight 事件
    ingestProgress({
      taskId: 'T1', brand: 'Anker Solix', stage: 'persist', progress: 100,
      productsCompleted: 1333, productsTotal: 1333,
      message: '完成 1333/1333 个产品', region: 'US',
      timestamp: new Date().toISOString(),
    } as any);

    // 关键断言：横幅（progress / crawlActive）权威终态不被覆盖：
    //   · progress.stage 仍为 'error'
    //   · progress.message 仍为「爬取失败」（不是「完成 1333/1333 个产品」）
    //   · crawlActive=false（暂停按钮关闭，绝不会让用户再点暂停去取消已死任务）
    const s = getSnapshot();
    expect(s.progress?.stage).toBe('error');
    expect(s.progress?.message).toBe('爬取失败');
    expect(s.crawlActive).toBe(false);
    // 注：brandProgress 是与横幅正交的细节视图——CrawlProgress 终态分支不渲染品牌卡片，
    //    允许 brandProgress 继续被 in-flight events 更新；下次打开新爬取时由 setActiveTask(
    //    新id) 或 setCrawlActive(true) 强制清空。
  });

  it('终态已写入后，相同终态再次摄入是幂等的（poller 重复对账不破坏状态）', () => {
    setActiveTask('T1');
    ingestAgentDone('T1', 'failed');
    expect(getSnapshot().progress?.stage).toBe('error');

    // poller 又一次写入同终态（无 taskId / dbConfirmed=true）
    ingestProgress({
      brand: 'system', stage: 'error', progress: 100,
      productsCompleted: 0, productsTotal: 0,
      message: '所有目标品牌均发现 0 产品', dbConfirmed: true,
    } as any);

    expect(getSnapshot().progress?.stage).toBe('error');
    expect(getSnapshot().crawlActive).toBe(false);
  });

  it('setActiveTask(新 id) 重置终态后可重新摄入非终态（新轮爬取不卡死）', () => {
    // 老任务 failed 终态
    setActiveTask('T-old');
    ingestAgentDone('T-old', 'failed');
    expect(getSnapshot().progress?.stage).toBe('error');

    // 新一轮：setActiveTask 必须清空陈旧终态
    setActiveTask('T-new');
    expect(getSnapshot().progress).toBeNull();

    // 新 taskId 的非终态事件可正常摄入
    ingestProgress({
      taskId: 'T-new', brand: 'Anker Solix', stage: 'crawling', progress: 10,
      productsCompleted: 1, productsTotal: 100, message: '开始',
      timestamp: new Date().toISOString(),
    } as any);

    expect(getSnapshot().progress?.stage).toBe('crawling');
    expect(getSnapshot().brandProgress['Anker Solix']).toBeTruthy();
  });

  it('setCrawlActive(true) 在「终态已写入」时不清 progress，仅在非终态时清（保持 M1-D1 语义）', () => {
    setActiveTask('T1');
    ingestAgentDone('T1', 'failed');
    expect(getSnapshot().progress?.stage).toBe('error');

    // handleCancelCrawl 路径：setCrawlActive(true) 不能清掉真实 failed
    setCrawlActive(true);
    expect(getSnapshot().progress?.stage).toBe('error');
    expect(getSnapshot().crawlActive).toBe(true);

    // 但 brandProgress 是按爬取维度（必须无条件清空，避免上轮品牌混入新轮）
    expect(getSnapshot().brandProgress).toEqual({});
  });
});
