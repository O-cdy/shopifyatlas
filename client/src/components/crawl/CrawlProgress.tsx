import { StatusBadge } from '../StatusBadge';
import { isCloudflareBlockedMessage } from '../../lib/display';

/* ==================== M1-B4：阶段分类（发现 / 解析 / 入库） ==================== */
type CrawlPhase = 'discover' | 'parse' | 'persist';
const PHASE_ORDER: Record<CrawlPhase, number> = { discover: 1, parse: 2, persist: 3 };
const PHASE_LABEL: Record<CrawlPhase, string> = { discover: '发现', parse: '解析', persist: '入库' };

/** 将细粒度 stage 归并为阶段分类（discover/parse/persist）。
 *  phase 字段优先（后端已派生），否则回退 stage 推导，保证旧缓存事件也能归类。 */
function toPhase(stage?: string, phase?: string): CrawlPhase | undefined {
  if (phase === 'discover' || phase === 'parse' || phase === 'persist') return phase;
  if (stage === 'init' || stage === 'crawling') return 'discover';
  if (stage === 'parsing') return 'parse';
  if (stage === 'persist') return 'persist';
  return undefined;
}

export interface CrawlProgressProps {
  wsProgress: any;
  brandProgress: Record<string, any>;
  isActiveBrand: (brand?: string) => boolean;
  onCancelCrawl: () => void;
  onRefreshTasks: () => void;
  onNavigate?: (p: any) => void;
  cancelling: boolean;
  /** S4：出口代理是否已启用（用于 Cloudflare 拦截归因提示） */
  proxyEnabled?: boolean;
}

/* ==================== 实时进度面板（纯展示） ==================== */
export function CrawlProgress({
  wsProgress,
  brandProgress,
  isActiveBrand,
  onCancelCrawl,
  onRefreshTasks,
  onNavigate,
  cancelling,
  proxyEnabled,
}: CrawlProgressProps) {
  const isDone = wsProgress.stage === 'done';
  const isError = wsProgress.stage === 'error';
  const isCancelled = wsProgress.stage === 'cancelled';
  const isTerminal = isDone || isError || isCancelled;
  // 统计各品牌状态（brandProgress 已由 store 端过滤掉 system 级聚合事件，此处直接使用）
  const brandEntries = Object.entries(brandProgress);
  // M1-B4：修复多品牌并发「95%→5% 倒退」——总进度取各品牌进度均值，
  // 而非单条最新事件的 progress（某品牌落库 95% 后下一品牌从 3% 起步会令整体假倒退）。
  const overallPct = brandEntries.length > 0
    ? Math.min(100, Math.max(0, brandEntries.reduce((sum, [, v]) => sum + (v.progress || 0), 0) / brandEntries.length))
    : Math.min(100, Math.max(0, wsProgress.progress || 0));
  // 已到达的「最大阶段」（跨品牌取最高，stepper 单向填充不倒退）
  let maxPhase = 0;
  for (const [, v] of brandEntries) {
    const p = toPhase(v.stage, v.phase);
    if (p) maxPhase = Math.max(maxPhase, PHASE_ORDER[p]);
  }
  const doneCount = brandEntries.filter(([, v]) => v.stage === 'persist' || v.stage === 'done').length;
  const errorBrands = brandEntries.filter(([, v]) => v.stage === 'error');
  const totalProductsAll = brandEntries.reduce((sum, [, v]) => sum + (v.productsTotal || 0), 0);
  const completedProductsAll = brandEntries.reduce((sum, [, v]) => sum + (v.productsCompleted || 0), 0);

  /* ---- 终态：结果摘要（不再卡在"落库ing"）---- */
  if (isTerminal) {
    // 产品总数：优先取 wsProgress 的权威值（来自 DB 对账 reconcileAgainstDb 写入的 task.total_products），
    // 因为 brandProgress 在页面刷新 / WS 重连后会被清空，导致求和恒为 0。
    const authoritativeCompleted = (wsProgress.productsCompleted != null && wsProgress.productsCompleted > 0)
      ? wsProgress.productsCompleted
      : completedProductsAll;
    const authoritativeTotal = (wsProgress.productsTotal != null && wsProgress.productsTotal > 0)
      ? wsProgress.productsTotal
      : totalProductsAll;
    return (
      <div style={{ marginTop: 16, padding: '14px 16px', background: '#f0f9ff',
        borderRadius: 10, border: '1px solid #bae6fd' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          {/* 状态图标 */}
          <span style={{
            width: 36, height: 36, borderRadius: '50%',
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 18,
            background: isDone ? '#dcfce7' : isError ? '#fef2f2' : '#fef9c3',
            color: isDone ? '#16a34a' : isError ? '#dc2626' : '#ca8a04',
          }}>
            {isDone ? '\u2713' : isError ? '\u2717' : '\u239B'}
          </span>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: isDone ? '#166534' : isError ? '#991b1b' : '#854d0e' }}>
              {isDone ? `爬取完成 · 共 ${authoritativeCompleted}/${authoritativeTotal} 个产品入库`
                : isError ? `爬取异常 · ${wsProgress.message || '未知错误'}`
                : '爬取已取消'}
            </div>
            {!isError && (
              <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>
                {doneCount > 0 && `${doneCount} 个品牌已完成`}
                {errorBrands.length > 0 && ` · ${errorBrands.map(([k]) => k).join('、')} 异常`}
              </div>
            )}
          </div>
          <button
            onClick={onRefreshTasks}
            style={{ fontSize: 12, fontWeight: 600, color: '#0369a1',
              background: '#fff', border: '1.5px solid #bae6fd', borderRadius: 6,
              padding: '5px 12px', cursor: 'pointer' }}
          >
            刷新任务列表
          </button>
          <button
            onClick={() => onNavigate?.('products')}
            style={{ fontSize: 12, fontWeight: 600, color: '#047857',
              background: '#fff', border: '1.5px solid #a7f3d0', borderRadius: 6,
              padding: '5px 12px', cursor: 'pointer' }}
          >
            查看已入库产品 →
          </button>
        </div>

        {/* S4：Cloudflare 质询 / 0 产品 失败归因提示 —— 仅当出口代理未启用时引导开启 */}
        {isError && isCloudflareBlockedMessage(wsProgress.message) && !proxyEnabled && (
          <div style={{
            marginTop: 12, padding: '10px 12px', borderRadius: 8,
            background: '#fffbeb', border: '1px solid #fde68a',
            display: 'flex', alignItems: 'center', gap: 10,
          }}>
            <span style={{ fontSize: 16 }}>🛡️</span>
            <div style={{ flex: 1, fontSize: 12.5, color: '#92400e', lineHeight: 1.5 }}>
              很可能是目标站点（如 Anker）的 <strong>Cloudflare 反爬质询</strong> 拦截了无头浏览器，导致「0 产品」。
              可在「系统设置」中开启 <strong>ScraperAPI 免费额度</strong>（免信用卡）一键绕过，再重跑即可。
            </div>
            {onNavigate && (
              <button
                onClick={() => onNavigate('system')}
                style={{ fontSize: 12, fontWeight: 600, color: '#fff',
                  background: '#d97706', border: 'none', borderRadius: 6,
                  padding: '6px 12px', cursor: 'pointer', whiteSpace: 'nowrap' }}
              >
                去开启代理 →
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  /* ---- 进行中：总览 + 品牌级详情 ---- */
  return (
    <div style={{ marginTop: 16, padding: '14px 16px', background: '#f0f9ff',
      borderRadius: 10, border: '1px solid #bae6fd' }}>
      {/* 总览行 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
        {/* 圆形百分比 */}
        <div style={{
          width: 44, height: 44, borderRadius: '50%', position: 'relative',
          background: 'conic-gradient(#00A0E9 ' + (overallPct * 3.6) + 'deg, #e0f2fe 0deg)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          flexShrink: 0,
        }}>
          <div style={{
            width: 34, height: 34, borderRadius: '50%', background: '#f0f9ff',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 13, fontWeight: 800, color: '#0369a1',
          }}>
            {Math.round(overallPct)}%
          </div>
        </div>
        {/* 文字摘要 */}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13.5, fontWeight: 700, color: '#0c4a6e' }}>
            {wsProgress.brand ? `正在处理 ${wsProgress.brand}` : '准备中…'}
            {wsProgress.region && (
              <span style={{ fontSize: 11.5, fontWeight: 500, color: '#64748b', marginLeft: 4 }}>
                [{wsProgress.region}]
              </span>
            )}
          </div>
          <div style={{ fontSize: 11.5, color: '#475569', marginTop: 1 }}>
            {totalProductsAll > 0
              ? `共发现 ${totalProductsAll} 条 · 已处理 ${completedProductsAll} 条`
              : '扫描产品链接中…'}
            {doneCount > 0 && ` · ${doneCount} 个品牌完成`}
          </div>
        </div>
        {/* 状态徽章 */}
        <StatusBadge status={wsProgress.stage} size="sm" />
        {/* 暂停 / 取消：保留断点，下次可「继续上次爬取」 */}
        <button
          onClick={onCancelCrawl}
          disabled={cancelling}
          title="取消当前爬取：在当前「品牌×区域」组完成后停止，并保留断点供续跑"
          style={{ fontSize: 12, fontWeight: 600, color: '#b91c1c',
            background: '#fff', border: '1.5px solid #fecaca', borderRadius: 6,
            padding: '5px 12px', cursor: 'pointer' }}
        >
          {'⏸ 暂停 / 取消'}
        </button>
      </div>

      {/* 总进度条（带标签） */}
      <div style={{ marginBottom: 10 }}>
        <div style={{
          height: 8, background: '#e0f2fe', borderRadius: 4, overflow: 'hidden',
          position: 'relative',
        }}>
          <div style={{
            width: `${overallPct}%`, height: '100%',
            background: overallPct >= 95 ? '#16a34a'
              : overallPct >= 60 ? '#00A0E9'
                : overallPct >= 20 ? '#0ea5e9' : '#38bdf8',
            borderRadius: 4, transition: 'width 0.4s ease',
          }} />
        </div>
        <div style={{
          display: 'flex', justifyContent: 'space-between', marginTop: 3,
          fontSize: 10.5, color: '#94a3b8',
        }}>
          <span>0%</span>
          <span>{Math.round(overallPct)}% 完成</span>
          <span>100%</span>
        </div>
      </div>

      {/* M1-B4：阶段 stepper（发现 / 解析 / 入库）—— 按已到达最大阶段单向填充，绝不倒退，缓解焦虑 */}
      {maxPhase > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10 }}>
          {(['discover', 'parse', 'persist'] as CrawlPhase[]).map((p, idx) => {
            const order = PHASE_ORDER[p];
            const filled = order <= maxPhase;
            const active = order === maxPhase;
            return (
              <div key={p} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{
                  fontSize: 10.5, fontWeight: 600,
                  color: filled ? '#0369a1' : '#94a3b8',
                  background: filled ? (active ? '#e0f2fe' : '#f1f5f9') : '#f8fafc',
                  border: `1px solid ${filled ? (active ? '#7dd3fc' : '#e2e8f0') : '#eef2f7'}`,
                  borderRadius: 999, padding: '2px 9px',
                  boxShadow: active ? '0 0 0 2px rgba(125,211,252,0.35)' : 'none',
                }}>{PHASE_LABEL[p]}</span>
                {idx < 2 && (
                  <span style={{ width: 16, height: 2, borderRadius: 1, background: filled && order < maxPhase ? '#7dd3fc' : '#e2e8f0' }} />
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* 品牌级迷你行 —— 仅渲染真实品牌（已过滤 system），与上方 overallPct/doneCount 等计算保持一致 */}
      {brandEntries.length > 0 && (
        <div className="grid-stat-160" style={{
          gap: 6, marginTop: 8,
        }}>
          {brandEntries.map(([brandName, bp]) => {
            const isActive = brandName === wsProgress.brand;
            const bStage = bp.stage;
            const bPct = Math.min(100, Math.max(0, bp.progress || 0));
            const isBDone = bStage === 'persist' || bStage === 'done';
            const isBErr = bStage === 'error';

            let statusColor = '#94a3b8'; let statusBg = '#f1f5f9'; let statusLabel = '等待中';
            if (isBDone) { statusColor = '#16a34a'; statusBg = '#f0fdf4'; statusLabel = '完成'; }
            else if (isBErr) { statusColor = '#dc2626'; statusBg = '#fef2f2'; statusLabel = '异常'; }
            else if (isActive) { statusColor = '#0369a1'; statusBg = '#eff6ff'; statusLabel = '处理中'; }

            return (
              <div key={brandName} style={{
                padding: '7px 10px', borderRadius: 6,
                background: isActive ? '#ffffff' : '#f8fafc',
                border: `1.5px solid ${isActive ? '#bae6fd' : '#f1f5f9'}`,
                boxShadow: isActive ? '0 1px 4px rgba(0,168,233,0.12)' : 'none',
                transition: 'all 0.25s',
                opacity: isBErr ? 0.7 : 1,
              }}>
                {/* 品牌名 + 状态 */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                  <span style={{
                    fontSize: 12, fontWeight: 600, color: '#334155',
                    maxWidth: 80, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  }}>{brandName}</span>
                  <span style={{
                    fontSize: 9.5, fontWeight: 600, color: statusColor, background: statusBg,
                    padding: '1px 5px', borderRadius: 3,
                  }}>{statusLabel}</span>
                </div>
                {/* 迷你进度条 */}
                <div style={{ height: 4, background: '#e2e8f0', borderRadius: 2, overflow: 'hidden', marginBottom: 3 }}>
                  <div style={{
                    width: `${bPct}%`, height: '100%', borderRadius: 2,
                    background: isBDone ? '#16a34a' : isBErr ? '#dc2626' : '#00A0E9',
                    transition: 'width 0.35s ease',
                  }} />
                </div>
                {/* 产品计数 */}
                <div style={{ fontSize: 10, color: '#94a3b8' }}>
                  {bp.productsTotal > 0
                    ? `${bp.productsCompleted ?? 0}/${bp.productsTotal} 产品`
                    : '—'}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 当前活动消息 */}
      {wsProgress.message && (
        <div style={{
          marginTop: 10, paddingTop: 8, borderTop: '1px dashed #bae6fd',
          fontSize: 11.5, color: '#0284c7',
          fontStyle: isActiveBrand(wsProgress.brand) ? 'normal' : 'italic',
        }}>
          <span style={{
            display: 'inline-block', width: 6, height: 6, borderRadius: '50%',
            background: '#00A0E9', marginRight: 6,
            animation: isActiveBrand(wsProgress.brand) ? 'pulse-dot 1.2s ease-in-out infinite' : 'none',
          }} />{wsProgress.message}
        </div>
      )}
    </div>
  );
}
