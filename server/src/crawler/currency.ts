/**
 * 区域 → 结算货币映射（S4·#343 从 BaseCrawler 抽取）
 *
 * 原 BaseCrawler 把 REGION_CURRENCY + currencyForRegion 与抓取逻辑耦合；
 * 抽取为无状态纯模块（与 classification.ts 同思路：宪法级单源 + 可独立测试）。
 *
 * 修复背景：Shopify 批量路径此前把 currency 写死为 'USD'，
 * 导致加拿大站（bluettipower.ca，CAD）等非美站价格被当成美元，
 * 价格分析严重失真。现按 region 推导基础货币（与 host 推断的 market 一致）。
 */

const REGION_CURRENCY: Record<string, string> = {
  US: 'USD', CA: 'CAD', UK: 'GBP', AU: 'AUD', NZ: 'NZD',
  DE: 'EUR', FR: 'EUR', EU: 'EUR', ES: 'EUR', IT: 'EUR', NL: 'EUR',
  PT: 'EUR', IE: 'EUR', AT: 'EUR', BE: 'EUR', CH: 'CHF',
  JP: 'JPY', KR: 'KRW', CN: 'CNY', HK: 'HKD', TW: 'TWD',
  MX: 'MXN', BR: 'BRL', AR: 'ARS', CL: 'CLP',
  IN: 'INR', SG: 'SGD', MY: 'MYR', PH: 'PHP', TH: 'THB',
  ID: 'IDR', VN: 'VND', ZA: 'ZAR', AE: 'AED', SA: 'SAR',
  PL: 'PLN', SE: 'SEK', NO: 'NOK', DK: 'DKK', CZ: 'CZK',
  OTHER: 'USD',
};

/** 按 region 推导基础货币（与 host 推断的 market 一致；缺省回落 USD） */
export function currencyForRegion(region?: string): string {
  return (region && REGION_CURRENCY[region]) || 'USD';
}
