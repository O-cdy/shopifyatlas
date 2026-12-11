/**
 * 竞品情报系统 - 后端服务入口
 *
 * 架构: Browser (React) ←─WebSocket──→ Express Server ──SDK query()──→ AI Agent
 */

import 'dotenv/config';
import http from 'http';
import { createApp } from './app.js';
import { assertProductionAuthConfig } from './middleware/auth.js';
import { setupWebSocket } from './websocket.js';
import { initializeDatabase, closeDb, getDb } from './database/db.js';
import { SnapshotService } from './services/snapshotService.js';
import { syncProxyEnvOnStartup } from './services/proxyProfiles.js';
import { startTaskWatchdog } from './services/taskWatchdog.js';
import { SiteDiscoverer } from './crawler/SiteDiscoverer.js';
import { runSiteHealthProbe } from './crawler/siteHealthProbe.js';
import { acquireServerLock, heartbeatServerLock, releaseServerLock } from './services/serverLock.js';
import * as cron from 'node-cron';

const PORT = parseInt(process.env.PORT || '3001', 10);

async function main(): Promise<void> {
  // 0. 生产安全断言（阶段1 P0 / fail-closed）：production 下鉴权未启用则拒绝启动，
  // 除非 AUTH_ALLOW_INSECURE=1 显式接受风险。开发环境无影响。
  assertProductionAuthConfig();

  // 0.5 启动同步出口代理环境：将生效代理 profile 镜像进 process.env.CRAWL_PROXY_URL，
  // 保证 crawler（只读 process.env）与 profile 系统（读 proxy_profiles.json）同一真相源，
  // 避免「配置显示已激活、爬虫却未走代理」导致浏览器直连被 Cloudflare 拦 → 0 产品。
  syncProxyEnvOnStartup();

  // 1. 初始化数据库
  console.log('[Server] 正在初始化数据库...');
  initializeDatabase();

  // P4（#636）：单一写者锁 —— 已存在活实例则拒绝启动，杜绝双写损坏 SQLite。
  if (!acquireServerLock()) {
    process.exit(1);
  }
  setInterval(heartbeatServerLock, 30_000).unref();
  console.log('[Server] 单一写者锁已获取 (PID ' + process.pid + ')');

  // D-3（阶段7 #432 / 4.3-#2）：服务启动即补写一次当日快照，避免全新库/首日用打开仪表盘无数据空窗。
  // 与 23:59 cron 共用 SnapshotService.writeDaily() 单源，幂等可重跑。
  try {
    const { date } = SnapshotService.writeDaily();
    console.log(`[Server] 启动快照已写入: ${date}`);
  } catch (e: any) {
    console.error('[Server] 启动快照写入失败:', e.message);
  }

  // N10: 启动回收僵尸爬取任务 —— 服务重启后，所有 status='running' 的任务
  // 必为孤儿（无任何活进程持有），必须重置为终态，否则任务历史会永久卡在"运行中"。
  try {
    const db = getDb();
    const zombie = db.prepare(
      `UPDATE crawl_tasks SET status='failed', error_message='服务重启，该爬取任务被中断回收', completed_at=datetime('now','localtime') WHERE status='running'`
    ).run();
    if (zombie.changes > 0) {
      console.log(`[Server] N10 已回收 ${zombie.changes} 个僵尸爬取任务 (running → failed)`);
    }
  } catch (e: any) {
    console.error('[Server] N10 僵尸任务回收失败:', e.message);
  }

  // N9: 每日自动快照（23:59 当地时间），使"较昨日/较上周"环比真实可用
  // D-3：写入收口到 SnapshotService.writeDaily()，与手动 POST /api/dashboard/snapshot 共用单源。
  const snapshotCron = cron.schedule('59 23 * * *', () => {
    try {
      const { date } = SnapshotService.writeDaily();
      console.log(`[N9] 每日快照已记录: ${date}`);
    } catch(e: any) {
      console.error('[N9] 快照自动写入失败:', e.message);
    }
  }, { scheduled: true });
  console.log('[Server] N9 每日快照定时任务已启动 (23:59)');

  // M1-C2：爬取任务看门狗 —— 每 60s 巡检 running 任务心跳，超时（>15min 无进度）自动翻 failed，
  // 根治「运行期卡死永久 running」导致任务历史与前端自愈卡死的问题（N10 仅回收重启孤儿）。
  startTaskWatchdog();

  // N/A（多区域支持）：站点自动发现 + 新开站预警
  // 默认关闭，避免服务启动即触发外网扫描造成意外流量；
  // 设置 ENABLE_SITE_DISCOVERY_CRON=1 开启，每周一 09:00 扫描全部品牌区域站点。
  if (process.env.ENABLE_SITE_DISCOVERY_CRON === '1') {
    cron.schedule('0 9 * * 1', async () => {
      try {
        const disc = new SiteDiscoverer();
        const results = await disc.discoverAll();
        const totalNew = results.reduce((n, r) => n + r.alerts.length, 0);
        console.log(`[SiteDiscoverer] 周扫描完成，新发现并预警 ${totalNew} 个站点`);
      } catch (e: any) {
        console.error('[SiteDiscoverer] 周扫描失败:', e.message);
      }
    }, { scheduled: true });
    console.log('[Server] 站点自动发现定时任务已启动 (每周一 09:00, env ENABLE_SITE_DISCOVERY_CRON=1)');
  }

  // 2. 创建 Express 应用
  const app = createApp();

  // 生产安全（P0-2 / R-总-2）已升级为启动早期的 assertProductionAuthConfig()
  // fail-closed 断言（见 main() 第 0 步），此处不再重复告警。

  // 3. 创建 HTTP 服务器 (同时支持HTTP和WebSocket)
  const server = http.createServer(app);

  // 4. 设置 WebSocket
  console.log('[Server] 正在启动 WebSocket 服务...');
  setupWebSocket(server);

  // P1（#634）：每日站点健康探针（03:17 本地时间）——仅标记 health_status，不自动停用。
  // 默认开启：死链信号供 resolveSite 排最后，避免「is_primary 死链被选中 → 整品牌 0 产品」。
  cron.schedule('17 3 * * *', async () => {
    try {
      const r = await runSiteHealthProbe();
      console.log(`[SiteHealth] 探针完成：检查 ${r.checked} / 健康 ${r.ok} / 死链 ${r.dead} / 未知 ${r.unknown}`);
    } catch (e: any) {
      console.error('[SiteHealth] 探针失败:', e.message);
    }
  }, { scheduled: true });
  console.log('[Server] P1 站点健康探针定时任务已启动 (每日 03:17)');

  // P1（#634）：启动即补跑一次探针（fire-and-forget，不阻塞启动），使死链排序在首启即可生效，
  // 不必等到 03:17 首次 cron。失败仅记日志，不影响启动。死亡站点会被标记 dead 并排至 resolveSite 末位，
  // 根治「is_primary 死链被选中 → 整品牌 0 产品」。
  runSiteHealthProbe()
    .then((r) => {
      console.log(`[SiteHealth] 启动探针完成：检查 ${r.checked} / 健康 ${r.ok} / 死链 ${r.dead} / 未知 ${r.unknown}`);
    })
    .catch((e) => {
      console.error('[SiteHealth] 启动探针失败:', e?.message ?? e);
    });

  // 5. 启动监听
  // P4（#636）：端口占用守卫 —— EADDRINUSE 时拒绝启动第二个实例（单一写者），给出清晰提示。
  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`[Server] 端口 ${PORT} 已被占用，拒绝启动第二个实例（单一写者约束）。请先停止占用该端口的进程。`);
      process.exit(1);
    }
    console.error('[Server] 监听失败:', err.message);
    process.exit(1);
  });
  server.listen(PORT, () => {
    console.log('========================================');
    console.log(`  竞品情报系统 - 后端服务已启动`);
    console.log(`  API地址: http://localhost:${PORT}`);
    console.log(`  WebSocket: ws://localhost:${PORT}/ws`);
    console.log('========================================');
  });

  // 优雅关闭
  process.on('SIGTERM', gracefulShutdown);
  process.on('SIGINT', gracefulShutdown);
}

function gracefulShutdown(signal: string): void {
  console.log(`\n[Server] 收到 ${signal} 信号，正在优雅关闭...`);
  releaseServerLock();
  closeDb();
  process.exit(0);
}

main().catch(error => {
  console.error('[Server] 启动失败:', error);
  process.exit(1);
});
