/**
 * 实证：Tier2 出口代理配置解析（#469）。
 * 两个安全关键点：
 *   1. **未配置时必须 0 行为变化**（launch args 为空数组，认证 no-op）——否则一个可选
 *      能力会污染所有品牌的常规爬取；
 *   2. **凭据绝不出现在可打印文本里**（safeLabel 脱敏）——日志/告警会被长期留存。
 * 运行：tsx scripts/proxy-config-verify.ts
 */
import {
  getProxyConfig,
  proxyLaunchArgs,
  __resetProxyMemo,
} from '../server/src/crawler/proxyConfig.js';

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
function withProxy<T>(url: string | undefined, fn: () => T): T {
  const saved = process.env.CRAWL_PROXY_URL;
  if (url === undefined) delete process.env.CRAWL_PROXY_URL;
  else process.env.CRAWL_PROXY_URL = url;
  __resetProxyMemo();
  try {
    return fn();
  } finally {
    if (saved === undefined) delete process.env.CRAWL_PROXY_URL;
    else process.env.CRAWL_PROXY_URL = saved;
    __resetProxyMemo();
  }
}

console.log('\n[Tier2 出口代理配置 · 解析与脱敏验证]');

// 1) 未配置 → 完全 no-op
withProxy(undefined, () => {
  check('未配置 → getProxyConfig() === null', getProxyConfig() === null);
  check('未配置 → launch args 为空数组（零行为变化）', proxyLaunchArgs().length === 0);
});
withProxy('   ', () => {
  check('空白值 → 视为未配置', getProxyConfig() === null);
});

// 2) 无凭据代理
withProxy('http://gate.example.com:7000', () => {
  const c = getProxyConfig();
  check('无凭据 → server 正确', c?.server === 'http://gate.example.com:7000', `实际=${c?.server}`);
  check('无凭据 → username 未定义', c?.username === undefined);
  check('无凭据 → launch arg 正确',
    proxyLaunchArgs(c)[0] === '--proxy-server=http://gate.example.com:7000',
    `实际=${proxyLaunchArgs(c)[0]}`);
});

// 3) 带凭据：--proxy-server 必须剥离凭据（Chrome 不接受内联凭据）
withProxy('http://alice:s3cr3t@gate.example.com:7000', () => {
  const c = getProxyConfig();
  check('带凭据 → server 已剥离凭据', c?.server === 'http://gate.example.com:7000', `实际=${c?.server}`);
  check('带凭据 → username 解析正确', c?.username === 'alice', `实际=${c?.username}`);
  check('带凭据 → password 解析正确', c?.password === 's3cr3t');
  const arg = proxyLaunchArgs(c)[0];
  check('launch arg 不含密码', !arg.includes('s3cr3t'), `实际=${arg}`);
  check('launch arg 不含用户名', !arg.includes('alice'), `实际=${arg}`);
  // 脱敏：safeLabel 是唯一允许进日志的表示
  check('safeLabel 不含密码', !(c?.safeLabel || '').includes('s3cr3t'), `实际=${c?.safeLabel}`);
  check('safeLabel 不含完整用户名', !(c?.safeLabel || '').includes('alice'), `实际=${c?.safeLabel}`);
  check('safeLabel 保留可辨识前缀 al***', (c?.safeLabel || '').includes('al***'), `实际=${c?.safeLabel}`);
});

// 4) URL 编码凭据
withProxy('http://u%40b:p%3Aw@gate.example.com:7000', () => {
  const c = getProxyConfig();
  check('凭据 URL 解码正确', c?.username === 'u@b' && c?.password === 'p:w',
    `实际=${c?.username}/${c?.password}`);
});

// 5) socks5 支持
withProxy('socks5://gate.example.com:1080', () => {
  check('socks5 协议受支持', getProxyConfig()?.server === 'socks5://gate.example.com:1080');
});

// 6) 非法配置 → 降级 no-op，绝不抛错中断爬取
for (const bad of ['not-a-url', 'ftp://gate.example.com:21', 'http://']) {
  withProxy(bad, () => {
    let threw = false;
    let cfg: unknown = 'unset';
    try { cfg = getProxyConfig(); } catch { threw = true; }
    check(`非法值 ${JSON.stringify(bad)} → 不抛错且降级 null`, !threw && cfg === null, `threw=${threw} cfg=${cfg}`);
  });
}

// 7) 短用户名的打码不泄露原文
withProxy('http://ab:x@gate.example.com:7000', () => {
  const label = getProxyConfig()?.safeLabel || '';
  check('两字符用户名全打码', label.includes('**') && !label.includes('ab '), `实际=${label}`);
});

console.log(`\n[结果] ${pass} 通过 / ${fail} 失败`);
process.exitCode = fail > 0 ? 1 : 0;
