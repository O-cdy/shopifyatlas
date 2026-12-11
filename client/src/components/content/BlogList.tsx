/**
 * 博客列表（读独立 blogs 表 + product_blogs 关联）
 *
 * B4（R-总-3）：自 pages/Products.tsx verbatim 搬移（BlogEditModal + BlogList + 类型 + langLabel），
 * 行为等价，无任何逻辑改动。BlogList 自带全部 state / 数据加载 / 批量删除 / 编辑弹窗。
 * P3（#380）：按领域从 components/products/ 迁至 components/content/（相对导入同层深度不变）。
 * F1（#381）：接入服务端分页（page/pageSize state → getBlogs 传参 → Pagination 组件渲染）。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getBlogs, updateBlog, deleteBlog, blogsExportUrl, batchDeleteBlogs } from '../../services/api';
import { EmptyState } from '../EmptyState';
import { ErrorState } from '../ErrorState';
import { LoadingSpinner } from '../LoadingSpinner';
import { toast } from '../toastStore';
import { useConfirm } from '../../hooks/useConfirm';
import { OverviewPanel, type DimensionConfig } from '../overview/OverviewPanel';
import { Pagination } from '../shared/Pagination';
import { BRAND_COLORS } from '../../utils/brandColors';
import { BlogCreateModal } from './BlogCreateModal';

interface BlogRow {
  id: number; brand_id: number; brand_name: string; region: string; region_label?: string;
  language: string; title: string | null; url: string; excerpt: string | null;
  published_at: string | null; site_id: number | null; site_locale: string | null;
}
interface BlogFacets {
  languages: Array<{ language: string; count: number }>;
  brands: Array<{ id: number; name: string; count: number }>;
  regions: Array<{ region: string; label: string; count: number }>;
}

const LANG_LABELS: Record<string, string> = {
  en: 'English', fr: 'Français', de: 'Deutsch', es: 'Español', it: 'Italiano',
  ja: '日本語', ko: '한국어', nl: 'Nederlands', pt: 'Português', sv: 'Svenska',
  da: 'Dansk', no: 'Norsk', fi: 'Suomi', pl: 'Polski', cs: 'Čeština', zh: '中文',
};
function langLabel(code: string): string {
  return LANG_LABELS[code] ? `${LANG_LABELS[code]} (${code})` : (code || '—');
}

// 博客概览维度（品牌 / 语言 / 区域）——验证 OverviewPanel 跨实体复用（P2 #375）。
const BLOG_DIMENSIONS: DimensionConfig<BlogRow>[] = [
  { key: 'brand', title: '品牌', accessor: (b) => b.brand_name || '—', colors: BRAND_COLORS, limit: 4 },
  { key: 'language', title: '语言', accessor: (b) => langLabel(b.language), colors: ['#0369a1', '#0891b2', '#0d9488', '#7c3aed', '#db2777', '#ea580c'], limit: 6 },
  { key: 'region', title: '区域', accessor: (b) => b.region_label || b.region || '—', colors: ['#0d9488', '#7c3aed', '#db2777', '#ea580c', '#ca8a04'], limit: 6 },
];

/** 博客编辑弹窗 */
function BlogEditModal({ blog, onClose, onSaved }: {
  blog: BlogRow; onClose: () => void; onSaved: (b: BlogRow) => void;
}) {
  const [form, setForm] = useState({
    title: blog.title || '', excerpt: blog.excerpt || '', url: blog.url || '',
    published_at: blog.published_at || '', language: blog.language || '',
  });
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm(prev => ({ ...prev, [k]: e.target.value }));

  const submit = async () => {
    if (!form.url.trim()) { toast.error('链接不能为空'); return; }
    setSaving(true);
    try {
      const res = await updateBlog(blog.id, form);
      toast.success('已保存');
      onSaved(res.data as BlogRow);
      onClose();
    } catch { /* toast handled */ }
    finally { setSaving(false); }
  };

  const label = { fontSize: 12, color: '#6b7280', marginBottom: 4, display: 'block' } as const;
  const input = { width: '100%', padding: '6px 8px', border: '1px solid #d1d5db', borderRadius: 6, fontSize: 13, fontFamily: 'inherit' } as const;

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div onClick={e => e.stopPropagation()} style={{ background: '#fff', borderRadius: 10, padding: 20, width: 520, maxWidth: '92vw', maxHeight: '88vh', overflowY: 'auto', boxShadow: '0 12px 40px rgba(0,0,0,0.18)' }}>
        <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 14 }}>编辑博客</div>
        <div style={{ marginBottom: 12 }}>
          <label style={label}>标题</label>
          <input value={form.title} onChange={set('title')} style={input} />
        </div>
        <div style={{ marginBottom: 12 }}>
          <label style={label}>链接 URL *</label>
          <input value={form.url} onChange={set('url')} style={input} />
        </div>
        <div style={{ marginBottom: 12 }}>
          <label style={label}>摘要</label>
          <textarea value={form.excerpt} onChange={set('excerpt')} rows={3} style={input} />
        </div>
        <div style={{ display: 'flex', gap: 12, marginBottom: 18 }}>
          <div style={{ flex: 1 }}>
            <label style={label}>发布时间</label>
            <input value={form.published_at} onChange={set('published_at')} placeholder="YYYY-MM-DD" style={input} />
          </div>
          <div style={{ flex: 1 }}>
            <label style={label}>语言码</label>
            <input value={form.language} onChange={set('language')} placeholder="en / fr / de" style={input} />
          </div>
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button onClick={onClose} disabled={saving}
                  style={{ padding: '7px 16px', borderRadius: 6, border: '1px solid #d1d5db', background: '#fff', cursor: 'pointer', fontSize: 13 }}>取消</button>
          <button onClick={submit} disabled={saving}
                  style={{ padding: '7px 16px', borderRadius: 6, border: 'none', background: '#00A0E9', color: '#fff', cursor: 'pointer', fontSize: 13 }}>
            {saving ? '保存中…' : '保存'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function BlogList() {
  const [filters, setFilters] = useState({ brand: '', region: '', language: '', q: '' });
  const [rows, setRows] = useState<BlogRow[]>([]);
  const [facets, setFacets] = useState<BlogFacets>({ languages: [], brands: [], regions: [] });
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState<BlogRow | null>(null);
  // 阶段3(T1/P-CRUD-1)：手动新增博客弹窗
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [batchDeleting, setBatchDeleting] = useState(false);
  const [overviewOpen, setOverviewOpen] = useState(false);
  /** 阶段5(#430)：加载失败错误态（此前静默吞错，误以为「无博客」） */
  const [loadError, setLoadError] = useState<string | null>(null);

  /* F1 分页状态 */
  const [page, setPage] = useState(1);
  const [pageSize, setPageSizeState] = useState(20);

  /** P2-b：翻页 / 每页条数 / 筛选切换后平滑滚动到列表区顶部（与 Products 一致）；
   *  scroll-margin-top 避开 56px 的 sticky 页头，避免被遮挡。 */
  const listRef = useRef<HTMLDivElement>(null);
  const scrollListToTop = useCallback(() => {
    requestAnimationFrame(() => listRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }));
  }, []);

  /* F3 视图模式 */
  const [viewMode, setViewMode] = useState<'table' | 'card'>('table');

  /* F4 月份折叠分组 */
  const [collapsedMonths, setCollapsedMonths] = useState<Set<string>>(new Set());

  /** 按发布月份分组（key: "YYYY-MM"，按月份降序） */
  const groupedByMonth = useMemo(() => {
    const groups: Map<string, BlogRow[]> = new Map();
    for (const row of rows) {
      const m = (row.published_at || 'unknown').substring(0, 7); // YYYY-MM
      if (!groups.has(m)) groups.set(m, []);
      groups.get(m)!.push(row);
    }
    // 按月份降序（最新的在前）
    const sorted = Array.from(groups.entries()).sort(([a], [b]) => b.localeCompare(a));
    return sorted;
  }, [rows]);

  const toggleMonth = (m: string) => {
    setCollapsedMonths(prev => {
      const s = new Set(prev);
      if (s.has(m)) s.delete(m); else s.add(m);
      return s;
    });
  };

  const buildParams = useCallback(() => {
    const p: Record<string, any> = {};
    if (filters.brand) p.brand = filters.brand;
    if (filters.region) p.region = filters.region;
    if (filters.language) p.language = filters.language;
    if (filters.q.trim()) p.q = filters.q.trim();
    return p;
  }, [filters]);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      /* F1: 传 page + pageSize 启用服务端分页（替代原 pageSize:500 全量拉取） */
      const res = await getBlogs({ ...buildParams(), page, pageSize });
      setRows(res?.data || []);
      setTotal(res?.meta?.total || 0);
      if (res?.facets) setFacets(res.facets);
    } catch (e: any) {
      console.error('加载博客失败:', e);
      setLoadError(e?.message || '加载博客失败');
      toast.error('加载博客失败，请检查后端服务是否运行');
      setRows([]);
      setTotal(0);
    } finally { setLoading(false); }
  }, [buildParams, page, pageSize]);

  useEffect(() => { load(); }, [load]);

  const { confirm, dialog } = useConfirm();

  const handleDelete = (b: BlogRow) => {
    confirm({
      title: '删除博客',
      message: `确认删除博客「${b.title || b.url}」？此操作不可撤销。`,
      danger: true,
      onConfirm: async () => {
        setBusyId(b.id);
        try {
          await deleteBlog(b.id);
          toast.success('已删除');
          setRows(prev => prev.filter(x => x.id !== b.id));
          setTotal(t => Math.max(0, t - 1));
        } finally { setBusyId(null); }
      },
    });
  };

  const handleExport = () => {
    if (total === 0) { toast.error('当前无可导出的博客'); return; }
    window.open(blogsExportUrl(buildParams()), '_blank');
  };

  const toggleSelect = (id: number) => {
    setSelectedIds(prev => { const s = new Set(prev); if (s.has(id)) s.delete(id); else s.add(id); return s; });
  };
  const toggleSelectAll = () => {
    setSelectedIds(prev => {
      if (prev.size === rows.length) return new Set();
      return new Set(rows.map(r => r.id));
    });
  };
  // 筛选条件变化时清空选中 + 重置到第 1 页 + 回到列表顶部
  useEffect(() => { setSelectedIds(new Set()); setPage(1); scrollListToTop(); }, [filters, scrollListToTop]);

  /* F1/F2: 每页条数切换时重置到第 1 页 */
  const handlePageSizeChange = useCallback((newSize: number) => {
    setPageSizeState(newSize);
    setPage(1);
  }, []);

  const handleBatchDelete = () => {
    if (selectedIds.size === 0) return;
    confirm({
      title: '批量删除博客',
      message: `确认删除已选中的 ${selectedIds.size} 条博客？此操作不可撤销。`,
      danger: true,
      onConfirm: async () => {
        setBatchDeleting(true);
        try {
          const res = await batchDeleteBlogs(Array.from(selectedIds));
          if (res?.data?.deleted > 0) {
            toast.success(`已删除 ${res.data.deleted} 条`);
            setRows(prev => prev.filter(r => !selectedIds.has(r.id)));
            setTotal(t => Math.max(0, t - res.data.deleted));
            setSelectedIds(new Set());
          } else {
            toast.warning('未找到可删除的记录');
          }
        } finally { setBatchDeleting(false); }
      },
    });
  };

  const selBase = { padding: '5px 8px', border: '1px solid #d1d5db', borderRadius: 6, fontSize: 12, background: '#fff' } as const;
  const badge = (bg: string, color: string, border: string) => ({
    display: 'inline-block', padding: '1px 8px', borderRadius: 999, fontSize: 11,
    background: bg, color, border: `1px solid ${border}`,
  } as const);

  return (
    <div>
      {/* 概览摘要条（通用 OverviewPanel 跨实体复用：品牌 / 语言 / 区域分布） */}
      {rows.length > 0 && (
        <OverviewPanel
          items={rows}
          dimensions={BLOG_DIMENSIONS}
          open={overviewOpen}
          onToggle={() => setOverviewOpen(o => !o)}
          heroLabel="条博客"
        />
      )}

      {/* 筛选栏 */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 12 }}>
        <select style={selBase} value={filters.brand} onChange={e => setFilters(f => ({ ...f, brand: e.target.value }))}>
          <option value="">全部品牌</option>
          {facets.brands.map(b => <option key={b.id} value={b.id}>{b.name}（{b.count}）</option>)}
        </select>
        <select style={selBase} value={filters.language} onChange={e => setFilters(f => ({ ...f, language: e.target.value }))}>
          <option value="">全部语言</option>
          {facets.languages.map(l => <option key={l.language} value={l.language}>{langLabel(l.language)}（{l.count}）</option>)}
        </select>
        <select style={selBase} value={filters.region} onChange={e => setFilters(f => ({ ...f, region: e.target.value }))}>
          <option value="">全部区域</option>
          {facets.regions.map(r => <option key={r.region} value={r.region}>{r.label}（{r.count}）</option>)}
        </select>
        <input style={{ ...selBase, minWidth: 180 }} placeholder="搜索标题 / 链接 / 摘要"
               value={filters.q} onChange={e => setFilters(f => ({ ...f, q: e.target.value }))} />
        {(filters.brand || filters.region || filters.language || filters.q) && (
          <button onClick={() => setFilters({ brand: '', region: '', language: '', q: '' })}
                  style={{ ...selBase, cursor: 'pointer', color: '#6b7280' }}>重置</button>
        )}
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
          {/* F3 视图切换 */}
          <button
            onClick={() => setViewMode(m => m === 'table' ? 'card' : 'table')}
            title={viewMode === 'table' ? '切换到卡片视图' : '切换到表格视图'}
            style={{
              padding: '4px 8px', borderRadius: 6, border: '0.5px solid #d1d5db',
              background: '#fff', cursor: 'pointer', fontSize: 11, color: '#6b7280',
              display: 'flex', alignItems: 'center', gap: 4,
            }}
          >
            {viewMode === 'table' ? (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/>
                <rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>
              </svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="3" y1="6" x2="21" y="6"/><line x1="3" y1="12" x2="21" y="12"/><line x1="3" y1="18" x2="21" y="18"/>
              </svg>
            )}
            {viewMode === 'table' ? '卡片' : '表格'}
          </button>
          <span style={{ fontSize: 12, color: '#9ca3af' }}>共 {total} 条</span>
          {selectedIds.size > 0 && (
            <button onClick={handleBatchDelete} disabled={batchDeleting}
                    style={{ padding: '6px 14px', borderRadius: 6, border: '1px solid #dc2626', background: '#fff', color: '#dc2626', cursor: batchDeleting ? 'not-allowed' : 'pointer', fontSize: 12, fontWeight: 500 }}>
              {batchDeleting ? `删除中…` : `批量删除（${selectedIds.size}）`}
            </button>
          )}
          <button onClick={handleExport}
                  style={{ padding: '6px 14px', borderRadius: 6, border: '1px solid #00A0E9', background: '#fff', color: '#00A0E9', cursor: 'pointer', fontSize: 12, fontWeight: 500 }}>
            导出 CSV
          </button>
          {/* 阶段3(T1/P-CRUD-1)：手动新增博客入口 */}
          <button onClick={() => setCreating(true)} title="手动新增博客（不经爬取）"
                  style={{ padding: '6px 14px', borderRadius: 6, border: '1px solid #00A0E9', background: '#00A0E9', color: '#fff', cursor: 'pointer', fontSize: 12, fontWeight: 500 }}>
            ＋ 新增博客
          </button>
        </div>
      </div>

      {loading ? (
        <div style={{ padding: 40, textAlign: 'center' }}><LoadingSpinner /></div>
      ) : loadError ? (
        <div style={{ padding: 40, textAlign: 'center' }}>
          <ErrorState
            title="加载博客失败"
            description="无法获取博客列表，请检查后端服务是否在运行，或点击重试。"
            detail={loadError}
            actionLabel="重试"
            onAction={load}
          />
        </div>
      ) : rows.length === 0 ? (
        <div style={{ padding: 40, textAlign: 'center' }}>
          <EmptyState
            title="暂无博客数据"
            description="当前筛选条件下没有博客。爬取时勾选「博客」内容类型后，各语言站点的博客会自动入库到独立 blogs 表。"
            icon={
              <svg width="48" height="48" viewBox="0 0 64 64" fill="none">
                <rect x="14" y="10" width="36" height="44" rx="4" stroke="#e5e7eb" strokeWidth="2" fill="#f9fafb" />
                <path d="M22 20h20M22 28h16M22 36h12" stroke="#d1d5db" strokeWidth="2" strokeLinecap="round" />
              </svg>
            }
          />
        </div>
      ) : (
        <div ref={listRef} style={{ scrollMarginTop: 'var(--header-height, 56px)' }}>
        {/* F3 表格视图 */}
        {viewMode === 'table' && (
        <div className="table-scroll" style={{ overflow: 'auto', maxHeight: 460 }}>
          <table className="data-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ background: '#f9fafb', borderBottom: '2px solid #e5e7eb' }}>
                <th style={{ padding: '10px 12px', textAlign: 'center', width: 40, position: 'sticky', top: 0, zIndex: 2, background: '#f9fafb' }}>
                  <input type="checkbox" checked={rows.length > 0 && selectedIds.size === rows.length}
                         onChange={toggleSelectAll}
                         style={{ cursor: 'pointer' }} />
                </th>
                <th style={{ padding: '10px 12px', textAlign: 'left', position: 'sticky', top: 0, zIndex: 2, background: '#f9fafb' }}>品牌</th>
                <th style={{ padding: '10px 12px', textAlign: 'left', position: 'sticky', top: 0, zIndex: 2, background: '#f9fafb' }}>标题</th>
                <th style={{ padding: '10px 12px', textAlign: 'center', position: 'sticky', top: 0, zIndex: 2, background: '#f9fafb' }}>语言</th>
                <th style={{ padding: '10px 12px', textAlign: 'center', position: 'sticky', top: 0, zIndex: 2, background: '#f9fafb' }}>区域</th>
                <th style={{ padding: '10px 12px', textAlign: 'center', position: 'sticky', top: 0, zIndex: 2, background: '#f9fafb' }}>发布时间</th>
                <th style={{ padding: '10px 12px', textAlign: 'left', position: 'sticky', top: 0, zIndex: 2, background: '#f9fafb' }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {groupedByMonth.map(([month, monthRows]) => (
                <>
                {/* F4 月份折叠表头 */}
                <tr
                  onClick={() => toggleMonth(month)}
                  style={{
                    background: '#f0f9ff', borderBottom: '2px solid #bfdbfe',
                    cursor: 'pointer', userSelect: 'none',
                  }}
                >
                  <td colSpan={7} style={{ padding: '6px 12px', fontSize: 11, fontWeight: 500, color: '#0369a1' }}>
                    <span style={{ marginRight: 8 }}>{collapsedMonths.has(month) ? '▶' : '▼'}</span>
                    {month === 'unknown' ? '未知日期' : month}
                    <span style={{ marginLeft: 8, fontWeight: 400, color: '#6b7280' }}>({monthRows.length} 条)</span>
                  </td>
                </tr>
                {!collapsedMonths.has(month) && monthRows.map(b => (
                <tr key={b.id} style={{ borderBottom: '1px solid #f3f4f6', background: selectedIds.has(b.id) ? '#fefce8' : undefined }}>
                  <td style={{ padding: '10px 12px', textAlign: 'center' }}>
                    <input type="checkbox" checked={selectedIds.has(b.id)} onChange={() => toggleSelect(b.id)}
                           style={{ cursor: 'pointer' }} />
                  </td>
                  <td style={{ padding: '10px 12px', fontSize: 12 }}>{b.brand_name || '—'}</td>
                  <td style={{ padding: '10px 12px', maxWidth: 320 }}>
                    <span style={{ fontWeight: 500 }}>{b.title || '（无标题）'}</span>
                    {b.excerpt && (
                      <div style={{ fontSize: 11, color: '#6b7280', marginTop: 2, lineHeight: 1.4 }}>
                        {b.excerpt.slice(0, 120) + (b.excerpt.length > 120 ? '…' : '')}
                      </div>
                    )}
                  </td>
                  <td style={{ padding: '10px 12px', textAlign: 'center', fontSize: 12 }}>
                    <span style={badge('#eff6ff', '#0369a1', '#bfdbfe')}>{b.language || '—'}</span>
                  </td>
                  <td style={{ padding: '10px 12px', textAlign: 'center', fontSize: 12, color: '#6b7280' }}>
                    {b.region_label || b.region}
                  </td>
                  <td style={{ padding: '10px 12px', textAlign: 'center', fontSize: 12, color: '#6b7280' }}>
                    {b.published_at || '—'}
                  </td>
                  <td style={{ padding: '10px 12px', whiteSpace: 'nowrap' }}>
                    {b.url && (
                      <a href={b.url} target="_blank" rel="noreferrer"
                         style={{ color: '#00A0E9', fontSize: 12, marginRight: 10 }}>原文 →</a>
                    )}
                    <button onClick={() => setEditing(b)}
                            style={{ background: 'none', border: 'none', color: '#0369a1', cursor: 'pointer', fontSize: 12, marginRight: 8 }}>编辑</button>
                    <button onClick={() => handleDelete(b)} disabled={busyId === b.id}
                            style={{ background: 'none', border: 'none', color: '#dc2626', cursor: 'pointer', fontSize: 12 }}>
                      {busyId === b.id ? '删除中…' : '删除'}
                    </button>
                  </td>
                </tr>
                ))}
                </>
              ))}
            </tbody>
          </table>
        </div>
        )}

        {/* F3 卡片视图 */}
        {viewMode === 'card' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxHeight: 460, overflow: 'auto', padding: '4px 0' }}>
          {groupedByMonth.map(([month, monthRows]) => (
            <div key={month}>
              {/* F4 月份折叠标题（卡片模式） */}
              <div
                onClick={() => toggleMonth(month)}
                style={{
                  background: '#f0f9ff', borderRadius: 6, padding: '5px 10px',
                  fontSize: 11, fontWeight: 500, color: '#0369a1',
                  cursor: 'pointer', userSelect: 'none', display: 'flex', alignItems: 'center', gap: 6,
                }}
              >
                <span>{collapsedMonths.has(month) ? '▶' : '▼'}</span>
                <span>{month === 'unknown' ? '未知日期' : month}</span>
                <span style={{ fontWeight: 400, color: '#6b7280' }}>({monthRows.length})</span>
              </div>
              {!collapsedMonths.has(month) && (
              <div className="grid-cards" style={{
                gap: 10, marginTop: 8,
              }}>
                {monthRows.map(b => (
            <div key={b.id} style={{
              background: '#fff', border: '0.5px solid #e5e7eb', borderRadius: 8,
              padding: '10px 12px', transition: 'border-color .15s',
              cursor: 'default',
            }}
            onMouseEnter={e => { e.currentTarget.style.borderColor = '#93c5fd'; }}
            onMouseLeave={e => { e.currentTarget.style.borderColor = '#e5e7eb'; }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <span style={{
                  fontSize: 10, background: '#eff6ff', color: '#0369a1',
                  padding: '1px 8px', borderRadius: 999, border: '1px solid #bfdbfe',
                }}>{b.brand_name || '—'}</span>
                <span style={{ fontSize: 10, color: '#9ca3af' }}>
                  {b.published_at ? b.published_at.substring(0, 10) : '—'}
                </span>
              </div>
              <p style={{ margin: 0, fontSize: 12, fontWeight: 500, lineHeight: 1.5, color: '#111827' }}>
                {b.title || '（无标题）'}
              </p>
              {b.excerpt && (
                <div style={{ fontSize: 11, color: '#6b7280', marginTop: 4, lineHeight: 1.4 }}>
                  {b.excerpt.slice(0, 100) + (b.excerpt.length > 100 ? '…' : '')}
                </div>
              )}
              <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                <span style={{
                  fontSize: 10, background: '#ecfdf5', color: '#047857',
                  padding: '1px 6px', borderRadius: 4, border: '1px solid #a7f3d0',
                }}>{b.language || '—'}</span>
                <span style={{ fontSize: 10, color: '#9ca3af' }}>
                  {b.region_label || b.region || '—'}
                </span>
              </div>
              <div style={{ display: 'flex', gap: 8, marginTop: 8, paddingTop: 8, borderTop: '0.5px solid #f3f4f6' }}>
                {b.url && (
                  <a href={b.url} target="_blank" rel="noreferrer"
                     style={{ fontSize: 11, color: '#00A0E9' }}>原文 →</a>
                )}
                <button onClick={() => setEditing(b)}
                        style={{ background: 'none', border: 'none', color: '#0369a1', cursor: 'pointer', fontSize: 11 }}>编辑</button>
                <button onClick={() => handleDelete(b)} disabled={busyId === b.id}
                        style={{ background: 'none', border: 'none', color: '#dc2626', cursor: 'pointer', fontSize: 11 }}>
                  {busyId === b.id ? '删除中…' : '删除'}
                </button>
              </div>
            </div>
                ))}
              </div>
              )}
            </div>
          ))}
        </div>
        )}

        {/* F1 分页栏 */}
        {!loading && total > 0 && (
          <Pagination
            current={page}
            total={Math.ceil(total / pageSize)}
            pageSize={pageSize}
            totalItems={total}
            onChange={(p) => { setPage(p); scrollListToTop(); }}
            onPageSizeChange={(sz) => { handlePageSizeChange(sz); scrollListToTop(); }}
          />
        )}
      </div>
      )}

      {creating && (
        <BlogCreateModal
          onClose={() => setCreating(false)}
          onCreated={() => { setPage(1); load(); }}
        />
      )}
      {editing && (
        <BlogEditModal
          blog={editing}
          onClose={() => setEditing(null)}
          onSaved={(updated) => setRows(prev => prev.map(x => x.id === updated.id ? updated : x))}
        />
      )}
      {dialog}
    </div>
  );
}
