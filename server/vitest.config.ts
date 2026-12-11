import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // ★ 单线程池（2026-10-20）：多 worker 会**并发** fetch 同一模块的 SSR 变换缓存
    // （`os.tmpdir()/<nanoid>/ssr/<hash>`，vitest 写死不随 cacheDir 走），本环境 FS shim
    // 对并发写同一路径返回 EPERM → vitest 判 unhandled error、**随机吞掉整个测试文件**
    // （表现为用例数在 49/45/23 间跳变的假失败，BACKLOG K-8）。
    // 单线程后无并发写，实测连跑 4/4 零 EPERM。代价仅几十毫秒，可接受。
    pool: 'threads',
    poolOptions: { threads: { singleThread: true } },
  },
});
