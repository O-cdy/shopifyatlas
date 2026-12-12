/**
 * 配置预设（纯数据，零逻辑）—— 热插拔的数据源
 * ============================================================================
 * 新增语言 = LOCALE_PACKS 加一份字典；新增主题色 = ACCENT_PRESETS 加一项；
 * 新增字体 = FONT_PRESETS 加一项。核心逻辑与 UI 零改动。
 * ============================================================================
 */
import type { Locale, Accent, Font } from './core';

/* ==================== 语言包 ==================== */

/** 界面文案 key：新增 key 须同时在 zh/en 两包补齐（缺失回退见 i18n.ts） */
export const I18N_KEYS = [
  'nav.dashboard', 'nav.crawl', 'nav.products', 'nav.analysis', 'nav.reports', 'nav.brands', 'nav.system',
  'nav.projectSpace', 'nav.newProject', 'nav.currentProject',
  'title.dashboard', 'title.crawl', 'title.products', 'title.analysis', 'title.reports', 'title.brands', 'title.system',
  'common.connected', 'common.connecting', 'common.reconnecting', 'common.failed', 'common.reconnect',
  'more.title', 'more.login', 'more.loginHint', 'more.appearance', 'more.font', 'more.language', 'more.github',
  'appearance.light', 'appearance.dark', 'appearance.system',
  'font.site', 'font.serif', 'font.mono',
] as const;
export type I18nKey = (typeof I18N_KEYS)[number];

const zh: Record<I18nKey, string> = {
  'nav.dashboard': '仪表盘', 'nav.crawl': '数据采集', 'nav.products': '商品与内容',
  'nav.analysis': '价格分析', 'nav.reports': '报告中心', 'nav.brands': '品牌与行业', 'nav.system': '系统设置',
  'nav.projectSpace': '项目空间', 'nav.newProject': '+ 新建项目', 'nav.currentProject': '当前项目',
  'title.dashboard': '仪表盘', 'title.crawl': '数据采集管理', 'title.products': '商品与内容',
  'title.analysis': '价格分析', 'title.reports': '报告中心', 'title.brands': '品牌与行业', 'title.system': '系统设置',
  'common.connected': '已连接', 'common.connecting': '连接中…', 'common.reconnecting': '重连中', 'common.failed': '连接失败', 'common.reconnect': '重连',
  'more.title': '更多设置', 'more.login': '登录', 'more.loginHint': '换设备不丢收藏和书签',
  'more.appearance': '外观', 'more.font': '字体', 'more.language': '语言', 'more.github': 'GitHub 仓库',
  'appearance.light': '浅色 · 暖纸', 'appearance.dark': '深色 · 暖墨', 'appearance.system': '跟随系统主题',
  'font.site': '网站字体', 'font.serif': '衬线字体', 'font.mono': '等宽字体',
};

const en: Record<I18nKey, string> = {
  'nav.dashboard': 'Dashboard', 'nav.crawl': 'Data Collection', 'nav.products': 'Products & Content',
  'nav.analysis': 'Price Analysis', 'nav.reports': 'Reports', 'nav.brands': 'Brands & Industries', 'nav.system': 'Settings',
  'nav.projectSpace': 'Project Space', 'nav.newProject': '+ New Project', 'nav.currentProject': 'Current Project',
  'title.dashboard': 'Dashboard', 'title.crawl': 'Data Collection', 'title.products': 'Products & Content',
  'title.analysis': 'Price Analysis', 'title.reports': 'Reports', 'title.brands': 'Brands & Industries', 'title.system': 'Settings',
  'common.connected': 'Connected', 'common.connecting': 'Connecting…', 'common.reconnecting': 'Reconnecting', 'common.failed': 'Connection failed', 'common.reconnect': 'Retry',
  'more.title': 'More settings', 'more.login': 'Sign in', 'more.loginHint': 'Sync bookmarks across devices',
  'more.appearance': 'Appearance', 'more.font': 'Font', 'more.language': 'Language', 'more.github': 'GitHub repository',
  'appearance.light': 'Light · Warm paper', 'appearance.dark': 'Dark · Warm ink', 'appearance.system': 'Follow system theme',
  'font.site': 'Site font', 'font.serif': 'Serif font', 'font.mono': 'Monospace font',
};

export const LOCALE_PACKS: Record<Locale, Record<I18nKey, string>> = { zh, en };

/* ==================== 主题色 ==================== */
/** 每套主题色只是一组 CSS 变量覆盖值；CSS 在 html[data-accent] 上应用（见 accent.css） */
export const ACCENT_PRESETS: Record<Accent, { label: string; labelEn: string; swatch: string }> = {
  brick:   { label: '绛红', labelEn: 'Brick',   swatch: '#a13f2a' },
  indigo:  { label: '靛蓝', labelEn: 'Indigo',  swatch: '#455a9c' },
  forest:  { label: '墨绿', labelEn: 'Forest',  swatch: '#3d6b52' },
  amber:   { label: '琥珀', labelEn: 'Amber',   swatch: '#a46a1f' },
};

/* ==================== 字体 ==================== */
export const FONT_PRESETS: Record<Font, { label: string; labelEn: string; stack: string }> = {
  site:  { label: '网站字体', labelEn: 'Site font', stack: "'Segoe UI', 'Microsoft YaHei', 'PingFang SC', sans-serif" },
  serif: { label: '衬线字体', labelEn: 'Serif font', stack: "Georgia, 'Songti SC', 'SimSun', serif" },
  mono:  { label: '等宽字体', labelEn: 'Monospace',  stack: "'Cascadia Code', 'SF Mono', 'Consolas', monospace" },
};

/** GitHub 仓库地址（配置常量，界面右下「更多」面板展示） */
export const GITHUB_URL = 'https://github.com/O-cdy/shopifyatlas.git';
export const GITHUB_HOMEPAGE = 'https://github.com/O-cdy/shopifyatlas';
