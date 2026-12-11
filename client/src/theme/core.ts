/**
 * 主题领域核心（零 UI / 零 React）—— 主题状态的单一真相源
 * ============================================================================
 * 设计原则（产品级模块化 / 解耦 / 热插拔 / 长期可拓展）：
 *  - 真相源唯一：用户偏好存 localStorage['ci:theme']；DOM 的 data-theme 只是它的投影。
 *  - 解析态单源：DOM 的 data-theme 永远是实际明暗（light|dark），system 由
 *    matchMedia 解析后写入。这使 CSS 只需一份 html[data-theme='dark'] 定义，
 *    显式 dark 与 system-dark 走同一条路径，消除 @media 双源漂移。
 *  - 契约集中：STORAGE_KEY / DATA_ATTRIBUTE / MODES 是本模块与外界的唯一契约。
 *    index.html 首屏脚本无法 import TS，故有一份极简内联镜像；reconcile() 在挂载时
 *    以真相源校正 DOM，使那份镜像即使落后也不会造成状态漂移（消除双源后果）。
 *  - 热插拔：新增主题只需在 MODES 加一个成员 + variables.css 加对应 token 块；
 *    本模块其余逻辑（读/写/订阅/校正）零改动。
 *  - 正交：不依赖 React、不依赖任何组件；UI（config/SettingsPanel 的外观行）只消费本模块的 API。
 * ============================================================================
 */

export const THEME_MODES = ['light', 'dark', 'system'] as const;
export type ThemeMode = (typeof THEME_MODES)[number];

/** 与 index.html 首屏内联脚本共享的契约（改此处须同步那一段，reconcile 兜底） */
export const STORAGE_KEY = 'ci:theme';
export const DATA_ATTRIBUTE = 'data-theme';
export const DEFAULT_MODE: ThemeMode = 'system';

export function isThemeMode(v: unknown): v is ThemeMode {
  return typeof v === 'string' && (THEME_MODES as readonly string[]).includes(v);
}

/** 读取用户偏好（真相源）。非法/缺失值回落 system，不写盘（首次加载保持默认）。 */
export function readMode(): ThemeMode {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (isThemeMode(v)) return v;
  } catch { /* SSR / 隐私模式降级 */ }
  return DEFAULT_MODE;
}

/** 把偏好写入真相源，并把投影同步到 DOM。 */
export function applyMode(mode: ThemeMode): void {
  try { localStorage.setItem(STORAGE_KEY, mode); } catch { /* ignore */ }
  paint(mode);
}

/**
 * 把偏好解析为实际明暗态（system 依系统设置）。
 * 安全降级：无 matchMedia（SSR / 老环境）默认 light。
 */
export function resolveMode(mode: ThemeMode): 'light' | 'dark' {
  if (mode !== 'system') return mode;
  try {
    return window.matchMedia?.('(prefers-color-scheme: dark)')?.matches ? 'dark' : 'light';
  } catch { return 'light'; }
}

/**
 * 仅把偏好绘制到 DOM（不写盘）。
 * 关键：写入的是【解析后的实际明暗】，不是偏好本身 —— system 会写成 light 或 dark。
 * CSS 侧因此只需一份 html[data-theme='dark'] 定义，无 @media 双源。
 */
export function paint(mode: ThemeMode): void {
  const root = document.documentElement;
  if (!root) return;
  root.setAttribute(DATA_ATTRIBUTE, resolveMode(mode));
}

/**
 * 校正：以 localStorage 真相源为准重绘 DOM。
 * 用途——组件挂载时兜底 index.html 首屏脚本与真相源的任何漂移；
 * 也供外部（测试/工具）单改 DOM 后恢复一致。
 */
export function reconcile(): ThemeMode {
  const mode = readMode();
  paint(mode);
  return mode;
}

/** 供首屏脚本自检的契约片段（文档用途；HTML 内联脚本为性能须保持同步镜像）。 */
export function foucContract(): { key: string; attr: string; modes: readonly ThemeMode[] } {
  return { key: STORAGE_KEY, attr: DATA_ATTRIBUTE, modes: THEME_MODES };
}

type Listener = (mode: ThemeMode) => void;

/**
 * 订阅主题偏好变化（热插拔式，多标签页同步）。
 *  - storage 事件：另一标签页改了偏好 → 同步本页 DOM 并通知。
 *  - prefers-color-scheme：system 模式下系统主题切换 → 重新 paint 解析态 + 通知。
 *    这是「CSS 单源」架构的必要环节：DOM 的 data-theme 是解析值，系统变了必须重算。
 * 返回 unsubscribe，便于组件卸载解绑（无泄漏）。
 */
export function subscribe(listener: Listener): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key !== STORAGE_KEY) return;
    const mode = readMode();
    paint(mode);
    listener(mode);
  };
  const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
  const onSystem = () => {
    // 仅当偏好是 system 时才需重绘解析态；显式 light/dark 不受系统变化影响
    if (readMode() === 'system') paint('system');
    listener(readMode());
  };

  window.addEventListener('storage', onStorage);
  mq?.addEventListener?.('change', onSystem);
  return () => {
    window.removeEventListener('storage', onStorage);
    mq?.removeEventListener?.('change', onSystem);
  };
}
