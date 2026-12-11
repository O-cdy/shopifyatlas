/**
 * 区域 locale 推断（纯逻辑）。
 * 从 SiteDiscoverer 抽出：仅依赖 safeUrl（纯函数），无 DB / 网络 / 爬虫副作用，
 * 可独立单元测试（Phase A：补齐 inferLocale 长期缺失的覆盖）。
 */
import { safeUrl } from '../utils/url.js';

const PATH_LANG_MAP: Record<string, string> = {
  fr: 'fr', de: 'de', es: 'es', it: 'it', en: 'en', ja: 'ja', ko: 'ko',
  zh: 'zh', nl: 'nl', pl: 'pl', sv: 'sv', pt: 'pt', da: 'da', no: 'no',
  fi: 'fi', cs: 'cs', hu: 'hu', ro: 'ro', el: 'el', tr: 'tr', vi: 'vi',
  th: 'th', id: 'id', ms: 'ms',
  // R12 补全：覆盖 Shopify 多语言站常见语言码（此前缺漏导致 /sr 等回退到默认 locale）
  sr: 'sr', sk: 'sk', sl: 'sl', bg: 'bg', hr: 'hr', et: 'et',
  lv: 'lv', lt: 'lt', he: 'he', ar: 'ar', ru: 'ru', uk: 'uk',
};

const DEFAULT_LOCALE: Record<string, string> = {
  US: 'en-US', EU: 'en-GB', UK: 'en-GB', DE: 'de-DE', FR: 'fr-FR',
  ES: 'es-ES', IT: 'it-IT', JP: 'ja-JP', AU: 'en-AU', CA: 'en-CA',
  KR: 'ko-KR', PH: 'en-PH', NL: 'nl-NL', MX: 'es-MX', NZ: 'en-NZ',
  ID: 'id-ID', MY: 'en-MY', SG: 'en-SG', HK: 'zh-HK', TH: 'th-TH',
  TW: 'zh-TW', VN: 'vi-VN', AR: 'es-AR', CL: 'es-CL', BR: 'pt-BR',
  ZA: 'en-ZA', PL: 'pl-PL', SE: 'sv-SE', NO: 'no-NO', DK: 'da-DK',
  IE: 'en-IE', AT: 'de-AT', CH: 'de-CH', PT: 'pt-PT', GR: 'el-GR',
  CZ: 'cs-CZ', HU: 'hu-HU', RO: 'ro-RO', FI: 'fi-FI', BE: 'nl-BE',
  LU: 'lb-LU', UA: 'uk-UA', TR: 'tr-TR', IN: 'en-IN',
};

export function inferLocale(url: string, region: string): string {
  const u = safeUrl(url);
  if (!u) return DEFAULT_LOCALE[region] || 'en-US';

  // 复合市场码优先（ca-fr / fr-ca → fr-CA，避免被单码 /fr 或兜底覆盖）
  const cm = u.pathname.toLowerCase().match(/(^|\/)(ca-fr|fr-ca)(\/|$)/);
  if (cm) return 'fr-CA';

  const m = u.pathname.match(
    /(\/)(en-ca|zh-hk|zh-tw|fr|de|es|it|en|ja|ko|zh|nl|pl|sv|pt|da|no|fi|cs|hu|ro|el|tr|vi|th|id|ms|sr|sk|sl|bg|hr|et|lv|lt|he|ar|ru|uk)(-|\/|$)/i
  );
  if (m) {
    const raw = m[2].toLowerCase();
    const lang = PATH_LANG_MAP[raw];
    if (lang) {
      if (raw === 'en-ca') return 'en-CA';
      if (raw === 'zh-hk') return 'zh-HK';
      if (raw === 'zh-tw') return 'zh-TW';
      return `${lang}-${region}`;
    }
  }
  return DEFAULT_LOCALE[region] || 'en-US';
}
