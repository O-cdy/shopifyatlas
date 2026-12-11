import { useEffect, useState } from 'react';
import { REGION_LABELS, LOCALE_LABELS, inferSiteDisplayName } from '../../lib/display';
import type { DiscoveredSite } from '../../services/types';

/** P1：品牌组选项 —— 不再绑定写死的 BRAND_OPTIONS 字面量类型，
 *  URL 接入的新品牌由 CrawlManagement 动态构造同构对象。 */
export interface BrandOptionLike {
  value: string;
  label: string;
  color: string;
  brandId: number;
}

export interface MarketGroup {
  region: string;
  /** P3-A1：稳定 key（优先持久化 market_group，回退 brand:region） */
  key: string;
  /** P3-A1：持久化市场组标识（用于回退/调试） */
  marketGroup?: string | null;
  sites: DiscoveredSite[];
}
export interface BrandGroup {
  brand: BrandOptionLike;
  list: DiscoveredSite[];
  markets: MarketGroup[];
}

export interface SiteSelectionPanelProps {
  /* 折叠 / 加载 / 错误状态 */
  discoverExpanded: boolean;
  lastDiscoveredAt: string | null;
  sitesError: string | null;
  discovering: boolean;
  /* 是否有站点（对应原 sites.length > 0） */
  hasSites: boolean;
  /* 分组后的站点数据（品牌 → 市场 → 站点） */
  sitesByBrand: BrandGroup[];
  /* 已选站点 id 列表 */
  selectedSiteIds: number[];
  /* 已展开的品牌组 id 集合 */
  expandedBrands: Set<number>;
  /* 派生计数（用于底部统计摘要） */
  selectedSiteCount: number;
  selectedBrandCount: number;
  selectedRegionCount: number;
  activeSiteCount: number;
  discoveredRegionCount: number;
  brandGroupCount: number;
  /* 回调 */
  onToggleDiscoverExpanded: () => void;
  onDiscoverAll: () => void;
  onRetryDiscovery: () => void;
  onToggleBrandExpand: (brandId: number) => void;
  onDiscoverBrand: (brandId: number) => void;
  onToggleAllForBrand: (brandSites: DiscoveredSite[]) => void;
  onToggleMarket: (marketSites: DiscoveredSite[]) => void;
  onToggleSite: (id: number) => void;
  /* P3-A1：市场级折叠 + 站内搜索 */
  expandedMarkets: Set<string>;
  onToggleMarketExpand: (key: string) => void;
  searchText: string;
  onSearchChange: (v: string) => void;
  /* P3-A2：站点编辑/删除（由父组件管理异步 + toast） */
  onEditSite: (site: DiscoveredSite) => void;
  onDeleteSite: (site: DiscoveredSite) => void;
  /* P1：任意 Shopify URL 接入 */
  onDiscoverUrls: (urls: string[]) => void;
  urlDiscovering: boolean;
  urlDiscoverSummary: string | null;
  /** P0：限流/挑战冷却截止时间戳（ms），到点前禁止重复提交 */
  urlDiscoverCooldownUntil: number | null;
}

/* ==================== 发现目标区域面板（纯展示） ==================== */
export function SiteSelectionPanel({
  discoverExpanded,
  lastDiscoveredAt,
  sitesError,
  discovering,
  hasSites,
  sitesByBrand,
  selectedSiteIds,
  expandedBrands,
  selectedSiteCount,
  selectedBrandCount,
  selectedRegionCount,
  activeSiteCount,
  discoveredRegionCount,
  brandGroupCount,
  onToggleDiscoverExpanded,
  onDiscoverAll,
  onRetryDiscovery,
  onToggleBrandExpand,
  onDiscoverBrand,
  onToggleAllForBrand,
  onToggleMarket,
  onToggleSite,
  onDiscoverUrls,
  urlDiscovering,
  urlDiscoverSummary,
  urlDiscoverCooldownUntil,
  expandedMarkets,
  onToggleMarketExpand,
  searchText,
  onSearchChange,
  onEditSite,
  onDeleteSite,
}: SiteSelectionPanelProps) {
  // P1：URL 输入为面板局部状态（提交动作与结果展示由父组件管理）
  const [urlText, setUrlText] = useState('');
  const parsedUrls = urlText
    .split(/[\n,;]+/)
    .map(s => s.trim())
    .filter(Boolean);
  const [cooldownNow, setCooldownNow] = useState(() => Date.now());
  useEffect(() => {
    if (!urlDiscoverCooldownUntil) return;
    setCooldownNow(Date.now());
    const timer = setInterval(() => setCooldownNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [urlDiscoverCooldownUntil]);
  const retrySeconds = urlDiscoverCooldownUntil
    ? Math.max(0, Math.ceil((urlDiscoverCooldownUntil - cooldownNow) / 1000))
    : 0;

  return (
    <div className="card" style={{ padding: 'var(--card-padding)', marginBottom: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: discoverExpanded ? 12 : 0, cursor: 'pointer' }}
           onClick={onToggleDiscoverExpanded}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 18 }}>🔍</span>
          <h3 style={{ fontSize: 16, margin: 0 }}>发现目标区域</h3>
          {lastDiscoveredAt && (
            <span style={{ fontSize: 11, color: '#6b7280', background: '#f3f4f6', borderRadius: 10, padding: '2px 8px' }}>
              已扫描 {lastDiscoveredAt}
            </span>
          )}
        </div>
        <span style={{ fontSize: 12, color: '#6b7280', transition: 'transform 0.2s',
                        transform: discoverExpanded ? 'rotate(180deg)' : 'rotate(0deg)' }}>
          ▾
        </span>
      </div>

      {discoverExpanded && (
        <>
          <div style={{ fontSize: 12, color: '#6b7280', marginBottom: 12, lineHeight: 1.5 }}>
            启动爬取前，先扫描各品牌的全球站点。系统自动探测每个品牌在 US/EU/DE/JP/UK/AU 的可用站点，
            探测成功的站点会标记为「✓ 已验证可达」。下方按品牌分组列出每个站点，可勾选本次要爬取的具体站点。
          </div>

          {sitesError && !discovering && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12,
              padding: '8px 12px', borderRadius: 8, background: '#fef2f2', border: '1px solid #fecaca' }}>
              <span style={{ fontSize: 12, color: '#b91c1c', flex: 1 }}>加载站点/区域失败：{sitesError}</span>
              <button onClick={onRetryDiscovery}
                style={{ fontSize: 12, fontWeight: 600, color: '#b91c1c', background: '#fff',
                  border: '1.5px solid #fecaca', borderRadius: 6, padding: '4px 10px', cursor: 'pointer' }}>
                重试
              </button>
            </div>
          )}

          <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 14 }}>
            <button className="btn btn-primary"
                    onClick={onDiscoverAll}
                    disabled={discovering}
                    style={{ fontSize: 13 }}>
              {discovering ? '扫描中…' : '🔍 扫描全部品牌站点'}
            </button>
            <span style={{ fontSize: 11, color: '#9ca3af' }}>
              预计 30-60 秒（按品牌逐个探测区域站点的可达性）
            </span>
          </div>

          {/* P1（ShopifyAtlas）：任意 Shopify 站点 URL 接入 */}
          <div style={{ marginBottom: 14, padding: '10px 12px', borderRadius: 8,
            background: '#f8fafc', border: '1px dashed #cbd5e1' }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: '#334155', marginBottom: 6 }}>
              ➕ 接入任意 Shopify 站点
            </div>
            <div style={{ fontSize: 11, color: '#6b7280', marginBottom: 8, lineHeight: 1.5 }}>
              粘贴 Shopify 建站的店铺 URL（每行一个，最多 10 个）。系统会先校验平台，
              <strong>非 Shopify 站点将被拒绝</strong>；通过后自动发现其主站与多区域分站并加入下方清单。
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <textarea
                value={urlText}
                onChange={(e) => setUrlText(e.target.value)}
                placeholder={'https://www.example-store.com\nhttps://another-shopify-store.com'}
                rows={2}
                disabled={urlDiscovering}
                style={{ flex: 1, fontSize: 12, padding: '6px 10px', borderRadius: 6,
                  border: '1px solid #e2e8f0', resize: 'vertical', fontFamily: 'inherit',
                  color: '#1e293b', background: '#fff' }}
              />
              <button
                className="btn btn-primary"
                disabled={urlDiscovering || retrySeconds > 0 || parsedUrls.length === 0}
                onClick={() => { onDiscoverUrls(parsedUrls); setUrlText(''); }}
                style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
                {urlDiscovering ? '校验接入中…'
                  : retrySeconds > 0 ? `冷却中 ${retrySeconds}s`
                  : `接入 ${parsedUrls.length || ''} 个站点`}
              </button>
              {retrySeconds > 0 && (
                <div style={{ fontSize: 11, color: '#92400e', whiteSpace: 'nowrap', alignSelf: 'center' }}>
                  站点冷却中，约 {retrySeconds} 秒后可重试
                </div>
              )}
            </div>
            {urlDiscoverSummary && (
              <div style={{ marginTop: 8, fontSize: 11.5, color: '#334155', lineHeight: 1.6,
                padding: '6px 10px', borderRadius: 6, background: '#fff', border: '1px solid #e2e8f0',
                whiteSpace: 'pre-wrap' }}>
                {urlDiscoverSummary}
              </div>
            )}
          </div>

          {/* P3-A1：站内搜索（按 URL / 区域 / 语言过滤） */}
          {hasSites && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12 }}>
              <input
                value={searchText}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="搜索站点 URL / 区域 / 语言（如 ca、fr、bluetti）"
                style={{ flex: 1, fontSize: 12, padding: '7px 12px', borderRadius: 6,
                  border: '1px solid #e2e8f0', color: '#1e293b', background: '#fff' }}
              />
              {searchText && (
                <button onClick={() => onSearchChange('')}
                        style={{ fontSize: 12, color: '#6b7280', background: 'none',
                          border: '1px solid #e5e7eb', borderRadius: 6, padding: '7px 10px', cursor: 'pointer' }}>
                  清除
                </button>
              )}
            </div>
          )}

          {/* v5：站点级清单 — 品牌可折叠卡片 + 站点卡片式行 */}
          {hasSites ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {sitesByBrand.map(({ brand, list, markets }) => {
                const selectedCount = list.filter(s => selectedSiteIds.includes(s.id)).length;
                const expanded = expandedBrands.has(brand.brandId);
                const activeInBrand = list.filter(s => !!s.is_active).length;

                return (
                  <div key={brand.value}
                       style={{
                         border: `1.5px solid ${expanded ? brand.color : '#e5e7eb'}`,
                         borderRadius: 8, overflow: 'visible',
                         background: '#fff',
                         transition: 'border-color 0.2s, box-shadow 0.2s',
                         boxShadow: expanded ? `0 2px 8px ${brand.color}15` : '0 1px 3px rgba(0,0,0,0.04)',
                       }}>
                    {/* 品牌组标题栏（可点击折叠/展开）—— 紧凑版 */}
                    <div style={{
                      display: 'flex', alignItems: 'center', gap: 8, padding: '7px 14px',
                      cursor: 'pointer', userSelect: 'none',
                      background: expanded ? `${brand.color}08` : '#fafbfc',
                      borderBottom: expanded ? `1px solid ${brand.color}20` : 'none',
                      transition: 'background 0.2s',
                    }}
                         onClick={() => onToggleBrandExpand(brand.brandId)}>
                      <span style={{
                        fontSize: 10, color: '#9ca3af',
                        transition: 'transform 0.25s ease',
                        display: 'inline-flex', alignItems: 'center',
                        transform: expanded ? 'rotate(90deg)' : 'rotate(0deg)',
                      }}>▸</span>
                      <span style={{ width: 8, height: 8, borderRadius: '50%', background: brand.color, flexShrink: 0 }} />
                      <span style={{ fontWeight: 600, color: '#1e293b', fontSize: 13 }}>{brand.label}</span>
                      <span style={{ fontSize: 10.5, color: '#64748b', background: '#f1f5f9', borderRadius: 4, padding: '0 6px' }}>
                        {activeInBrand}/{list.length}
                      </span>
                      {selectedCount > 0 && (
                        <span style={{ fontSize: 10.5, color: '#fff', background: brand.color, borderRadius: 4, padding: '0 6px', fontWeight: 600 }}>
                          {selectedCount}
                        </span>
                      )}
                      <div style={{ marginLeft: 'auto', display: 'flex', gap: 6, alignItems: 'center' }}
                           onClick={(e) => e.stopPropagation()}>
                        <button onClick={() => onToggleAllForBrand(list)}
                                disabled={discovering}
                                style={{ fontSize: 10, fontWeight: 600, color: brand.color,
                                  background: 'none', border: `1px solid ${brand.color}40`,
                                  borderRadius: 4, padding: '2px 8px', cursor: discovering ? 'not-allowed' : 'pointer' }}>
                          {selectedCount === activeInBrand && selectedCount > 0 ? '全不选' : '全选'}
                        </button>
                        <button onClick={() => onDiscoverBrand(brand.brandId)}
                                disabled={discovering}
                                style={{ fontSize: 10, color: '#6b7280', background: 'none', border: '1px solid #e5e7eb',
                                  borderRadius: 4, padding: '2px 8px', cursor: discovering ? 'not-allowed' : 'pointer' }}>
                          重扫
                        </button>
                      </div>
                    </div>

                    {/* 站点列表（折叠动画）—— 用 grid-template-rows 0fr→1fr 实现，去掉 6000px 魔法数 */}
                    <div style={{
                      display: 'grid',
                      gridTemplateRows: expanded ? '1fr' : '0fr',
                      transition: 'grid-template-rows 0.35s ease',
                      overflow: 'hidden',
                    }}>
                      <div style={{
                        minHeight: 0,
                        overflow: 'hidden',
                        opacity: expanded ? 1 : 0,
                        transition: 'opacity 0.25s ease',
                        pointerEvents: expanded ? 'auto' : 'none',
                      }}>
                        <div style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(2, 1fr)',
                          gap: 4,
                          padding: '6px 10px 10px',
                        }}>
                      {markets.map(m => {
  const q = searchText.trim().toLowerCase();
  const matched = q
    ? m.sites.filter(s =>
        s.site_url.toLowerCase().includes(q) ||
        (s.region || '').toLowerCase().includes(q) ||
        (((s.locale && LOCALE_LABELS[s.locale]) || s.locale || '').toLowerCase().includes(q)))
    : m.sites;
  if (q && matched.length === 0) return null;
  const marketChecked = m.sites.length > 0 && m.sites.every(s => selectedSiteIds.includes(s.id));
  const marketSome = m.sites.some(s => selectedSiteIds.includes(s.id));
  // P2：优先取持久化树根（parent_site_id 为 null 的规范站），回退旧优先级（is_primary → en → 首个）
  const canonical = m.sites.find(s => s.parent_site_id == null && s.market_group != null)
    || m.sites.find(s => s.is_primary) || m.sites.find(s => (s.locale || '').startsWith('en')) || m.sites[0];
  const marketName = inferSiteDisplayName(canonical.site_url, brand.label.split('(')[0].trim(), m.region);
  const regionLabel = REGION_LABELS[m.region] || m.region;
  const reachableMarket = m.sites.some(s => s.is_active);
  const isMultiLang = m.sites.length > 1;
  const expanded = expandedMarkets.has(m.key);
  const localeBadges = expanded
    // 展开态：显示全部子站 locale（含 ES 等），用户可见每个子站 checkbox
    ? (q ? matched : m.sites).map(s => {
        const tag = s.locale && LOCALE_LABELS[s.locale] ? LOCALE_LABELS[s.locale] : (s.locale || '默认');
        return s.is_primary ? `${tag}·主` : tag;
      })
    // 折叠态：仅显示规范站（canonical）的 locale，避免「EN · ES」误导用户以为有两个不同站点
    : [(() => {
        const tag = canonical.locale && LOCALE_LABELS[canonical.locale] ? LOCALE_LABELS[canonical.locale] : (canonical.locale || '默认');
        return canonical.is_primary ? `${tag}·主` : tag;
      })()];
  return (
    <div key={m.key} style={{
      gridColumn: isMultiLang ? '1 / -1' : 'auto',
      display: 'flex', flexDirection: 'column', gap: 4,
      borderRadius: 6,
      border: `1.5px solid ${marketChecked ? brand.color : '#e5e7eb'}`,
      background: marketChecked ? `${brand.color}0c` : '#fff',
      overflow: 'hidden',
    }}>
      {/* 摘要行（始终可见）：折叠时即默认形态，解决平铺长滚动痛点 */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
        padding: '6px 10px', cursor: 'pointer', userSelect: 'none',
      }} onClick={() => onToggleMarketExpand(m.key)}>
        <span style={{ fontSize: 10, color: '#9ca3af', transform: expanded ? 'rotate(90deg)' : 'rotate(0deg)', transition: 'transform 0.2s' }}>▸</span>
        <input type="checkbox" checked={marketChecked}
               disabled={!reachableMarket}
               onClick={(e) => e.stopPropagation()}
               onChange={() => onToggleMarket(m.sites)}
               style={{ accentColor: brand.color, flexShrink: 0 }} />
        <span style={{ fontWeight: 600, color: '#1e293b', fontSize: 12.5 }}>{marketName}</span>
        <span style={{ fontSize: 9, color: '#0369a1', background: '#eff6ff', borderRadius: 3, padding: '0 4px', fontWeight: 500 }}>{regionLabel}</span>
        <span style={{ fontSize: 9, color: '#64748b', background: '#f1f5f9', borderRadius: 3, padding: '0 4px' }}>
          {localeBadges.join(' · ')}
        </span>
        <span style={{ fontSize: 9, color: marketChecked ? '#16a34a' : (marketSome ? '#d97706' : '#9ca3af'), fontWeight: 600, whiteSpace: 'nowrap' }}>
          {matched.length}/{m.sites.length}{marketChecked ? ' · 整站已选' : (marketSome ? ' · 部分语言' : '')}
        </span>
        {/* P3-A2：编辑 / 删除（stopPropagation 避免触发展开） */}
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 4, alignItems: 'center' }} onClick={(e) => e.stopPropagation()}>
          <button onClick={() => onEditSite(canonical)}
                  title="编辑站点"
                  style={{ fontSize: 9, color: '#6b7280', background: 'none', border: '1px solid #e5e7eb', borderRadius: 4, padding: '1px 6px', cursor: 'pointer' }}>
            编辑
          </button>
          <button onClick={() => onDeleteSite(canonical)}
                  title="删除站点"
                  style={{ fontSize: 9, color: '#dc2626', background: 'none', border: '1px solid #fecaca', borderRadius: 4, padding: '1px 6px', cursor: 'pointer' }}>
            删除
          </button>
        </div>
      </div>
      {/* 展开态：逐语言子站勾选（保持挂载，仅 CSS 隐藏，确保 DOM 可探测） */}
      <div style={{ display: expanded ? 'flex' : 'none', gap: 4, flexWrap: 'wrap', alignItems: 'center', padding: '2px 12px 8px' }}>
          {(q ? matched : m.sites).map(s => {
            const localeTag = s.locale && LOCALE_LABELS[s.locale] ? LOCALE_LABELS[s.locale] : (s.locale || '默认');
            const subChecked = selectedSiteIds.includes(s.id);
            const reachable = !!s.is_active;
            return (
              <label key={s.id} title={s.site_url}
                     onClick={(e) => e.stopPropagation()}
                     style={{ display: 'inline-flex', alignItems: 'center', gap: 3,
                       fontSize: 9.5, padding: '1px 5px', borderRadius: 4,
                       border: `1px solid ${subChecked ? brand.color : '#e5e7eb'}`,
                       background: subChecked ? `${brand.color}10` : '#f8fafc',
                       cursor: reachable ? 'pointer' : 'default', opacity: reachable ? 1 : 0.45 }}>
                <input type="checkbox" checked={subChecked} disabled={!reachable}
                       onChange={() => onToggleSite(s.id)}
                       style={{ accentColor: brand.color, width: 11, height: 11 }} />
                <span>{localeTag}</span>
                {s.is_primary && <span style={{ color: '#b45309', fontWeight: 600 }}>主</span>}
                <span style={{ color: reachable ? '#0369a1' : '#9ca3af', maxWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.site_url.replace(/^https?:\/\//, '')}</span>
              </label>
            );
          })}
        </div>
    </div>
  );
})}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* 统计摘要：同时给出「已选明细」与「整体覆盖」，不再只有黑盒数字 */}
              <div style={{ marginTop: 4, fontSize: 12, color: '#374151', background: '#f0f9ff', padding: '8px 12px', borderRadius: 8, lineHeight: 1.7 }}>
                已选 <strong style={{ color: '#0369a1' }}>{selectedSiteCount}</strong> 个站点
                （来自 <strong>{selectedBrandCount}</strong> 个品牌 · <strong>{selectedRegionCount}</strong> 个区域）
                <br />
                共发现 <strong>{activeSiteCount}</strong> 个活跃站点
                · 覆盖 <strong>{discoveredRegionCount}</strong> 个区域
                · 来自 <strong>{brandGroupCount}</strong> 个品牌
              </div>
            </div>
          ) : (
            <div style={{ padding: 20, textAlign: 'center', background: '#f9fafb', borderRadius: 8, border: '1px dashed #e5e7eb' }}>
              <span style={{ fontSize: 13, color: '#9ca3af' }}>
                尚未发现任何站点。点击上方「扫描全部品牌站点」开始探测。
              </span>
            </div>
          )}
        </>
      )}
    </div>
  );
}
