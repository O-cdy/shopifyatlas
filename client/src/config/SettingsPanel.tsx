/**
 * 「更多」配置面板 UI（参考 AIHOT 左下角弹出面板）
 * ------------------------------------------------------------
 * 纯消费层：所有状态在 config/core.ts 与 theme/core.ts，本组件只渲染与派发。
 * 四个维度（语言/主题色/字体/外观）由 ROWS 元数据驱动，新增维度加一行即可。
 */
import React from 'react';
import { useI18n, useLocale } from './i18n';
import {
  readAccent, readFont, readAppearance, applyConfig, subscribe, reconcile,
  LOCALES, ACCENTS, FONTS, type Locale, type Accent, type Font, type Appearance,
} from './core';
import { ACCENT_PRESETS, FONT_PRESETS } from './presets';
import { applyMode as applyThemeMode } from '../theme/core';
import './SettingsPanel.css';

/** 外观三态图标（UI 关注点，留在此处；与 theme/ThemeToggle 的图标语义一致） */
const APPEARANCE_ICONS: Record<Appearance, React.ReactNode> = {
  light: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>,
  dark: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" /></svg>,
  system: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="13" rx="2" /><path d="M8 21h8M12 17v4" /></svg>,
};

export function SettingsPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const locale = useLocale();
  const [accent, setAccent] = React.useState<Accent>(() => { reconcile(); return readAccent(); });
  const [font, setFont] = React.useState<Font>(() => readFont());
  const [appearance, setAppearance] = React.useState<Appearance>(() => readAppearance());

  React.useEffect(() => subscribe(() => {
    setAccent(readAccent());
    setFont(readFont());
    setAppearance(readAppearance());
  }), []);

  // 外观由 theme/core 管真相源：config 写同一把钥匙后，显式调用 theme 重绘（解耦但有约定）
  const chooseAppearance = (m: Appearance) => {
    setAppearance(m);
    applyConfig('appearance', m);
    applyThemeMode(m);
  };

  const chooseLocale = (l: Locale) => applyConfig('locale', l);
  const chooseAccent = (a: Accent) => { setAccent(a); applyConfig('accent', a); };
  const chooseFont = (f: Font) => { setFont(f); applyConfig('font', f); };

  if (!open) return null;

  return (
    <div className="settings-panel" role="dialog" aria-label={t('more.title')}>
      {/* 标题行：登录（参考截图；本产品暂无账号体系，标注占位不误导） */}
      <div className="settings-panel__head">
        <span className="settings-panel__login">{t('more.login')}</span>
        <span className="settings-panel__hint">{t('more.loginHint')}</span>
      </div>

      {/* 外观：三图标 segmented */}
      <div className="settings-row">
        <span className="settings-row__label">{t('more.appearance')}</span>
        <div className="seg-group" role="group" aria-label={t('more.appearance')}>
          {(['light', 'dark', 'system'] as const).map(m => (
            <button
              key={m}
              type="button"
              className={`seg-btn ${appearance === m ? 'on' : ''}`}
              onClick={() => chooseAppearance(m)}
              title={t(`appearance.${m}` as const)}
              aria-pressed={appearance === m}
            >{APPEARANCE_ICONS[m]}</button>
          ))}
        </div>
      </div>

      {/* 主题色：4 色圆点 segmented（本产品新增维度） */}
      <div className="settings-row">
        <span className="settings-row__label">{locale === 'zh' ? '主题色' : 'Accent'}</span>
        <div className="seg-group" role="group" aria-label="Accent">
          {ACCENTS.map(a => (
            <button
              key={a}
              type="button"
              className={`seg-btn seg-btn--swatch ${accent === a ? 'on' : ''}`}
              onClick={() => chooseAccent(a)}
              title={locale === 'zh' ? ACCENT_PRESETS[a].label : ACCENT_PRESETS[a].labelEn}
              aria-pressed={accent === a}
            >
              <i style={{ background: ACCENT_PRESETS[a].swatch }} />
            </button>
          ))}
        </div>
      </div>

      {/* 字体：下拉 */}
      <div className="settings-row">
        <span className="settings-row__label">{t('more.font')}</span>
        <select
          className="settings-select"
          value={font}
          onChange={e => chooseFont(e.target.value as Font)}
          aria-label={t('more.font')}
        >
          {FONTS.map(f => (
            <option key={f} value={f}>{locale === 'zh' ? FONT_PRESETS[f].label : FONT_PRESETS[f].labelEn}</option>
          ))}
        </select>
      </div>

      {/* 语言：中文 / English segmented */}
      <div className="settings-row">
        <span className="settings-row__label">{t('more.language')}</span>
        <div className="seg-group seg-group--text" role="group" aria-label={t('more.language')}>
          {LOCALES.map(l => (
            <button
              key={l}
              type="button"
              className={`seg-btn seg-btn--text ${locale === l ? 'on' : ''}`}
              onClick={() => chooseLocale(l)}
              aria-pressed={locale === l}
            >{l === 'zh' ? '中文' : 'English'}</button>
          ))}
        </div>
      </div>

      <button className="settings-panel__close" onClick={onClose} aria-label="Close">×</button>
    </div>
  );
}
