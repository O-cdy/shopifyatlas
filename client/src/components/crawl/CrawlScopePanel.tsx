import type { DiscoveredSite, RegionInfo, ProgressPayload } from '../../services/types';
import type { BrandOptionLike } from './SiteSelectionPanel';
import { CrawlProgress } from './CrawlProgress';

export interface DataTypeOption {
  value: string;
  label: string;
  hint: string;
}

export interface CrawlScopePanelProps {
  /** 已发现站点（>0 走站点级勾选，=0 走快速模式品牌/区域） */
  sites: DiscoveredSite[];
  /** 品牌维度调色板（来自 lib/display 单源） */
  brandOptions: BrandOptionLike[];
  /** 数据类型勾选项 */
  dataTypeOptions: DataTypeOption[];
  /* ---- 快速模式（仅在 sites 为空时可用） ---- */
  selectedBrands: string[];
  setSelectedBrands: React.Dispatch<React.SetStateAction<string[]>>;
  regions: RegionInfo[];
  selectedRegions: string[];
  setSelectedRegions: React.Dispatch<React.SetStateAction<string[]>>;
  /* ---- 数据类型（始终显示） ---- */
  selectedTypes: string[];
  setSelectedTypes: React.Dispatch<React.SetStateAction<string[]>>;
  /* ---- 操作 / 状态 ---- */
  starting: boolean;
  resuming: boolean;
  /** 活跃站点（is_active=true） */
  activeSites: DiscoveredSite[];
  /** 用户在 Step-1 勾选的站点 id */
  selectedSiteIds: number[];
  /** 存在 running/cancelled 检查点 → 显示「继续上次爬取」 */
  hasCheckpoint: boolean;
  handleStartCrawl: () => void;
  handleResumeCrawl: () => void;
  /* ---- 实时进度面板透传 ---- */
  wsProgress: ProgressPayload | null;
  /** M1-B1：爬取激活态（已启动但后端首条进度尚未推送）。WS 未连/首事件延迟时仍保面板可见。 */
  crawlActive?: boolean;
  brandProgress: Record<string, any>;
  isActiveBrand: (brand?: string) => boolean;
  handleCancelCrawl: () => void;
  fetchTasks: () => void;
  onNavigate?: (p: any) => void;
  cancelling: boolean;
  /** S4：出口代理是否已启用（用于 Cloudflare 拦截归因提示） */
  proxyEnabled?: boolean;
}

/* ==================== 爬取范围与类型（纯展示） ==================== */
export function CrawlScopePanel({
  sites,
  brandOptions,
  dataTypeOptions,
  selectedBrands,
  setSelectedBrands,
  regions,
  selectedRegions,
  setSelectedRegions,
  selectedTypes,
  setSelectedTypes,
  starting,
  resuming,
  activeSites,
  selectedSiteIds,
  hasCheckpoint,
  handleStartCrawl,
  handleResumeCrawl,
  wsProgress,
  crawlActive,
  brandProgress,
  isActiveBrand,
  handleCancelCrawl,
  fetchTasks,
  onNavigate,
  cancelling,
  proxyEnabled,
}: CrawlScopePanelProps) {
  return (
    <div className="card" style={{ padding: 'var(--card-padding)', marginBottom: 16 }}>
      <h3 style={{ fontSize: 16, margin: '0 0 12px' }}>爬取范围与类型</h3>

      {sites.length > 0 ? (
        <div style={{ fontSize: 13, color: '#374151', marginBottom: 12, lineHeight: 1.6 }}>
          在上方「发现目标区域」中勾选要爬取的具体站点（按品牌分组，可逐站或整品牌选择）。
          未勾选任何站点时，将使用下方快速模式按品牌 / 区域爬取。
        </div>
      ) : (
        <div style={{ fontSize: 13, color: '#6b7280', marginBottom: 12, lineHeight: 1.6 }}>
          尚未发现站点。可先展开上方「发现目标区域」扫描，或直接用下方快速模式爬取各品牌 US 主站。
        </div>
      )}

      {/* 快速模式（仅在尚未发现任何站点时显示） */}
      {sites.length === 0 && (
        <>
          <div style={{ marginBottom: 12 }}>
            <div style={{ fontSize: 13, fontWeight: 500, marginBottom: 8, color: '#374151' }}>选择目标品牌</div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {brandOptions.map((b) => (
                <label key={b.value}
                       style={{
                         display: 'flex', alignItems: 'center', gap: 6,
                         padding: '8px 14px', borderRadius: 8,
                         border: `2px solid ${selectedBrands.includes(b.value) ? b.color : '#e5e7eb'}`,
                         background: selectedBrands.includes(b.value) ? `${b.color}15` : 'white',
                         cursor: 'pointer', fontSize: 13, fontWeight: 500, userSelect: 'none',
                       }}>
                  <input type="checkbox"
                         checked={selectedBrands.includes(b.value)}
                         onChange={(e) => {
                           if (e.target.checked) setSelectedBrands(prev => [...prev, b.value]);
                           else setSelectedBrands(prev => prev.filter(x => x !== b.value));
                         }}
                         style={{ accentColor: b.color }} />
                  <span style={{ color: selectedBrands.includes(b.value) ? b.color : '#374151' }}>{b.label}</span>
                </label>
              ))}
            </div>
          </div>

          <div style={{ marginBottom: 12 }}>
            <div style={{ fontSize: 13, fontWeight: 500, marginBottom: 8, color: '#374151' }}>选择目标区域</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {regions.map((r) => {
                const checked = selectedRegions.includes(r.code);
                return (
                  <label key={r.code}
                         style={{
                           display: 'flex', alignItems: 'center', gap: 6,
                           padding: '8px 14px', borderRadius: 8,
                           border: `2px solid ${checked ? '#00A0E9' : '#e5e7eb'}`,
                           background: checked ? '#00A0E915' : 'white',
                           cursor: 'pointer', fontSize: 13, fontWeight: 500, userSelect: 'none',
                           color: checked ? '#00A0E9' : '#374151',
                         }}>
                    <input type="checkbox"
                           checked={checked}
                           onChange={(e) => {
                             if (e.target.checked) setSelectedRegions(prev => [...prev, r.code]);
                             else setSelectedRegions(prev => prev.filter(x => x !== r.code));
                           }}
                           style={{ accentColor: '#00A0E9' }} />
                    <span>{r.label}</span>
                    {r.productCount > 0 && (
                      <span style={{ fontSize: 10, color: '#16a34a', background: '#f0fdf4', borderRadius: 4, padding: '0 4px' }}>
                        {r.productCount} 条
                      </span>
                    )}
                  </label>
                );
              })}
            </div>
          </div>
        </>
      )}

      {/* 数据类型选择（始终显示） */}
      <div style={{ marginBottom: 12 }}>
        <div style={{ fontSize: 13, fontWeight: 500, marginBottom: 8, color: '#374151' }}>爬取数据类型</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {dataTypeOptions.map((t) => {
            const checked = selectedTypes.includes(t.value);
            return (
              <label key={t.value} title={t.hint}
                     style={{
                       display: 'flex', alignItems: 'center', gap: 6,
                       padding: '8px 14px', borderRadius: 8,
                       border: `2px solid ${checked ? '#00A0E9' : '#e5e7eb'}`,
                       background: checked ? '#00A0E915' : 'white',
                       cursor: 'pointer', fontSize: 13, fontWeight: 500, userSelect: 'none',
                       color: checked ? '#00A0E9' : '#374151',
                     }}>
                <input type="checkbox"
                       checked={checked}
                       onChange={(e) => {
                         if (e.target.checked) setSelectedTypes(prev => [...prev, t.value]);
                         else setSelectedTypes(prev => prev.filter(x => x !== t.value));
                       }}
                       style={{ accentColor: '#00A0E9' }} />
                <span>{t.label}</span>
              </label>
            );
          })}
        </div>
      </div>

      {/* 操作按钮行 */}
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <button className="btn btn-primary"
                onClick={handleStartCrawl}
                disabled={starting || (activeSites.length === 0 && selectedSiteIds.length === 0 && selectedBrands.length === 0)}>
          {/* #604：按钮文案分四档精确表达「实际生效范围」，与 toast 文案字段同源，避免认知分裂 */}
          {starting
            ? '启动中...'
            : selectedSiteIds.length > 0
              ? `启动爬取（已选 ${selectedSiteIds.length} 个站点${selectedBrands.length > 0 ? ` + ${selectedBrands.length} 品牌` : ''}）`
              : selectedBrands.length > 0
                ? `启动爬取（已选 ${selectedBrands.length} 个品牌）`
                : activeSites.length > 0
                  ? `启动爬取（全部 ${activeSites.length} 个活跃站点）`
                  : '启动爬取'}
        </button>
        {hasCheckpoint && (
          <button className="btn btn-outline" onClick={handleResumeCrawl} disabled={resuming}>
            {resuming ? '恢复中...' : '继续上次爬取'}
          </button>
        )}
        <span style={{ fontSize: 12, color: '#6b7280' }}>
          使用礼貌爬取策略（robots.txt 尊重 + 抖动延迟 + 指数退避）获取真实数据
        </span>
      </div>

      {/* E30 / M1-B1：实时进度面板 —— 解耦 WS 推送与爬取激活态。
          wsProgress 存在即渲染详情；仅 crawlActive（已启动但后端首条进度尚未推送）时渲染骨架屏，
          避免 WS 短暂未连 / 首条事件延迟导致面板「闪没」，缓解开局焦虑。 */}
      {wsProgress ? (
        <CrawlProgress
          wsProgress={wsProgress}
          brandProgress={brandProgress}
          isActiveBrand={isActiveBrand}
          onCancelCrawl={handleCancelCrawl}
          onRefreshTasks={fetchTasks}
          onNavigate={onNavigate}
          cancelling={cancelling}
          proxyEnabled={proxyEnabled}
        />
      ) : crawlActive ? (
        <div style={{
          marginTop: 16, padding: '14px 16px', background: '#f0f9ff',
          borderRadius: 10, border: '1px solid #bae6fd',
          display: 'flex', alignItems: 'center', gap: 12,
        }}>
          <span style={{
            width: 12, height: 12, borderRadius: '50%', background: '#00A0E9',
            animation: 'pulse-dot 1.2s ease-in-out infinite', display: 'inline-block',
          }} />
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 13.5, fontWeight: 700, color: '#0c4a6e' }}>爬取已启动，等待后端推送…</div>
            <div style={{ fontSize: 11.5, color: '#475569', marginTop: 1 }}>
              正在连接爬虫并发现目标站点，进度将实时出现在这里。
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
