/**
 * 报告中心页面 - 改进版
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { getReports, generateReport, deleteReport, batchDeleteReports, getAnalyses, updateReport } from '../services/api';
import type { Report } from '../services/types';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { LoadingSpinner } from '../components/LoadingSpinner';
import { PageHeader } from '../components/PageHeader';
import { StatusBadge } from '../components/StatusBadge';
import { EditableCell } from '../components/products/EditableCell';
import { toast } from '../components/toastStore';
import { useConfirm } from '../hooks/useConfirm';
import { ReportCreateModal } from '../components/reports/ReportCreateModal';
import { Pagination } from '../components/shared/Pagination';
import { usePipelineDone } from '../store/crawlProgressStore';
import { formatDate } from '../lib/display';

/** 报告列表每页条数（单一常量，翻页器与请求共用，根除 N10 时代的写死 50 散点） */
const REPORTS_PAGE_SIZE = 50;

const FORMAT_ICON: Record<string, string> = {
  html: '🌐',
  pdf: '📄',
  md: '📝',
};

/** CR5-1：报告状态可选项（内联改状态用）。当前值若不在列表内会动态补入，避免下拉空白。 */
const REPORT_STATUS_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'manual', label: '手动登记' },
  { value: 'generated', label: '已生成' },
  { value: 'completed', label: '已完成' },
  { value: 'draft', label: '草稿' },
  { value: 'published', label: '已发布' },
  { value: 'archived', label: '已归档' },
];

/** 服务端 PDF 实际降级为 HTML（puppeteer 未接入），统一显示为 PDF 并标注降级 */
function displayFormat(fmt: string): { icon: string; label: string; degraded: boolean } {
  if (fmt === 'pdf-html') return { icon: FORMAT_ICON.pdf, label: 'PDF (HTML 降级)', degraded: true };
  return { icon: FORMAT_ICON[fmt] || FORMAT_ICON.pdf, label: fmt.toUpperCase(), degraded: false };
}

interface ReportsProps {
  onNavigate?: (page: any) => void;
}

export function Reports({ onNavigate }: ReportsProps) {
  const [reports, setReports] = useState<Report[]>([]);
  const [pagination, setPagination] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [batchDeleting, setBatchDeleting] = useState(false);
  const [analysisId, setAnalysisId] = useState<number | null | undefined>(undefined);
  const [analyses, setAnalyses] = useState<any[]>([]);
  /** P2-c：报告加载失败错误态 */
  const [loadError, setLoadError] = useState<string | null>(null);
  // 阶段3(T1/P-CRUD-1)：手动新增报告记录弹窗
  const [createModalOpen, setCreateModalOpen] = useState(false);

  /** P2-b：翻页 / 来源分析筛选切换后平滑滚动到列表区顶部（与 Products 一致）；
   *  scroll-margin-top 避开 56px 的 sticky 页头。 */
  const listRef = useRef<HTMLDivElement>(null);
  const scrollListToTop = useCallback(() => {
    requestAnimationFrame(() => listRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }));
  }, []);

  const fetchReports = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getReports(page, REPORTS_PAGE_SIZE, analysisId);
      setReports(data?.data || []);
      setPagination(data);
      setLoadError(null);
    } catch (error: any) {
      console.error('加载报告失败:', error);
      setLoadError(error?.message || '加载报告失败');
    } finally {
      setLoading(false);
    }
  }, [page, analysisId]);

  /** 阶段5(#430)：订阅 pipeline:done，爬后自动生成报告完成时提示用户刷新查看（闭合阶段2 挂账） */
  usePipelineDone(() => {
    toast.info('分析管线已完成，新报告已生成，点击「生成报告」区下方的刷新即可查看');
  });

  useEffect(() => { fetchReports(); }, [fetchReports]);

  useEffect(() => {
    getAnalyses().then(res => setAnalyses(res?.data || [])).catch(() => {});
  }, []);

  const handleGenerate = async (format: 'md' | 'html' | 'pdf') => {
    setGenerating(true);
    try {
      await generateReport(format);
      await fetchReports();
      toast.success(`报告已生成（${format.toUpperCase()}）`);
    } catch (error: any) {
      // 失败已由全局拦截器弹 toast（含服务端"请先执行分析"等文案），此处不再重复
      console.error('生成报告失败:', error);
    } finally {
      setGenerating(false);
    }
  };

  const handleDownload = (report: Report) => {
    window.open(`/api/reports/${report.id}/download`, '_blank');
  };

  const handlePreview = (report: Report) => {
    // 服务端 PDF 降级为 HTML，preview 路由对 html/pdf-html 均直接返回内容
    if (report.format === 'html' || report.format === 'pdf-html') {
      window.open(`/api/reports/${report.id}/preview`, '_blank');
    } else {
      handleDownload(report);
    }
  };

  const { confirm, dialog } = useConfirm();

  const handleDeleteReport = (report: Report) => {
    confirm({
      title: '删除报告',
      message: `确定删除报告「${report.title}」？\n将同时删除本地文件，且不可撤销。`,
      danger: true,
      onConfirm: async () => {
        await deleteReport(report.id);
        setReports(prev => prev.filter(r => r.id !== report.id));
        toast.success('报告已删除');
      },
    });
  };

  // N1：选中态 + 批量删除
  const toggleSelectReport = (id: number) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  const toggleSelectAll = () => {
    setSelectedIds(prev => (prev.size === reports.length ? new Set() : new Set(reports.map(r => r.id))));
  };
  const handleBatchDelete = () => {
    if (selectedIds.size === 0) return;
    confirm({
      title: '批量删除报告',
      message: `确定批量删除选中的 ${selectedIds.size} 个报告？\n将同时删除本地文件，且不可撤销。`,
      danger: true,
      onConfirm: async () => {
        setBatchDeleting(true);
        try {
          const ids = Array.from(selectedIds);
          await batchDeleteReports(ids);
          setReports(prev => prev.filter(r => !selectedIds.has(r.id)));
          setSelectedIds(new Set());
          toast.success(`已批量删除 ${ids.length} 个报告`);
        } finally {
          setBatchDeleting(false);
        }
      },
    });
  };

  // CR5-1：内联编辑报告（标题重命名 / 状态变更），接通此前零调用方的 updateReport。
  const handleRenameReport = async (report: Report, newTitle: string) => {
    const title = newTitle.trim();
    if (!title || title === report.title) return;
    try {
      await updateReport(report.id, { title });
      setReports(prev => prev.map(r => r.id === report.id ? { ...r, title } : r));
      toast.success('报告标题已更新');
    } catch (e: any) {
      toast.error(e?.message || '更新标题失败');
    }
  };
  const handleStatusChange = async (report: Report, newStatus: string) => {
    if (newStatus === report.status) return;
    try {
      await updateReport(report.id, { status: newStatus });
      setReports(prev => prev.map(r => r.id === report.id ? { ...r, status: newStatus as Report['status'] } : r));
      toast.success('报告状态已更新');
    } catch (e: any) {
      toast.error(e?.message || '更新状态失败');
    }
  };

  const isEmpty = !loading && !loadError && reports.length === 0;

  return (
    <div className="reports-page">
      <PageHeader
        description="基于最新价格分析产出 Markdown / HTML / PDF 报告，可预览或下载分享。"
      />

      <div className="card" style={{ padding: 'var(--card-padding)' }}>
        <h3 style={{ fontSize: 16, margin: '0 0 12px' }}>生成报告</h3>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          <button className="btn btn-primary" onClick={() => handleGenerate('md')} disabled={generating}>
            {generating ? '生成中...' : '📝 生成 Markdown'}
          </button>
          <button className="btn btn-primary" onClick={() => handleGenerate('html')} disabled={generating}>
            {generating ? '生成中...' : '🌐 生成 HTML'}
          </button>
          <button className="btn btn-outline" onClick={() => handleGenerate('pdf')} disabled={generating}>
            {generating ? '生成中...' : '📄 生成 PDF'}
          </button>
          {/* 阶段3(T1/P-CRUD-1)：手动登记报告元数据入口 */}
          <button className="btn btn-outline" onClick={() => setCreateModalOpen(true)} title="登记外部产出的报告元数据（不生成文件）">
            ＋ 新增报告记录
          </button>
          <span style={{ fontSize: 12, color: '#6b7280' }}>
            需要先有分析数据才能生成报告
          </span>
        </div>
      </div>

      {loading && (
        <div style={{ padding: 40, textAlign: 'center' }}>
          <LoadingSpinner text="正在加载报告..." />
        </div>
      )}

      {!loading && loadError && (
        <ErrorState
          title="加载报告失败"
          description="无法获取报告列表，请检查后端服务是否在运行，或点击重试。"
          detail={loadError}
          actionLabel="重试"
          onAction={fetchReports}
        />
      )}

      {isEmpty && (
        <EmptyState
          title="暂无报告"
          description="系统尚未生成任何报告。请先在「价格分析」页面执行分析，然后在此处生成报告。"
          actionLabel="执行分析"
          onAction={() => onNavigate?.('analysis')}
          steps={['执行价格分析生成数据', '选择报告格式（HTML/MD/PDF）生成', '预览或下载报告']}
          icon={
            <svg width="64" height="64" viewBox="0 0 64 64" fill="none">
              <rect x="12" y="8" width="40" height="48" rx="4" stroke="#cbd5e1" strokeWidth="2" fill="#f9fafb" />
              <line x1="20" y1="20" x2="44" y2="20" stroke="#cbd5e1" strokeWidth="2" />
              <line x1="20" y1="28" x2="40" y2="28" stroke="#cbd5e1" strokeWidth="2" />
              <line x1="20" y1="36" x2="36" y2="36" stroke="#cbd5e1" strokeWidth="2" />
              <path d="M48 44L52 48L60 40" stroke="#00A0E9" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          }
        />
      )}

      {!loading && !loadError && reports.length > 0 && (
        <div className="card" ref={listRef} style={{ padding: 'var(--card-padding)', overflow: 'auto', scrollMarginTop: 'var(--header-height, 56px)' }}>
          {analyses.length > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
              <label style={{ fontSize: 13, color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>按来源分析筛选：</label>
              <select
                value={analysisId ?? ''}
                onChange={e => { setAnalysisId(e.target.value === '' ? null : Number(e.target.value)); setPage(1); scrollListToTop(); }}
                style={{ padding: '6px 10px', borderRadius: 6, border: '1px solid var(--color-border-secondary)', background: '#fff', fontSize: 13 }}
              >
                <option value="">全部报告</option>
                {analyses.map((a: any) => (
                  <option key={a.id} value={a.id}>
                    分析 #{a.id} ({a.analyzed_at ? formatDate(a.analyzed_at) : '未知日期'})
                  </option>
                ))}
              </select>
              {analysisId != null && (
                <button className="btn btn-sm" onClick={() => setAnalysisId(undefined)} style={{ padding: '4px 10px', fontSize: 12 }}>
                  清除筛选
                </button>
              )}
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '0 0 16px' }}>
            <h3 style={{ fontSize: 16, margin: 0 }}>
              报告列表 ({pagination?.total ?? reports.length})
            </h3>
            {selectedIds.size > 0 && (
              <button
                className="btn btn-sm"
                onClick={handleBatchDelete}
                disabled={batchDeleting}
                style={{ background: '#dc2626', color: '#fff', border: 'none' }}
              >
                {batchDeleting ? '删除中...' : `批量删除 (${selectedIds.size})`}
              </button>
            )}
          </div>
          <table className="data-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ background: '#f9fafb', borderBottom: '2px solid #e5e7eb' }}>
                <th style={{ padding: '10px 12px', width: 36, textAlign: 'center' }}>
                  <input
                    type="checkbox"
                    checked={reports.length > 0 && selectedIds.size === reports.length}
                    onChange={toggleSelectAll}
                    aria-label="全选"
                  />
                </th>
                <th style={{ padding: '10px 12px', textAlign: 'left' }}>格式</th>
                <th style={{ padding: '10px 12px', textAlign: 'left' }}>标题</th>
                <th style={{ padding: '10px 12px', textAlign: 'left' }}>状态</th>
                <th style={{ padding: '10px 12px', textAlign: 'left' }}>大小</th>
                <th style={{ padding: '10px 12px', textAlign: 'left' }}>创建时间</th>
                <th style={{ padding: '10px 12px', textAlign: 'left' }}>来源分析</th>
                <th style={{ padding: '10px 12px', textAlign: 'center' }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {reports.map((report) => (
                <tr key={report.id} style={{ borderBottom: '1px solid #f3f4f6' }}>
                  <td style={{ padding: '10px 12px', textAlign: 'center' }}>
                    <input
                      type="checkbox"
                      checked={selectedIds.has(report.id)}
                      onChange={() => toggleSelectReport(report.id)}
                      aria-label={`选择报告 ${report.id}`}
                    />
                  </td>
                  <td style={{ padding: '10px 12px', fontSize: 20 }}>
                    {displayFormat(report.format).icon}
                  </td>
                  <td style={{ padding: '10px 12px', fontWeight: 500 }}>
                    <EditableCell value={report.title} onSave={(v) => handleRenameReport(report, v)} width={280} />
                    {displayFormat(report.format).degraded && (
                      <span style={{ marginLeft: 6, fontSize: 10, color: '#b45309', background: '#fef3c7', borderRadius: 4, padding: '1px 5px' }}>
                        降级
                      </span>
                    )}
                  </td>
                  <td style={{ padding: '10px 12px' }}>
                    <EditableCell
                      type="select"
                      value={report.status}
                      displayText={<StatusBadge status={report.status as any} size="sm" />}
                      options={REPORT_STATUS_OPTIONS.some(o => o.value === report.status)
                        ? REPORT_STATUS_OPTIONS
                        : [{ value: String(report.status), label: String(report.status) }, ...REPORT_STATUS_OPTIONS]}
                      onSave={(v) => handleStatusChange(report, v)}
                      width={110}
                    />
                  </td>
                  <td style={{ padding: '10px 12px', color: '#6b7280' }}>
                    {report.file_size ? `${(report.file_size / 1024).toFixed(1)} KB` : '-'}
                  </td>
                  <td style={{ padding: '10px 12px', color: '#6b7280', fontSize: 12 }}>
                    {report.created_at ? formatDate(report.created_at, { withTime: true }) : '-'}
                  </td>
                  <td style={{ padding: '10px 12px', color: '#6b7280', fontSize: 12 }}>
                    {report.analysis_id
                      ? `分析 #${report.analysis_id}${report.analysis_analyzed_at ? `（${formatDate(report.analysis_analyzed_at, { withTime: true })}）` : ''}`
                      : '—'}
                  </td>
                  <td style={{ padding: '10px 12px', textAlign: 'center' }}>
                    <button
                      className="btn btn-sm btn-outline"
                      onClick={() => handlePreview(report)}
                      style={{ marginRight: 8 }}
                    >
                      预览
                    </button>
                    <button
                      className="btn btn-sm btn-primary"
                      onClick={() => handleDownload(report)}
                      style={{ marginRight: 8 }}
                    >
                      下载
                    </button>
                    <button
                      onClick={() => handleDeleteReport(report)}
                      style={{ background: 'none', border: 'none', color: '#dc2626', cursor: 'pointer', fontSize: 12 }}
                    >
                      删除
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {/* N10 修复：超 50 条报告可翻页；阶段5(T6/P-UX-3)：收敛到共享 Pagination 组件（与 Products 一致，消除手写上一页/下一页副本） */}
          {pagination?.total > REPORTS_PAGE_SIZE && (
            <Pagination
              current={page}
              total={Math.ceil((pagination?.total || 0) / REPORTS_PAGE_SIZE)}
              pageSize={REPORTS_PAGE_SIZE}
              totalItems={pagination?.total || 0}
              onChange={(p) => { setPage(p); scrollListToTop(); }}
            />
          )}
        </div>
      )}
      {/* 阶段3(T1/P-CRUD-1)：手动新增报告记录 */}
      {createModalOpen && (
        <ReportCreateModal
          analyses={analyses}
          onClose={() => setCreateModalOpen(false)}
          onCreated={() => { setPage(1); fetchReports(); }}
        />
      )}
      {dialog}
    </div>
  );
}
