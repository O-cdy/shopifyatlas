/**
 * 任务历史表格（纯展示组件）
 *
 * B4（R-总-3）：自 pages/CrawlManagement.tsx verbatim 搬移，行为等价。
 * 全部 state / handler 仍由容器持有，本组件仅受控渲染。
 *
 * T2：新增多选 checkbox 列 + 全选 + 批量删除按钮。
 * 阶段4(#434/P-UI-2)：接入共享 Pagination（服务端分页），替代固定「最近 50 条」。
 */

import type { CrawlTask } from '../../services/types';
import { StatusBadge } from '../StatusBadge';
import { Pagination } from '../shared/Pagination';
import { isCloudflareBlockedMessage } from '../../lib/display';

export interface TaskHistoryTableProps {
  tasks: CrawlTask[];
  pagination: any;
  rerunningId: string | null;
  crawlActive: boolean;
  selectedIds: Set<string>;
  onToggleSelect: (id: string) => void;
  onToggleSelectAll: () => void;
  onOpenDetail: (taskId: string) => void;
  onRerun: (taskId: string) => void;
  onEdit: (task: CrawlTask) => void;
  onDelete: (taskId: string) => void;
  onBatchDelete: () => void;
  batchDeleting?: boolean;
  /** 阶段4：服务端分页（受控；不传则不渲染分页栏，向后兼容） */
  page?: number;
  pageSize?: number;
  onPageChange?: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  /** 阶段1(#450)：站点 id → 区域 映射，用于在全量爬取任务的范围列补充「区域×数量」分布 */
  siteRegionMap?: Record<number, string>;
  /** S4：出口代理是否已启用（用于 Cloudflare 拦截归因提示） */
  proxyEnabled?: boolean;
  /** S4：跳转到代理设置页（'system' —— 系统设置中的出口代理） */
  onOpenProxySettings?: () => void;
}

export function TaskHistoryTable({
  tasks, pagination, rerunningId, crawlActive,
  selectedIds, onToggleSelect, onToggleSelectAll,
  onOpenDetail, onRerun, onEdit, onDelete, onBatchDelete,
  batchDeleting = false,
  page, pageSize, onPageChange, onPageSizeChange,
  siteRegionMap,
  proxyEnabled,
  onOpenProxySettings,
}: TaskHistoryTableProps) {
  const totalItems = pagination?.total ?? tasks.length;
  const showPagination = !!(page && pageSize && onPageChange && totalItems > 0);
  const allSelected = tasks.length > 0 && tasks.every(t => selectedIds.has(String(t.task_id || t.id)));
  const someSelected = selectedIds.size > 0 && !allSelected;

  return (
    <div className="card" style={{ padding: 'var(--card-padding)', overflow: 'auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
        <h3 style={{ fontSize: 16, margin: 0 }}>
          任务历史 ({pagination?.total ?? tasks.length})
        </h3>
        {selectedIds.size > 0 && (
          <button
            onClick={onBatchDelete}
            disabled={batchDeleting || crawlActive}
            style={{
              fontSize: 12, padding: '6px 14px', borderRadius: 8,
              background: '#dc2626', color: '#fff', border: 'none',
              cursor: batchDeleting || crawlActive ? 'not-allowed' : 'pointer',
              opacity: batchDeleting ? 0.6 : 1, fontWeight: 500,
            }}
          >
            {batchDeleting ? '删除中…' : `批量删除 (${selectedIds.size})`}
          </button>
        )}
      </div>
      <div className="table-scroll">
      <table className="data-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
        <thead>
          <tr style={{ background: '#f9fafb', borderBottom: '2px solid #e5e7eb' }}>
            <th style={{ padding: '10px 12px', textAlign: 'center', width: 40 }}>
              <input
                type="checkbox"
                checked={allSelected}
                ref={el => { if (el) el.indeterminate = someSelected; }}
                onChange={onToggleSelectAll}
                style={{ cursor: 'pointer' }}
              />
            </th>
            <th style={{ padding: '10px 12px', textAlign: 'left' }}>任务ID</th>
            <th style={{ padding: '10px 12px', textAlign: 'left' }}>品牌</th>
            <th style={{ padding: '10px 12px', textAlign: 'left' }}>范围(区域/类型)</th>
            <th style={{ padding: '10px 12px', textAlign: 'left' }}>状态</th>
            <th style={{ padding: '10px 12px', textAlign: 'right' }}>产品数</th>
            <th style={{ padding: '10px 12px', textAlign: 'left' }}>开始时间</th>
            <th style={{ padding: '10px 12px', textAlign: 'left' }}>完成时间</th>
            <th style={{ padding: '10px 12px', textAlign: 'left' }}>信息</th>
            <th style={{ padding: '10px 12px', textAlign: 'left' }}>操作</th>
          </tr>
        </thead>
        <tbody>
          {tasks.map((task) => {
            const cfg = (task as any).config || {};
            const taskRegions = Array.isArray(cfg.regions) ? cfg.regions : ['US'];
            const types = Array.isArray(cfg.types) && cfg.types.length ? cfg.types : ['product', 'blog'];
            const taskSiteIds = Array.isArray(cfg.siteIds) ? cfg.siteIds : [];
            const perBrand: Record<string, number> = cfg.perBrand || {};
            const zero: string[] = Array.isArray(cfg.zeroDiscovery) ? cfg.zeroDiscovery : [];
            return (
            <tr key={task.id} style={{ borderBottom: '1px solid #f3f4f6', background: selectedIds.has(String(task.task_id || task.id)) ? '#fefce8' : undefined }}>
              <td style={{ padding: '10px 12px', textAlign: 'center' }}>
                <input
                  type="checkbox"
                  checked={selectedIds.has(String(task.task_id || task.id))}
                  onChange={() => onToggleSelect(String(task.task_id || task.id))}
                  style={{ cursor: 'pointer' }}
                />
              </td>
              <td style={{ padding: '10px 12px', fontFamily: 'monospace', fontSize: 12 }}>
                {String(task.task_id || task.id).slice(0, 20)}...
              </td>
              <td style={{ padding: '10px 12px' }}>
                {(Array.isArray(task.brands) ? task.brands : []).join(', ')}
              </td>
              <td style={{ padding: '10px 12px', fontSize: 12 }}>
                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
                  {taskRegions.map((r: string) => (
                    <span key={r} style={{ background: '#eff6ff', color: '#0369a1', borderRadius: 4, padding: '1px 6px', fontSize: 11 }}>{r}</span>
                  ))}
                  <span style={{ color: '#9ca3af' }}>·</span>
                  {types.map((t: string) => (
                    <span key={t} style={{ background: '#f0fdf4', color: '#047857', borderRadius: 4, padding: '1px 6px', fontSize: 11 }}>
                      {t === 'product' ? '产品' : t === 'blog' ? '博客' : t}
                    </span>
                  ))}
                  {taskSiteIds.length > 0 && (
                    <span style={{ background: '#faf5ff', color: '#7c3aed', borderRadius: 4, padding: '1px 6px', fontSize: 11 }}>
                      站点 {taskSiteIds.length}
                    </span>
                  )}
                  {taskSiteIds.length > 0 && (() => {
                    const counts: Record<string, number> = {};
                    for (const id of taskSiteIds) {
                      const r = siteRegionMap?.[id];
                      if (r) counts[r] = (counts[r] || 0) + 1;
                    }
                    const parts = Object.entries(counts).sort((a, b) => b[1] - a[1]);
                    if (!parts.length) return null;
                    return (
                      <span style={{ color: '#7c3aed', fontSize: 11 }}>
                        {parts.map(([r, c]) => `${r}×${c}`).join(' ')}
                      </span>
                    );
                  })()}
                </div>
              </td>
              <td style={{ padding: '10px 12px' }}>
                <StatusBadge status={task.status} size="sm" />
              </td>
              <td style={{ padding: '10px 12px', textAlign: 'right' }}>
                {task.completed_count || 0} / {task.total_products || 0}
              </td>
              <td style={{ padding: '10px 12px', fontSize: 12, color: '#6b7280' }}>
                {task.started_at || '-'}
              </td>
              <td style={{ padding: '10px 12px', fontSize: 12, color: '#6b7280' }}>
                {task.completed_at || '-'}
              </td>
              <td style={{ padding: '10px 12px', fontSize: 12, color: '#dc2626' }}>
                {task.error_message ? (
                  <div>
                    <div>{task.error_message}</div>
                    {Object.keys(perBrand).length > 0 && (
                      <div style={{ marginTop: 4, color: '#6b7280', fontSize: 11 }}>
                        {Object.entries(perBrand).map(([n, c]) => (
                          <span key={n} style={{ marginRight: 8, color: zero.includes(n) ? '#dc2626' : '#374151' }}>
                            {n}: {c}
                          </span>
                        ))}
                      </div>
                    )}
                    {/* S4：Cloudflare 质询 / 0 产品 归因提示 —— 仅当出口代理未启用时引导开启 */}
                    {task.status === 'failed' && isCloudflareBlockedMessage(task.error_message) && !proxyEnabled && (
                      <div style={{
                        marginTop: 6, padding: '6px 8px', borderRadius: 6,
                        background: '#fffbeb', border: '1px solid #fde68a',
                        fontSize: 11.5, color: '#92400e', lineHeight: 1.4,
                      }}>
                        🛡️ 疑似 Cloudflare 反爬拦截（0 产品）。开启
                        <button
                          onClick={() => onOpenProxySettings?.()}
                          style={{ fontSize: 11, fontWeight: 600, color: '#d97706',
                            background: 'none', border: 'none', padding: '0 2px', cursor: 'pointer', textDecoration: 'underline' }}
                        >
                          出口代理（ScraperAPI 免费额度）
                        </button>
                        后重跑即可绕过。
                      </div>
                    )}
                  </div>
                ) : '-'}
              </td>
              {/* P3-A3：任务操作（详情 / 删除）+ A1（重跑 / 编辑） */}
              <td style={{ padding: '10px 12px', whiteSpace: 'nowrap' }}>
                <button className="btn btn-outline" onClick={() => onOpenDetail(String(task.task_id || task.id))}
                        style={{ fontSize: 11, padding: '3px 8px', marginRight: 6 }}>
                  详情
                </button>
                {task.status !== 'running' && (
                  <>
                    <button data-testid="task-rerun"
                            onClick={() => onRerun(String(task.task_id || task.id))}
                            disabled={rerunningId !== null || crawlActive}
                            title="按该任务的品牌/区域/站点范围重新爬取（创建新任务，历史保留）"
                            style={{ fontSize: 11, padding: '3px 8px', marginRight: 6, color: '#047857',
                              background: 'none', border: '1px solid #a7f3d0', borderRadius: 6,
                              cursor: rerunningId !== null || crawlActive ? 'not-allowed' : 'pointer' }}>
                      {rerunningId === String(task.task_id || task.id) ? '重跑中…' : '重跑'}
                    </button>
                    <button data-testid="task-edit"
                            onClick={() => onEdit(task)}
                            title="编辑该任务的区域/数据类型（重跑时生效）"
                            style={{ fontSize: 11, padding: '3px 8px', marginRight: 6, color: '#0369a1',
                              background: 'none', border: '1px solid #bae6fd', borderRadius: 6, cursor: 'pointer' }}>
                      编辑
                    </button>
                  </>
                )}
                <button onClick={() => onDelete(String(task.task_id || task.id))}
                        style={{ fontSize: 11, padding: '3px 8px', color: '#dc2626',
                          background: 'none', border: '1px solid #fecaca', borderRadius: 6, cursor: 'pointer' }}>
                  删除
                </button>
              </td>
            </tr>
            );
          })}
        </tbody>
      </table>
      </div>
      {/* 阶段4(#434/P-UI-2)：共享分页栏（服务端分页；受控 props 未传时不渲染，保持向后兼容） */}
      {showPagination && (
        <Pagination
          current={page!}
          total={Math.max(1, Math.ceil(totalItems / pageSize!))}
          pageSize={pageSize!}
          totalItems={totalItems}
          onChange={onPageChange!}
          onPageSizeChange={onPageSizeChange}
        />
      )}
    </div>
  );
}
