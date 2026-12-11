/**
 * URL 安全解析工具（纯函数）。
 * 从 SiteDiscoverer 抽出为独立模块，供 locale 推断等无副作用逻辑复用，
 * 便于在隔离环境中单元测试（不触发 DB / 网络 / 爬虫依赖）。
 */
export function safeUrl(u: string): URL | null {
  try {
    return new URL(u);
  } catch {
    return null;
  }
}

/** 日志专用敏感 query 名（大小写/下划线/连写等价）。 */
const SENSITIVE_QUERY = /^(api[_-]?key|key|token|access[_-]?token|secret|password|pwd|signature|sig|auth)$/i;

/**
 * 日志安全 URL：剥离 userinfo，并把敏感 query 值替换为 ***。
 * 爬虫日志会打印失败 URL，若 query 里带 token / key 就会落到磁盘与前端 traceback。
 */
export function safeLogUrl(raw: string): string {
  const u = safeUrl(raw);
  if (!u) return '(invalid-url)';
  u.username = '';
  u.password = '';
  if (u.search) {
    const kept = new URLSearchParams();
    u.searchParams.forEach((value, key) => {
      kept.append(key, SENSITIVE_QUERY.test(key) ? '***' : value);
    });
    u.search = kept.toString();
  }
  return u.href;
}
