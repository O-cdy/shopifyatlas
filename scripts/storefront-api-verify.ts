/**
 * 实证：Tier3 官方 Storefront API 连接器（#470）。
 * 三个关键面：
 *   1. **未配置 token 必须 0 行为变化**（isStorefrontEnabled=false，fetch 返回 null，不触网）；
 *   2. 品牌级 token 优先于全局；品牌名含空格/连字符时 env key 归一稳定；
 *   3. GraphQL → Shopify REST 形状的适配是**纯函数**，字段映射逐项对齐
 *      （价格 MoneyV2→字符串、gid→数字 id、selectedOptions→option1..3、images.nodes→[{src}]），
 *      否则复用 buildProductFromShopifyJson 时会静默丢字段。
 * 运行：tsx scripts/storefront-api-verify.ts
 */
import {
  brandEnvKey,
  gidToId,
  getStorefrontToken,
  isStorefrontEnabled,
  storefrontApiVersion,
  storefrontNodeToShopifyJson,
  fetchStorefrontProductsRaw,
} from '../server/src/crawler/storefrontApi.js';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, extra = ''): void {
  if (cond) {
    pass++;
    console.log(`  ✅ ${name}`);
  } else {
    fail++;
    console.log(`  ❌ ${name} ${extra}`);
  }
}
function withEnv(vars: Record<string, string | undefined>, fn: () => void | Promise<void>): void | Promise<void> {
  const keys = Object.keys(vars);
  const saved = keys.map((k) => [k, process.env[k]] as const);
  for (const k of keys) {
    if (vars[k] === undefined) delete process.env[k];
    else process.env[k] = vars[k] as string;
  }
  const restore = (): void => {
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  const r = fn();
  if (r instanceof Promise) return r.finally(restore);
  restore();
}

console.log('\n[Tier3 Storefront API · 门控与形状适配验证]');

// 1) env key 归一
check("brandEnvKey('Anker Solix') === 'ANKER_SOLIX'", brandEnvKey('Anker Solix') === 'ANKER_SOLIX', `实际=${brandEnvKey('Anker Solix')}`);
check("brandEnvKey('eco-flow') === 'ECO_FLOW'", brandEnvKey('eco-flow') === 'ECO_FLOW', `实际=${brandEnvKey('eco-flow')}`);
check("brandEnvKey('') === ''", brandEnvKey('') === '');

// 1.5) 品牌准入硬闸门（宪法 §6.8：Tier3 仅限本品，竞品即使配 token 也 no-op）
withEnv({ SHOPIFY_STOREFRONT_TOKEN: 'should-be-ignored-for-competitors' }, () => {
  check('竞品 Anker 即使配全局 token → isStorefrontEnabled 仍 false',
    isStorefrontEnabled('Anker Solix') === false, `实际=${isStorefrontEnabled('Anker Solix')}`);
  check('竞品 EcoFlow 即使配全局 token → false', isStorefrontEnabled('EcoFlow') === false);
  check('竞品 Jackery 即使配全局 token → false', isStorefrontEnabled('Jackery') === false);
  check('本品 Bluetti 配 token → true', isStorefrontEnabled('Bluetti') === true);
});
void (async () => {
  await withEnv({ SHOPIFY_STOREFRONT_TOKEN: 'ignored-for-competitor' }, async () => {
    const t0 = Date.now();
    const r = await fetchStorefrontProductsRaw({ base: 'https://example.invalid', brand: 'anker' });
    check('竞品配 token → fetch 仍瞬时返回 null（未触网）', r === null && Date.now() - t0 < 200,
      `r=${r} ms=${Date.now() - t0}`);
  });
})();

// 2) 门控
withEnv({ SHOPIFY_STOREFRONT_TOKEN: undefined, SHOPIFY_STOREFRONT_TOKEN_ANKER: undefined }, () => {
  check('未配置 → token null', getStorefrontToken('anker') === null);
  check('未配置 → isStorefrontEnabled false（零行为变化）', isStorefrontEnabled('anker') === false);
});
withEnv({ SHOPIFY_STOREFRONT_TOKEN: '   ', SHOPIFY_STOREFRONT_TOKEN_ANKER: undefined }, () => {
  check('全局 token 为空白 → 视为未配置', getStorefrontToken('anker') === null);
});
withEnv({ SHOPIFY_STOREFRONT_TOKEN: 'global-tok', SHOPIFY_STOREFRONT_TOKEN_ANKER: undefined }, () => {
  check('全局 token 生效', getStorefrontToken('anker') === 'global-tok');
});
withEnv({ SHOPIFY_STOREFRONT_TOKEN: 'global-tok', SHOPIFY_STOREFRONT_TOKEN_ANKER: 'brand-tok' }, () => {
  check('品牌级 token 优先于全局', getStorefrontToken('Anker') === 'brand-tok', `实际=${getStorefrontToken('Anker')}`);
  check('其它品牌回落全局', getStorefrontToken('jackery') === 'global-tok');
});

// 3) API 版本
withEnv({ SHOPIFY_STOREFRONT_API_VERSION: undefined }, () => {
  check('缺省 API 版本 2024-07', storefrontApiVersion() === '2024-07', `实际=${storefrontApiVersion()}`);
});
withEnv({ SHOPIFY_STOREFRONT_API_VERSION: '2025-01' }, () => {
  check('合法版本可覆盖', storefrontApiVersion() === '2025-01');
});
withEnv({ SHOPIFY_STOREFRONT_API_VERSION: 'latest' }, () => {
  check('非法版本回落缺省（防 404 端点）', storefrontApiVersion() === '2024-07', `实际=${storefrontApiVersion()}`);
});

// 4) gid 解析
check('gid → 数字 id', gidToId('gid://shopify/Product/12345') === '12345');
check('gid 变体 id', gidToId('gid://shopify/ProductVariant/999') === '999');
check('空值安全', gidToId(undefined) === '');

// 5) 形状适配（纯函数）
const node = {
  id: 'gid://shopify/Product/7001',
  title: 'AC200MAX Portable Power Station',
  handle: 'ac200max',
  descriptionHtml: '<p>2048Wh LiFePO4</p>',
  vendor: 'BLUETTI',
  productType: 'Power Station',
  tags: ['solar', 'lifepo4'],
  publishedAt: '2026-01-02T00:00:00Z',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-02-01T00:00:00Z',
  options: [{ name: 'Color' }, { name: 'Bundle' }],
  images: { nodes: [{ url: 'https://cdn/x1.jpg' }, { url: 'https://cdn/x2.jpg' }, { notUrl: 1 }] },
  variants: {
    nodes: [
      {
        id: 'gid://shopify/ProductVariant/9001',
        title: 'Black / Unit',
        sku: 'AC200MAX-BK',
        availableForSale: true,
        price: { amount: '1699.00', currencyCode: 'USD' },
        compareAtPrice: { amount: '1999.00' },
        selectedOptions: [{ name: 'Color', value: 'Black' }, { name: 'Bundle', value: 'Unit' }],
      },
      {
        id: 'gid://shopify/ProductVariant/9002',
        title: 'Black / +B230',
        sku: 'AC200MAX-B230',
        availableForSale: false,
        price: { amount: '2899.00', currencyCode: 'USD' },
        compareAtPrice: null,
        selectedOptions: [{ name: 'Color', value: 'Black' }, { name: 'Bundle', value: '+B230' }],
      },
    ],
  },
};
const rest = storefrontNodeToShopifyJson(node);
check('id 去 gid 前缀', rest.id === '7001', `实际=${rest.id}`);
check('descriptionHtml → body_html', rest.body_html === '<p>2048Wh LiFePO4</p>');
check('productType → product_type', rest.product_type === 'Power Station');
check('tags 为数组', Array.isArray(rest.tags) && rest.tags.length === 2);
check('options 归一为名称字符串数组（aggregateVariantOptions 契约）',
  JSON.stringify(rest.options) === JSON.stringify(['Color', 'Bundle']), `实际=${JSON.stringify(rest.options)}`);
check('images → [{src}] 且过滤无效项',
  rest.images.length === 2 && rest.images[0].src === 'https://cdn/x1.jpg', `实际=${JSON.stringify(rest.images)}`);
check('变体数 2', rest.variants.length === 2);
check('MoneyV2 → 字符串 price', rest.variants[0].price === '1699.00', `实际=${rest.variants[0].price}`);
check('compareAtPrice → compare_at_price', rest.variants[0].compare_at_price === '1999.00');
check('compareAtPrice 缺省 → null', rest.variants[1].compare_at_price === null);
check('variant id 去 gid', rest.variants[0].id === '9001');
check('selectedOptions → option1/option2',
  rest.variants[1].option1 === 'Black' && rest.variants[1].option2 === '+B230',
  `实际=${rest.variants[1].option1}/${rest.variants[1].option2}`);
check('option3 缺省为 null', rest.variants[0].option3 === null);
check('availableForSale → available', rest.variants[0].available === true && rest.variants[1].available === false);

// 6) 空/畸形节点不抛错（上游 GraphQL 可能返回部分字段）
const empty = storefrontNodeToShopifyJson({} as any);
check('空节点不抛错且字段齐备',
  empty.id === '' && Array.isArray(empty.variants) && Array.isArray(empty.images) && Array.isArray(empty.tags));

// 7) 未配置 token 时 fetch 立即返回 null（**不触网**）
void (async () => {
  await withEnv({ SHOPIFY_STOREFRONT_TOKEN: undefined, SHOPIFY_STOREFRONT_TOKEN_ANKER: undefined }, async () => {
    const t0 = Date.now();
    const r = await fetchStorefrontProductsRaw({ base: 'https://example.invalid', brand: 'anker' });
    check('未配置 token → 返回 null 且瞬时返回（未发起请求）', r === null && Date.now() - t0 < 200,
      `r=${r} ms=${Date.now() - t0}`);
  });
  console.log(`\n[结果] ${pass} 通过 / ${fail} 失败`);
  process.exitCode = fail > 0 ? 1 : 0;
})();
