import { describe, it, expect } from 'vitest';
import { extractNextDataPrices } from '../productParser.js';

// #550 回归：Next.js + Shopify（Anker SOLIX）站点价格藏在 <script id="__NEXT_DATA__">，
// 此前 TS 爬虫只读 JSON-LD + DOM → 0 价格。本测试锁死解析行为。

function wrap(nextData: unknown): string {
  return `<!doctype html><html><head><script id="__NEXT_DATA__">${JSON.stringify(nextData)}</script></head><body></body></html>`;
}

describe('extractNextDataPrices', () => {
  it('提取 Anker 风格 __NEXT_DATA__ 的价格/折扣/货币/变体', () => {
    const r = extractNextDataPrices(wrap({
      props: {
        pageProps: {
          product: {
            handle: 'ankersolix-f2000',
            title: 'Anker SOLIX F2000',
            variants: [
              { id: 'gid://shopify/ProductVariant/1', title: 'Standard', price: 1599.0, compare_at_price: 1799.0, available: true, sku: 'F2000' },
              { id: 'gid://shopify/ProductVariant/2', title: 'With Extra Battery', price: 1999.0, compare_at_price: null, available: true, sku: 'F2000B' },
            ],
            priceRecord: { salePrice: 1599.0, compareAtPrice: 1799.0, price: 1799.0 },
            // Shopify 货币对象形态
            selectedVariant: { amount: 1599.0, currencyCode: 'USD' },
          },
        },
      },
    }));

    expect(r.price).toBe('1599');            // 起售价 = 变体最低价
    expect(r.compareAtPrice).toBe('1799');
    expect(r.originalPrice).toBe('1799');
    expect(r.currency).toBe('USD');
    expect(r.variants).toHaveLength(2);
    expect(r.variants?.[0].price).toBe(1599);
    expect(r.variants?.[1].price).toBe(1999);
  });

  it('无 __NEXT_DATA__ 时返回空对象（零副作用）', () => {
    expect(extractNextDataPrices('<html><body>no next data</body></html>')).toEqual({});
  });

  it('脚本内 JSON 损坏时不抛错，返回空对象', () => {
    const html = `<script id="__NEXT_DATA__">{bad json</script>`;
    expect(extractNextDataPrices(html)).toEqual({});
  });

  it('仅产品级 priceRecord、无 variants 时仍拿到价格', () => {
    const r = extractNextDataPrices(wrap({
      props: { pageProps: { product: { priceRecord: { salePrice: 899.0, compareAtPrice: 999.0, price: 999.0 } } } },
    }));
    expect(r.price).toBe('899');
    expect(r.compareAtPrice).toBe('999');
    expect(r.variants).toHaveLength(0);
  });
});
