/**
 * 代理 URL 解析 —— 单一真相源（A 类重构单源收口）
 * ============================================================================
 * 此前「URL 解析 + 协议校验 + 主机名校验 + 凭据剥离 + 用户名打码」在
 * server/src/crawler/proxyConfig.ts（getProxyConfig）与
 * server/src/services/proxyProfiles.ts（compileProfileUrl / legacyUpsert / maskProxyHost）
 * 三处逐字重复。现收敛于此，两端（server 经 @cia/shared 消费 dist、
 * client 经 vite alias 消费源码）统一调用，杜绝漂移。
 *
 * 纯函数、无副作用、不读 env、不打印日志（密钥永不外泄）。
 */

/** 解析后的代理 URL（凭据已 decodeURIComponent，host 不含凭据）。 */
export interface ParsedProxy {
  protocol: string; // 'http:' | 'https:' | 'socks4:' | 'socks5:'
  host: string; // host:port（**不含** 凭据）
  hostname: string;
  port?: string;
  username?: string; // 已 decodeURIComponent
  password?: string; // 已 decodeURIComponent
}

const PROXY_PROTOCOL_RE = /^(https?|socks[45]?):$/;

/**
 * 解析并校验代理 URL。非法（格式错误 / 协议不支持 / 缺少主机名）抛错。
 * 与 proxyConfig.getProxyConfig 的校验语义保持一致。
 */
export function parseProxyUrl(raw: string): ParsedProxy {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new Error('代理 URL 格式非法');
  }
  if (!PROXY_PROTOCOL_RE.test(u.protocol)) {
    throw new Error(`不支持的代理协议: ${u.protocol}`);
  }
  if (!u.hostname) throw new Error('代理 URL 缺少主机名');
  const username = u.username ? decodeURIComponent(u.username) : undefined;
  const password = u.password ? decodeURIComponent(u.password) : undefined;
  return {
    protocol: u.protocol,
    host: u.host,
    hostname: u.hostname,
    port: u.port || undefined,
    username,
    password,
  };
}

/**
 * 剥离凭据，返回 `${protocol}//${host}`（host 含端口，不含 user:pass）。
 * 非法 URL 返回 ''（与旧 maskProxyHost 的兜底行为一致，供脱敏视图安全调用）。
 */
export function stripCredentials(url: string): string {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}`;
  } catch {
    return '';
  }
}

/** 用户名打码：≤2 位全打星，否则前 2 位 + `***`。 */
export function maskProxyUser(u: string): string {
  if (!u) return '';
  return u.length <= 2 ? '*'.repeat(u.length) : `${u.slice(0, 2)}***`;
}
