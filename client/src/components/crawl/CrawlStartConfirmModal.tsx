/**
 * CrawlStartConfirmModal — 「全量爬取」确认对话框（阶段1 #448）。
 *
 * 复用 FormModal 外壳（点击遮罩/ESC/关闭按钮三要素齐备）。职责：
 *  1. 操作反馈：明确展示即将爬取的站点范围（"将爬取以下 N 个站点…"）
 *     + 按品牌分组可勾选（分批触发：用户可只选部分站点分批提交）。
 *  2. 请求压力控制：限流模式开关（1s/3s/5s），实时显示预估耗时（随间隔线性增长）。
 *  3. 范围修正：默认全选「全部已配置活跃站点」（跨所有区域、全品牌），
 *     而非仅四品牌主站（根因：此前 startCrawl 未传 siteIds → 后端 Path B 只取主站）。
 *
 * 正交性：本组件仅负责「选择 + 确认」，不发起请求；onConfirm 由 Dashboard 调 startCrawl。
 */
import { useEffect, useMemo, useState } from 'react';
import { FormModal, modalCancelBtnStyle, modalPrimaryBtnStyle } from '../shared/FormModal';
import type { ScopeBrandGroup } from '../../hooks/useCrawlScope';

export interface CrawlStartConfirmModalProps {
  open: boolean;
  onClose: () => void;
  onConfirm: (opts: { siteIds: number[]; regions: string[]; minGapMs?: number; count: number; types: string[] }) => void;
  groupedByBrand: ScopeBrandGroup[];
  estimateSeconds: (siteIds: number[], gapMs?: number) => number;
  loading?: boolean;
  error?: string | null;
}

const GAP_PRESETS: Array<{ label: string; ms: number }> = [
  { label: '1 秒', ms: 1000 },
  { label: '3 秒', ms: 3000 },
  { label: '5 秒', ms: 5000 },
];

// R2（#596）：让「全量爬取」支持选择数据类型，消除"永远只爬产品、吞掉博客意图"。
const CRAWL_TYPE_OPTIONS: Array<{ key: string; label: string; desc: string }> = [
  { key: 'product', label: '产品', desc: '商品、价格与变体' },
  { key: 'blog', label: '博客', desc: '内容营销 / SEO 文章' },
];

function formatEta(sec: number): string {
  if (sec <= 0) return '—';
  if (sec < 60) return `${sec} 秒`;
  if (sec < 3600) return `${Math.round(sec / 60)} 分钟`;
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return m > 0 ? `${h} 小时 ${m} 分` : `${h} 小时`;
}

export function CrawlStartConfirmModal({
  open, onClose, onConfirm, groupedByBrand, estimateSeconds, loading, error,
}: CrawlStartConfirmModalProps) {
  const allSiteIds = useMemo(
    () => groupedByBrand.flatMap((g) => g.sites.map((s) => s.id)),
    [groupedByBrand],
  );
  const [selected, setSelected] = useState<Set<number>>(new Set(allSiteIds));
  const [selectAll, setSelectAll] = useState(true);
  const [limitOn, setLimitOn] = useState(false);
  const [gapMs, setGapMs] = useState<number>(3000);
  // R2（#596）：数据类型勾选，默认产品+博客双选，消除"全量爬取从不爬博客"。
  const [types, setTypes] = useState<Set<string>>(new Set(['product', 'blog']));

  // 每次打开：默认全选「全部已配置活跃站点」，限流关闭（沿用服务端默认间隔）。
  useEffect(() => {
    if (open) {
      setSelected(new Set(allSiteIds));
      setSelectAll(true);
      setLimitOn(false);
      setGapMs(3000);
      setTypes(new Set(['product', 'blog']));
    }
  }, [open, allSiteIds]);

  const toggleSite = (id: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const toggleBrand = (group: ScopeBrandGroup) => {
    const ids = group.sites.map((s) => s.id);
    const allIn = ids.every((id) => selected.has(id));
    setSelected((prev) => {
      const next = new Set(prev);
      if (allIn) ids.forEach((id) => next.delete(id));
      else ids.forEach((id) => next.add(id));
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectAll) setSelected(new Set());
    else setSelected(new Set(allSiteIds));
    setSelectAll(!selectAll);
  };

  const toggleType = (key: string) => {
    setTypes((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };

  const selectedCount = selected.size;
  const selectedRegions = useMemo(() => {
    const set = new Set<string>();
    for (const g of groupedByBrand) for (const s of g.sites) if (selected.has(s.id)) set.add(s.region);
    return Array.from(set);
  }, [groupedByBrand, selected]);

  const currentGap = limitOn ? gapMs : 1000;
  const eta = estimateSeconds(Array.from(selected), currentGap);

  const allSelectedNow = allSiteIds.length > 0 && selectedCount === allSiteIds.length;
  const canConfirm = !loading && selectedCount > 0 && types.size > 0;

  const brandIndeterminate = (brand: string, el: HTMLInputElement | null) => {
    if (el) {
      const ids = (groupedByBrand.find((g) => g.brand === brand)?.sites.map((s) => s.id)) || [];
      el.indeterminate = ids.some((id) => selected.has(id)) && !ids.every((id) => selected.has(id));
    }
  };

  const handleConfirm = () => {
    if (!canConfirm) return;
    onConfirm({
      siteIds: Array.from(selected),
      regions: selectedRegions,
      minGapMs: limitOn ? gapMs : undefined,
      count: selectedCount,
      types: Array.from(types),
    });
  };

  if (!open) return null;

  return (
    <FormModal
      title="全量爬取确认"
      width={620}
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose} style={modalCancelBtnStyle} disabled={loading}>取消</button>
          <button onClick={handleConfirm} style={modalPrimaryBtnStyle} disabled={!canConfirm}>
            {loading ? '创建中…' : `确认爬取（${selectedCount} 个站点）`}
          </button>
        </>
      }
    >
      {error && (
        <div style={{ background: '#fef2f2', color: '#b91c1c', borderRadius: 6, padding: '8px 10px', fontSize: 12, marginBottom: 12 }}>
          站点加载失败：{error}
        </div>
      )}

      <div style={{ background: '#f0f9ff', border: '1px solid #bae6fd', borderRadius: 8, padding: '10px 12px', fontSize: 13, marginBottom: 14, lineHeight: 1.6 }}>
        将爬取以下 <strong>{selectedCount}</strong> 个站点
        （共配置 {allSiteIds.length} 个活跃站点 · 跨 {selectedRegions.length} 个区域 / {groupedByBrand.length} 个品牌）。
        分批触发：可仅勾选部分站点先爬，再重复操作剩余站点。
      </div>

      {/* 顶部全选 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
          <input type="checkbox" checked={allSelectedNow} onChange={toggleSelectAll} />
          全选 / 全不选
        </label>
        <span style={{ fontSize: 12, color: '#6b7280' }}>已选 {selectedCount} / {allSiteIds.length}</span>
      </div>

      {/* 按品牌分组勾选 */}
      <div style={{ maxHeight: 280, overflowY: 'auto', border: '1px solid #e5e7eb', borderRadius: 8, padding: 10, marginBottom: 14 }}>
        {groupedByBrand.length === 0 && (
          <div style={{ fontSize: 13, color: '#6b7280', textAlign: 'center', padding: 16 }}>
            暂无已配置的活跃站点。请先在「站点发现」中添加目标站点。
          </div>
        )}
        {groupedByBrand.map((g) => {
          const ids = g.sites.map((s) => s.id);
          const brandAll = ids.every((id) => selected.has(id));
          return (
            <div key={g.brand} style={{ marginBottom: 12 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, cursor: 'pointer', marginBottom: 6 }}>
                <input
                  type="checkbox"
                  checked={brandAll}
                  ref={(el) => brandIndeterminate(g.brand, el)}
                  onChange={() => toggleBrand(g)}
                />
                {g.brand}
                <span style={{ fontSize: 11, fontWeight: 400, color: '#9ca3af' }}>
                  （{g.regions.join('/')} · {g.sites.length} 站）
                </span>
              </label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, paddingLeft: 22 }}>
                {g.sites.map((s) => (
                  <label
                    key={s.id}
                    title={s.siteUrl}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 4, fontSize: 12,
                      background: selected.has(s.id) ? '#ecfeff' : '#f9fafb',
                      border: `1px solid ${selected.has(s.id) ? '#67e8f9' : '#e5e7eb'}`,
                      borderRadius: 6, padding: '3px 7px', cursor: 'pointer',
                    }}
                  >
                    <input type="checkbox" checked={selected.has(s.id)} onChange={() => toggleSite(s.id)} />
                    {s.host}
                    <span style={{ color: '#9ca3af' }}>{s.region}</span>
                    {s.isPrimary && <span style={{ color: '#0369a1', fontSize: 10 }}>主</span>}
                  </label>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {/* R2（#596）：数据类型选择 */}
      <div style={{ borderTop: '1px solid #f1f5f9', paddingTop: 12, marginBottom: 14 }}>
        <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>抓取数据类型</div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {CRAWL_TYPE_OPTIONS.map((t) => {
            const checked = types.has(t.key);
            return (
              <label
                key={t.key}
                style={{
                  display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer',
                  background: checked ? '#ecfeff' : '#f9fafb',
                  border: `1px solid ${checked ? '#67e8f9' : '#e5e7eb'}`,
                  borderRadius: 6, padding: '6px 10px',
                }}
              >
                <input type="checkbox" checked={checked} onChange={() => toggleType(t.key)} />
                <span>
                  {t.label}
                  <span style={{ fontSize: 11, fontWeight: 400, color: '#9ca3af', marginLeft: 4 }}>{t.desc}</span>
                </span>
              </label>
            );
          })}
        </div>
        {types.size === 0 && (
          <div style={{ marginTop: 6, fontSize: 12, color: '#dc2626' }}>请至少选择一种数据类型。</div>
        )}
      </div>

      {/* 限流模式 */}
      <div style={{ borderTop: '1px solid #f1f5f9', paddingTop: 12 }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
          <input type="checkbox" checked={limitOn} onChange={(e) => setLimitOn(e.target.checked)} />
          启用限流模式（降低请求压力，避免触发反爬）
        </label>
        {limitOn && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 10, paddingLeft: 8 }}>
            <span style={{ fontSize: 12, color: '#6b7280' }}>请求间隔：</span>
            {GAP_PRESETS.map((p) => (
              <label key={p.ms} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 13, cursor: 'pointer' }}>
                <input type="radio" name="gap" checked={gapMs === p.ms} onChange={() => setGapMs(p.ms)} />
                {p.label}
              </label>
            ))}
          </div>
        )}
        <div style={{ marginTop: 10, fontSize: 12, color: '#475569', paddingLeft: limitOn ? 8 : 0 }}>
          预估完成时间：<strong style={{ color: '#0369a1' }}>约 {formatEta(eta)}</strong>
          <span style={{ color: '#9ca3af' }}>（{selectedCount} 站点 × {currentGap}ms 间隔，仅供参考）</span>
        </div>
      </div>
    </FormModal>
  );
}
