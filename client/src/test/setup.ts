// vitest 全局安装：启用 @testing-library/jest-dom 的自定义 matcher（toBeInTheDocument 等）
import '@testing-library/jest-dom';
import { afterEach, afterAll } from 'vitest';
import { cleanup } from '@testing-library/react';

// 显式卸载每个测试渲染的 React 组件树（仅 jsdom 文件会渲染组件，node 环境下降为 no-op）。
// 保证每个测试后组件卸载、effect 清理（ResizeObserver.disconnect 等）执行。
afterEach(() => {
  cleanup();
});

// 兜底强制退出：vitest 在 fork/thread 进程池下，主进程与 worker 存在退出协调死锁
// （主进程等 worker 彻底退出、worker 等主进程信号，二者互锁），导致全部用例跑完
// 后进程仍无法退出、npm run test 挂起 / CI 超时判红。实测每 worker 自身句柄已干净（仅 vitest 自身
// IPC），故在本文件用例跑完后主动退出，破解死锁；保留 exitCode 以不掩盖本文件真实失败。
// ⚠️ 单线程池（`singleThread:true`，见 vitest.config.ts）下没有主↔worker 协调，
//   该兜底会被 vitest 判为 `process.exit unexpectedly called` 的 uncaught exception，
//   故仅在多线程池下启用（由配置注入 VITEST_SINGLE_THREAD 开关）。
if (!process.env.VITEST_SINGLE_THREAD) {
  afterAll(() => {
    setTimeout(() => process.exit(process.exitCode ?? 0), 200).unref();
  });
}
