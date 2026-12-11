/**
 * 实证：反爬挑战重试策略的**有界性**（Tier1c / #468）。
 * 这是安全关键逻辑——配额若失去上界，单个被挑战的 URL 会把整轮爬取拖死。
 * 因此对 env 解析（含非法值/越界值）与指数退避封顶做确定性断言。
 * 运行：tsx scripts/challenge-policy-verify.ts
 */
import {
  getChallengeRetryConfig,
  challengeBackoffMs,
  CHALLENGE_BACKOFF_CAP_MS,
} from '../server/src/crawler/challengePolicy.js';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, extra = ''): void {
  if (cond) {
    pass++;
    console.log(`  ✅ ${name}`);
  } else {
    fail++;
    console.log(`  ❌ ${name} ${extra}`);
  }
}

/** 在给定 env 下取配额，取完即还原，避免串扰 */
function withEnv(vars: Record<string, string | undefined>, fn: () => void): void {
  const keys = Object.keys(vars);
  const saved = keys.map((k) => [k, process.env[k]] as const);
  for (const k of keys) {
    if (vars[k] === undefined) delete process.env[k];
    else process.env[k] = vars[k] as string;
  }
  try {
    fn();
  } finally {
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

console.log('\n[反爬挑战重试策略 · 有界性验证]');

// 1) 缺省值
withEnv(
  { CRAWL_CHALLENGE_RETRIES: undefined, CRAWL_CHALLENGE_BACKOFF_MS: undefined, CRAWL_CHALLENGE_WAIT_MS: undefined },
  () => {
    const c = getChallengeRetryConfig();
    check('缺省 maxRetries=2', c.maxRetries === 2, `实际=${c.maxRetries}`);
    check('缺省 backoffMs=3000', c.backoffMs === 3000, `实际=${c.backoffMs}`);
    check('缺省 waitMs=8000', c.waitMs === 8000, `实际=${c.waitMs}`);
  },
);

// 2) 非法值回落缺省（不得变成 NaN → 无限/立即重试）
withEnv({ CRAWL_CHALLENGE_RETRIES: 'abc', CRAWL_CHALLENGE_BACKOFF_MS: '', CRAWL_CHALLENGE_WAIT_MS: '   ' }, () => {
  const c = getChallengeRetryConfig();
  check('非法 retries 回落 2', c.maxRetries === 2, `实际=${c.maxRetries}`);
  // 回归锚点：`Number('')===0`，若不先判空会被钳到下界 500，等于悄悄压低退避
  check('空串 backoff 回落 3000（非 0→500）', c.backoffMs === 3000, `实际=${c.backoffMs}`);
  check('空白 wait 回落 8000', c.waitMs === 8000, `实际=${c.waitMs}`);
});

// 2b) 空串 retries 不得被当成「关闭重试」
withEnv({ CRAWL_CHALLENGE_RETRIES: '' }, () => {
  check('空串 retries 回落 2（非静默关闭）', getChallengeRetryConfig().maxRetries === 2,
    `实际=${getChallengeRetryConfig().maxRetries}`);
});

// 3) 越界值被钳制（核心：上界）
withEnv({ CRAWL_CHALLENGE_RETRIES: '999', CRAWL_CHALLENGE_BACKOFF_MS: '999999', CRAWL_CHALLENGE_WAIT_MS: '999999' }, () => {
  const c = getChallengeRetryConfig();
  check('retries 上界钳制到 5', c.maxRetries === 5, `实际=${c.maxRetries}`);
  check('backoff 上界钳制到 30000', c.backoffMs === 30000, `实际=${c.backoffMs}`);
  check('wait 上界钳制到 30000', c.waitMs === 30000, `实际=${c.waitMs}`);
});

// 4) 负值 / 下界
withEnv({ CRAWL_CHALLENGE_RETRIES: '-5', CRAWL_CHALLENGE_BACKOFF_MS: '1', CRAWL_CHALLENGE_WAIT_MS: '1' }, () => {
  const c = getChallengeRetryConfig();
  check('retries 下界 0（等价旧「一次即弃」行为）', c.maxRetries === 0, `实际=${c.maxRetries}`);
  check('backoff 下界 500', c.backoffMs === 500, `实际=${c.backoffMs}`);
  check('wait 下界 1000', c.waitMs === 1000, `实际=${c.waitMs}`);
});

// 5) 显式关闭开关可用（回归到 #468 之前的语义）
withEnv({ CRAWL_CHALLENGE_RETRIES: '0' }, () => {
  check('CRAWL_CHALLENGE_RETRIES=0 → 不重试', getChallengeRetryConfig().maxRetries === 0);
});

// 6) 指数退避：单调递增且封顶
check('backoff(0,3000)=3000', challengeBackoffMs(0, 3000) === 3000, `实际=${challengeBackoffMs(0, 3000)}`);
check('backoff(1,3000)=6000', challengeBackoffMs(1, 3000) === 6000, `实际=${challengeBackoffMs(1, 3000)}`);
check('backoff(2,3000)=12000', challengeBackoffMs(2, 3000) === 12000, `实际=${challengeBackoffMs(2, 3000)}`);
check(
  `backoff 封顶 ${CHALLENGE_BACKOFF_CAP_MS}ms（第5次不爆炸）`,
  challengeBackoffMs(5, 30000) === CHALLENGE_BACKOFF_CAP_MS,
  `实际=${challengeBackoffMs(5, 30000)}`,
);
check('backoff 负 attempt 视作 0', challengeBackoffMs(-3, 3000) === 3000, `实际=${challengeBackoffMs(-3, 3000)}`);

// 7) 最坏总等待有界（防「单 URL 拖死整轮」）
const worst = [0, 1, 2, 3, 4].reduce((s, i) => s + challengeBackoffMs(i, 30000), 0);
check(
  `最坏总退避 ≤ 5×封顶 = ${5 * CHALLENGE_BACKOFF_CAP_MS}ms`,
  worst <= 5 * CHALLENGE_BACKOFF_CAP_MS,
  `实际=${worst}`,
);

console.log(`\n[结果] ${pass} 通过 / ${fail} 失败`);
process.exitCode = fail > 0 ? 1 : 0;
