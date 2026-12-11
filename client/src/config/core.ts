/**
 * 用户配置领域核心（零 UI / 零 React）—— 四项偏好的单一真相源
 * ============================================================================
 * 设计原则（产品级模块化 / 解耦 / 热插拔 / 长期可拓展）：
 *  - 四个正交维度：locale（语言）/ accent（主题色）/ font（字体）/ appearance（外观）。
 *    每个维度独立存储、独立订阅，互不影响。
 *  - 外观appearance 委托给 theme/core.ts（不重复造轮子）：本模块只读写同一把钥匙，
 *    避免配置模块与主题模块双源。readAppearance/applyAppearance 是薄封装。
 *  - 真相源唯一：localStorage；DOM 的 data-* 属性是投影，组件挂载时 reconcile 校正。
 *  - 热插拔：新增维度 = CONFIG_KEYS 加键 + presets 加选项 + 面板加一行；核心逻辑零改动。
 *  - 订阅可解绑：subscribe() 返回 unsubscribe，无泄漏。
 * ============================================================================
 */

export const LOCALES = ['zh', 'en'] as const;
export type Locale = (typeof LOCALES)[number];

export const ACCENTS = ['brick', 'indigo', 'forest', 'amber'] as const;
export type Accent = (typeof ACCENTS)[number];

export const FONTS = ['site', 'serif', 'mono'] as const;
export type Font = (typeof FONTS)[number];

export type Appearance = 'light' | 'dark' | 'system';

/** 配置键契约（与 index.html 首屏脚本镜像；reconcile 兜底漂移） */
export const CONFIG_KEYS = {
  locale: 'ci:locale',
  accent: 'ci:accent',
  font: 'ci:font',
} as const;

export const DEFAULTS = {
  locale: 'zh' as Locale,
  accent: 'brick' as Accent,
  font: 'site' as Font,
};

/** 外观沿用 theme/core 的钥匙（契约镜像，避免双源） */
export const APPEARANCE_KEY = 'ci:theme';

type Listener = () => void;
const listeners = new Set<Listener>();

function read<K extends keyof typeof CONFIG_KEYS>(key: K): string | null {
  try { return localStorage.getItem(CONFIG_KEYS[key]); } catch { return null; }
}
function write<K extends keyof typeof CONFIG_KEYS>(key: K, value: string): void {
  try { localStorage.setItem(CONFIG_KEYS[key], value); } catch { /* 隐私模式降级 */ }
}

function isOneOf<T extends string>(v: string | null, allowed: readonly T[], fallback: T): T {
  return v && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
}

export function readLocale(): Locale { return isOneOf(read('locale'), LOCALES, DEFAULTS.locale); }
export function readAccent(): Accent { return isOneOf(read('accent'), ACCENTS, DEFAULTS.accent); }
export function readFont(): Font { return isOneOf(read('font'), FONTS, DEFAULTS.font); }

/** 外观薄封装：真相源与 theme/core 共用同一把钥匙 */
export function readAppearance(): Appearance {
  try {
    const v = localStorage.getItem(APPEARANCE_KEY);
    return v === 'light' || v === 'dark' || v === 'system' ? v : 'system';
  } catch { return 'system'; }
}

/** 把全部配置投影到 DOM（data-locale/accent/font），CSS 据此换肤 */
export function paint(): void {
  const root = document.documentElement;
  if (!root) return;
  root.setAttribute('data-locale', readLocale());
  root.setAttribute('data-accent', readAccent());
  root.setAttribute('data-font', readFont());
}

/** 挂载时以真相源校正 DOM 漂移 */
export function reconcile(): void { paint(); }

type ConfigKey = keyof typeof CONFIG_KEYS | 'appearance';

/** 写一个维度并通知订阅者（外观维度委托 theme/core 的 paint 由调用方/主题模块负责） */
export function applyConfig<K extends ConfigKey>(key: K, value: string): void {
  if (key === 'appearance') {
    try { localStorage.setItem(APPEARANCE_KEY, value); } catch { /* ignore */ }
    // 通知 theme 模块重绘：派发自定义事件，theme/core 订阅之（解耦：不直接 import theme applyMode）
    window.dispatchEvent(new CustomEvent('config:appearance', { detail: value }));
  } else {
    write(key, value);
  }
  paint();
  listeners.forEach(fn => fn());
}

/**
 * 订阅配置变化（热插拔式，跨标签页同步）。
 * 返回 unsubscribe，组件卸载解绑。
 */
export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (!e.key) return;
    const keys = [...Object.values(CONFIG_KEYS), APPEARANCE_KEY];
    if (keys.includes(e.key)) { paint(); listener(); }
  };
  window.addEventListener('storage', onStorage);
  return () => { listeners.delete(listener); window.removeEventListener('storage', onStorage); };
}

/** 供首屏脚本自检的契约（文档用途） */
export function configContract() {
  return { keys: CONFIG_KEYS, appearanceKey: APPEARANCE_KEY, defaults: DEFAULTS };
}
