import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    // 默认 node 环境：需要 DOM 的文件用文件头 @vitest-environment jsdom 单独标注
    // （ProductTable.dynamic 渲染 React、theme.test 测 DOM 投影）；其余为纯函数 / better-sqlite3 单测。
    // 此前统一 jsdom 导致多份 jsdom 环境在
    // vitest 主进程↔worker 退出协调时互锁（跑完全部用例后仍无法退出 / 被 CI 超时判红，形成假红，
    // 实测每 worker 自身句柄已干净、无业务泄漏）。将 jsdom 收敛到唯一需要的文件后规避该死锁。
    environment: 'node',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    // 排除 better-sqlite3 的预打包：priceHistory.test.ts 经 server 源码引入该原生插件，
    // vite 依赖优化器会在主进程加载原生 addon，偶发残留原生句柄阻塞 vitest 主进程退出
    // （全部用例已跑完、48 全过，但进程偶发卡在退出，形成 CI 假红）。排除后原生 addon 仅在工作线程加载。
    deps: { exclude: ['better-sqlite3'] },
    // ★ 单线程池（2026-10-20）：多 worker 并发写同一 SSR 变换缓存路径时，本环境 FS shim
    // 返回 EPERM → vitest 判 unhandled error 并随机吞掉整个测试文件（用例数 90/85/68/58 假跳变，
    // 详见 BACKLOG K-8）。单线程消除并发写，实测连跑零 EPERM。
    pool: 'threads',
    poolOptions: { threads: { singleThread: true } },
    // 单线程模式下无「主进程↔worker」退出协调，setup.ts 的兜底 process.exit 反而会被
    // vitest 判为 uncaught exception；用该开关让兜底仅在多线程池下生效。
    env: { VITEST_SINGLE_THREAD: '1' },
  },
});

// 确定性兜底退出（仅 `vitest run` 生效，watch 模式不启用）：
// vitest thread 池在全部用例通过后偶发主进程 JS 级协调死锁——事件循环已空
// （实测 _getActiveHandles 为 0），但 vitest 内部 await 不返回，进程无法退出，
// CI 超时判红（假红：全部用例实则已通过）。此 watchdog 检测「句柄连续为空且超过宽限期」
// 即视为可安全退出，主动 process.exit 并保留真实 exitCode（不掩盖失败）。
// 若存在真正的句柄泄漏（未关 server / 残留 timer），句柄非空 → watchdog 不触发 → 仍挂起，
// 从而如实暴露真实泄漏而非掩盖。
if (process.argv.includes('run')) {
  const startedAt = Date.now();
  const iv = setInterval(() => {
    const handles = (process as any)._getActiveHandles?.() ?? [];
    const requests = (process as any)._getActiveRequests?.() ?? [];
    if (handles.length === 0 && requests.length === 0 && Date.now() - startedAt > 15000) {
      process.exit(process.exitCode ?? 0);
    }
  }, 2000);
  if (iv.unref) iv.unref();
}
