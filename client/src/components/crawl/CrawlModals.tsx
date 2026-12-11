/**
 * 爬取管理页三弹窗（站点编辑 / 任务范围编辑 / 任务详情）—— 纯展示组件
 *
 * B4（R-总-3）：自 pages/CrawlManagement.tsx verbatim 搬移，行为等价。
 * 全部 state / handler 仍由容器持有，弹窗仅受控渲染。
 */

import type { CrawlTask, DiscoveredSite, RegionInfo } from '../../services/types';

/* ---------- P3-A2：站点编辑内联弹窗 ---------- */

export interface SiteEditModalProps {
  editingSite: DiscoveredSite;
  editRegion: string;
  editLocale: string;
  editActive: boolean;
  savingSite: boolean;
  onChangeRegion: (v: string) => void;
  onChangeLocale: (v: string) => void;
  onChangeActive: (v: boolean) => void;
  onClose: () => void;
  onSave: () => void;
}

export function SiteEditModal({
  editingSite, editRegion, editLocale, editActive, savingSite,
  onChangeRegion, onChangeLocale, onChangeActive, onClose, onSave,
}: SiteEditModalProps) {
  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)', zIndex: 50,
      display: 'flex', alignItems: 'center', justifyContent: 'center' }}
         onClick={onClose}>
      <div style={{ background: '#fff', borderRadius: 12, padding: '20px 24px', width: 380, maxWidth: '90vw' }}
           onClick={(e) => e.stopPropagation()}>
        <h3 style={{ fontSize: 15, margin: '0 0 4px' }}>编辑站点</h3>
        <div style={{ fontSize: 11, color: '#6b7280', marginBottom: 14, wordBreak: 'break-all' }}>{editingSite.site_url}</div>
        <div style={{ marginBottom: 12 }}>
          <label style={{ display: 'block', fontSize: 12, color: '#374151', marginBottom: 4 }}>区域 (region)</label>
          <input value={editRegion} onChange={(e) => onChangeRegion(e.target.value.toUpperCase())}
                 style={{ width: '100%', fontSize: 13, padding: '6px 10px', borderRadius: 6, border: '1px solid #e2e8f0' }} />
        </div>
        <div style={{ marginBottom: 12 }}>
          <label style={{ display: 'block', fontSize: 12, color: '#374151', marginBottom: 4 }}>语言 (locale)</label>
          <input value={editLocale} onChange={(e) => onChangeLocale(e.target.value.toLowerCase())}
                 placeholder="如 en / fr / de"
                 style={{ width: '100%', fontSize: 13, padding: '6px 10px', borderRadius: 6, border: '1px solid #e2e8f0' }} />
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, marginBottom: 16, cursor: 'pointer' }}>
          <input type="checkbox" checked={editActive} onChange={(e) => onChangeActive(e.target.checked)} />
          启用该站点（取消则爬取时跳过）
        </label>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button onClick={onClose} style={{ fontSize: 12, padding: '6px 14px', borderRadius: 6, border: '1px solid #e5e7eb', background: '#fff', cursor: 'pointer' }}>取消</button>
          <button onClick={onSave} disabled={savingSite}
                  style={{ fontSize: 12, padding: '6px 14px', borderRadius: 6, background: '#00A0E9', color: '#fff', border: 'none', cursor: savingSite ? 'not-allowed' : 'pointer' }}>
            {savingSite ? '保存中…' : '保存'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------- A1：任务范围编辑弹窗（区域 / 数据类型，重跑时生效） ---------- */

export interface TaskEditModalProps {
  editingTask: CrawlTask;
  regions: RegionInfo[];
  dataTypeOptions: Array<{ value: string; label: string; hint: string }>;
  editTaskRegions: string[];
  editTaskTypes: string[];
  savingTask: boolean;
  onChangeRegions: (updater: (prev: string[]) => string[]) => void;
  onChangeTypes: (updater: (prev: string[]) => string[]) => void;
  onClose: () => void;
  onSave: () => void;
}

export function TaskEditModal({
  editingTask, regions, dataTypeOptions, editTaskRegions, editTaskTypes, savingTask,
  onChangeRegions, onChangeTypes, onClose, onSave,
}: TaskEditModalProps) {
  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)', zIndex: 50,
      display: 'flex', alignItems: 'center', justifyContent: 'center' }}
         onClick={onClose}>
      <div style={{ background: '#fff', borderRadius: 12, padding: '20px 24px', width: 400, maxWidth: '90vw' }}
           onClick={(e) => e.stopPropagation()}>
        <h3 style={{ fontSize: 15, margin: '0 0 4px' }}>编辑任务范围</h3>
        <div style={{ fontSize: 11, color: '#6b7280', marginBottom: 4, fontFamily: 'monospace', wordBreak: 'break-all' }}>
          {String(editingTask.task_id || editingTask.id)}
        </div>
        <div style={{ fontSize: 12, color: '#92400e', background: '#fffbeb', borderRadius: 6, padding: '6px 10px', marginBottom: 14 }}>
          修改仅影响该任务「重跑」时的范围，不回改已完成的历史结果。
        </div>
        <div style={{ marginBottom: 12 }}>
          <div style={{ fontSize: 12, color: '#374151', marginBottom: 6, fontWeight: 500 }}>目标区域</div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {regions.map((r) => {
              const checked = editTaskRegions.includes(r.code);
              return (
                <label key={r.code}
                       style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '4px 10px',
                         borderRadius: 6, fontSize: 12, cursor: 'pointer', userSelect: 'none',
                         border: `1.5px solid ${checked ? '#00A0E9' : '#e5e7eb'}`,
                         background: checked ? '#00A0E912' : '#fff',
                         color: checked ? '#00A0E9' : '#374151' }}>
                  <input type="checkbox" checked={checked}
                         onChange={(e) => {
                           if (e.target.checked) onChangeRegions(prev => [...prev, r.code]);
                           else onChangeRegions(prev => prev.filter(x => x !== r.code));
                         }}
                         style={{ accentColor: '#00A0E9' }} />
                  {r.label || r.code}
                </label>
              );
            })}
          </div>
        </div>
        <div style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 12, color: '#374151', marginBottom: 6, fontWeight: 500 }}>数据类型</div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {dataTypeOptions.map((t) => {
              const checked = editTaskTypes.includes(t.value);
              return (
                <label key={t.value} title={t.hint}
                       style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '4px 10px',
                         borderRadius: 6, fontSize: 12, cursor: 'pointer', userSelect: 'none',
                         border: `1.5px solid ${checked ? '#00A0E9' : '#e5e7eb'}`,
                         background: checked ? '#00A0E912' : '#fff',
                         color: checked ? '#00A0E9' : '#374151' }}>
                  <input type="checkbox" checked={checked}
                         onChange={(e) => {
                           if (e.target.checked) onChangeTypes(prev => [...prev, t.value]);
                           else onChangeTypes(prev => prev.filter(x => x !== t.value));
                         }}
                         style={{ accentColor: '#00A0E9' }} />
                  {t.label}
                </label>
              );
            })}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button onClick={onClose}
                  style={{ fontSize: 12, padding: '6px 14px', borderRadius: 6, border: '1px solid #e5e7eb', background: '#fff', cursor: 'pointer' }}>取消</button>
          <button onClick={onSave} disabled={savingTask}
                  style={{ fontSize: 12, padding: '6px 14px', borderRadius: 6, background: '#00A0E9', color: '#fff', border: 'none',
                    cursor: savingTask ? 'not-allowed' : 'pointer' }}>
            {savingTask ? '保存中…' : '保存'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------- P3-A3：任务详情弹窗 ---------- */

export interface TaskDetailModalProps {
  detailTask: any;
  rerunningId: string | null;
  crawlActive: boolean;
  onClose: () => void;
  onRerun: (taskId: string) => void;
  onDelete: (taskId: string) => void;
}

export function TaskDetailModal({
  detailTask, rerunningId, crawlActive, onClose, onRerun, onDelete,
}: TaskDetailModalProps) {
  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)', zIndex: 50,
      display: 'flex', alignItems: 'center', justifyContent: 'center' }}
         onClick={onClose}>
      <div style={{ background: '#fff', borderRadius: 12, padding: '20px 24px', width: 460, maxWidth: '92vw', maxHeight: '86vh', overflow: 'auto' }}
           onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
          <h3 style={{ fontSize: 15, margin: 0 }}>爬取任务详情</h3>
          <button onClick={onClose} style={{ fontSize: 18, color: '#9ca3af', background: 'none', border: 'none', cursor: 'pointer' }}>×</button>
        </div>
        {detailTask.loading ? (
          <div style={{ padding: 30, textAlign: 'center', color: '#6b7280' }}>加载中…</div>
        ) : detailTask.error ? (
          <div style={{ padding: 16, color: '#dc2626' }}>加载失败：{detailTask.error}</div>
        ) : (
          <div style={{ fontSize: 13, lineHeight: 1.8 }}>
            <div style={{ fontFamily: 'monospace', fontSize: 12, color: '#6b7280', marginBottom: 8 }}>{String(detailTask.task_id || detailTask.id)}</div>
            <div><strong>品牌：</strong>{(Array.isArray(detailTask.brands) ? detailTask.brands : []).join('、') || '-'}</div>
            <div><strong>状态：</strong>{detailTask.status}</div>
            <div><strong>开始 / 完成：</strong>{detailTask.started_at || '-'} / {detailTask.completed_at || '-'}</div>
            <div><strong>产品数：</strong>{detailTask.completed_count || 0} / {detailTask.total_products || 0}</div>
            {detailTask.error_message && (
              <div style={{ marginTop: 8, padding: '8px 10px', background: '#fef2f2', borderRadius: 6, color: '#b91c1c', fontSize: 12 }}>{detailTask.error_message}</div>
            )}
            <div style={{ marginTop: 12, fontWeight: 600, color: '#374151' }}>各品牌产品计数</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
              {Object.entries(detailTask.perBrandProducts || {}).map(([n, c]: [string, any]) => (
                <span key={n} style={{ background: '#f1f5f9', borderRadius: 4, padding: '2px 8px', fontSize: 12 }}>
                  {n}：本次 <strong>{c}</strong>
                  {detailTask.perBrandCumulative?.[n] != null && (
                    <span style={{ color: '#6b7280' }}> / 累计 {detailTask.perBrandCumulative[n]}</span>
                  )}
                </span>
              ))}
            </div>
            <div style={{ marginTop: 12, fontWeight: 600, color: '#374151' }}>爬取配置</div>
            <pre style={{ background: '#f8fafc', borderRadius: 6, padding: 10, fontSize: 11, overflow: 'auto', maxHeight: 200, margin: '6px 0 0' }}>
              {JSON.stringify(detailTask.config || {}, null, 2)}
            </pre>
            <div style={{ marginTop: 16, display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              {detailTask.status !== 'running' && (
                <button onClick={() => onRerun(String(detailTask.task_id || detailTask.id))}
                        disabled={rerunningId !== null || crawlActive}
                        style={{ fontSize: 12, padding: '6px 14px', color: '#047857', background: 'none',
                          border: '1px solid #a7f3d0', borderRadius: 6,
                          cursor: rerunningId !== null || crawlActive ? 'not-allowed' : 'pointer' }}>
                  {rerunningId ? '重跑中…' : '按此配置重跑'}
                </button>
              )}
              <button onClick={() => onDelete(String(detailTask.task_id || detailTask.id))}
                      style={{ fontSize: 12, padding: '6px 14px', color: '#dc2626', background: 'none', border: '1px solid #fecaca', borderRadius: 6, cursor: 'pointer' }}>
                删除该任务记录
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
