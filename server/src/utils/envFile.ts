/**
 * 安全读写 .env 文件（设置持久化用，S2）。
 * ============================================================================
 * 约定与边界：
 *  - 绝不打印任何敏感值（密钥 / 代理 URL 中的凭据）。
 *  - 只增删改指定 KEY，保留其他行、注释与空行（幂等、可重入）。
 *  - 值统一加双引号写入，规避空格 / 特殊字符引发 dotenv 误解析；
 *    值内的 `"` 与 `\` 会被转义，防止畸形值破坏 .env 行或注入。
 *  - 路径以「运行进程 cwd 下的 .env」为准，与 dotenv/config 的默认加载位置一致，
 *    保证「本进程写入 → 下次启动 dotenv 自动加载」闭环。
 *  - 【安全】写入后立即收紧文件权限（安全隔离）：
 *      · Windows → 去除继承并仅授权当前用户 + SYSTEM（移除其他用户/组的读取权）。
 *      · POSIX   → chmod 0600（仅属主可读写）。
 *    防止同机其他账户读取含密钥的 .env（如本机多用户 / 沙箱共享目录场景）。
 */
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';

/**
 * 解析 .env 绝对路径。
 * 优先级：
 *  1. 显式传 cwd（仅 server 启动脚本/单测需要，普通 PUT 路径不传）。
 *  2. 自 __dirname 起向上查找含 "workspaces" 字段的 package.json（npm workspaces 仓库根），
 *     把 .env 落在这里，保证下次 dotenv 自动加载到同一份。
 *     —— 修复 #505：原实现只用 process.cwd()，依赖 server 启动时 cwd 恰为仓库根；
 *     若 server 在 server/ 子目录下被启动（`cd server && node dist/index.js`、编辑器 Run/Debug
 *     默认 cwd=vite workspace、PM2/容器/CI 等场景），.env 会被写到 server/.env，
 *     hardenEnvFile 收紧后下一次 PUT 触发 EPERM: open —— 反映到 UI 就是"Request failed 500"。
 *  3. 兜底：process.cwd()/.env（保留旧行为，避免破坏遗留单测）。
 */
export function resolveEnvPath(cwd: string = process.cwd()): string {
  const explicit = path.resolve(cwd, '.env');
  const repo = findRepoRootFromHere();
  if (repo) return path.resolve(repo, '.env');
  return explicit;
}

/**
 * 自当前编译产物 __dirname 起向上找含 "workspaces" 字段的 package.json —— 视作仓库根。
 * 找不到返回 null（由调用方兜底 process.cwd()）。
 */
function findRepoRootFromHere(): string | null {
  let dir = __dirname;
  for (let i = 0; i < 8; i++) {
    const pkgPath = path.join(dir, 'package.json');
    if (fs.existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { workspaces?: unknown };
        if (pkg.workspaces) return dir;
      } catch {
        /* ignore malformed package.json */
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

interface ParsedEnv {
  lines: string[];
  index: Map<string, number>;
}

function parseEnv(content: string): ParsedEnv {
  const lines = content.split(/\r?\n/);
  const index = new Map<string, number>();
  lines.forEach((line, i) => {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/);
    if (m && !index.has(m[1])) index.set(m[1], i); // 取首次出现
  });
  return { lines, index };
}

/** 读取全部键值（内部用，不对外返回）。 */
export function readEnvFile(filePath: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!fs.existsSync(filePath)) return out;
  const { lines } = parseEnv(fs.readFileSync(filePath, 'utf8'));
  for (const line of lines) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*"?([^"\n]*)"?\s*$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

/**
 * 转义写入值：把 `\` → `\\`、`"` → `\"`，使任何用户输入都能安全包裹在双引号内，
 * 既不被 dotenv 误解析，也不会用 `"` 提前截断导致行尾注入。
 */
function escapeEnvValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/**
 * 收紧任意含密钥文件的权限（安全隔离，best-effort 不致命）。
 *  - Windows：去继承 + 仅授权当前用户与 SYSTEM（移除其他用户/组的读取权限）。
 *  - POSIX：chmod 0600。
 * 任何失败都静默忽略——权限收紧是加固项，不应阻断正常保存。
 * 【单源】hardenEnvFile 仅是其针对 .env 的薄封装，避免逻辑漂移。
 */
export function hardenFile(filePath: string): void {
  try {
    if (process.platform === 'win32') {
      const owner = execFileSync('whoami', [], { encoding: 'utf8', windowsHide: true }).trim();
      // 去掉从父目录继承的 ACE（如沙箱用户组的 RX 读取权）
      execFileSync('icacls', [filePath, '/inheritance:r'], { windowsHide: true, stdio: 'ignore' });
      // 仅授予当前用户与 SYSTEM 完全控制
      execFileSync('icacls', [filePath, '/grant', `${owner}:(F)`], { windowsHide: true, stdio: 'ignore' });
      execFileSync('icacls', [filePath, '/grant', 'NT AUTHORITY\\SYSTEM:(F)'], { windowsHide: true, stdio: 'ignore' });
    } else {
      fs.chmodSync(filePath, 0o600);
    }
  } catch {
    /* 权限收紧失败不应阻断保存；部署环境差异（容器/CI）下可忽略 */
  }
}

/** 针对 .env 的薄封装（语义同 hardenFile，保留旧签名避免调用方改动）。 */
export function hardenEnvFile(filePath: string): void {
  hardenFile(filePath);
}

/**
 * 写/改/删一个 env KEY。
 *  - value 为 null → 删除该行（不存在则视为无改动，返回 false）。
 *  - 否则设置/覆盖（已存在则就地替换，否则追加）。
 * 不回显 value。返回是否发生了实际改动。
 * 任意成功写入后都会收紧文件权限（安全隔离）。
 */
export function writeEnvVar(filePath: string, key: string, value: string | null): boolean {
  const exists = fs.existsSync(filePath);
  const content = exists ? fs.readFileSync(filePath, 'utf8') : '';
  const { lines, index } = parseEnv(content);

  if (value === null) {
    if (!index.has(key)) return false;
    lines.splice(index.get(key)!, 1);
    fs.writeFileSync(filePath, lines.join('\n'), 'utf8');
    return true;
  }

  const target = `${key}="${escapeEnvValue(value)}"`;
  if (index.has(key)) {
    lines[index.get(key)!] = target;
    fs.writeFileSync(filePath, lines.join('\n'), 'utf8');
  } else {
    // 追加：保留末尾换行，避免与既有内容粘连
    const trimmed = content.replace(/\s*$/, '');
    const next = `${trimmed ? trimmed + '\n' : ''}${target}\n`;
    fs.writeFileSync(filePath, next, 'utf8');
  }
  // 安全隔离：写入即收紧权限
  hardenEnvFile(filePath);
  return true;
}
