/**
 * 价格分析页面 - v2.0（去假数据，真实分析路径）
 */

import { useState, useEffect, useCallback } from 'react';
import { getPriceMatrix, runAnalysis, getLatestAnalysis, deleteAnalysis } from '../services/api';
import type { PriceMatrix, AnalysisInsight } from '../services/types';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { LoadingSpinner } from '../components/LoadingSpinner';
import { PageHeader } from '../components/PageHeader';
import { toast } from '../components/toastStore';
import { useConfirm } from '../hooks/useConfirm';
import { AnalysisCreateModal } from '../components/analysis/AnalysisCreateModal';
import { BrandAvgChart, CategoryPriceChart, SegmentGapChart } from '../components/PriceCharts';
// S3·#340 单源：CATEGORY_MAP 收敛至 lib/display，消除手抄副本
import { CATEGORY_MAP } from '../lib/display';

const SEVERITY_MAP: Record<string, { label: string; color: string; bg: string }> = {
  positive: { label: '有利', color: 'var(--advantage-high)', bg: 'var(--paper-ok-bg)' },
  warning: { label: '警告', color: 'var(--advantage-medium)', bg: 'var(--paper-warn-bg)' },
  neutral: { label: '中性', color: 'var(--paper-muted)', bg: 'var(--paper-card)' },
  critical: { label: '严重', color: 'var(--advantage-low)', bg: 'var(--paper-danger-bg)' },
};

interface PriceAnalysisProps {
  onNavigate?: (page: any) => void;
}

export function PriceAnalysis({ onNavigate }: PriceAnalysisProps) {
  const [matrix, setMatrix] = useState<PriceMatrix[]>([]);
  const [insights, setInsights] = useState<AnalysisInsight[]>([]);
  const [recommendations, setRecommendations] = useState('');
  const [loading, setLoading] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [hasData, setHasData] = useState(false);
  const [lastAnalyzed, setLastAnalyzed] = useState('');
  const [analysisId, setAnalysisId] = useState<number | null>(null);
  const [deleting, setDeleting] = useState(false);
  /** P2-c：分析数据加载失败错误态 */
  const [loadError, setLoadError] = useState<string | null>(null);
  // 阶段3(T1/P-CRUD-1)：手动导入分析记录弹窗
  const [createModalOpen, setCreateModalOpen] = useState(false);

  const fetchAnalysis = useCallback(async () => {
    setLoading(true);
    try {
      const latest = await getLatestAnalysis();
      const matrixData = await getPriceMatrix();
      if (latest?.data) {
        setMatrix(latest.data.matrix || []);
        setInsights(latest.data.insights || []);
        setRecommendations(latest.data.recommendations || '');
        setLastAnalyzed(latest.data.analyzedAt || '');
        setAnalysisId(latest.data.id ?? null);
        setHasData(true);
      } else {
        setMatrix(matrixData?.matrix || []);
        setHasData((matrixData?.matrix || []).length > 0);
      }
      setLoadError(null);
    } catch (error: any) {
      // 失败已由全局拦截器弹 toast，这里同时上屏错误态 + 保留控制台便于调试
      console.error('加载分析数据失败:', error);
      setLoadError(error?.message || '加载分析数据失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchAnalysis(); }, [fetchAnalysis]);

  const handleRunAnalysis = async () => {
    setAnalyzing(true);
    try {
      await runAnalysis();
      await fetchAnalysis();
      toast.success('价格分析已完成，结果已刷新');
    } catch (error: any) {
      // 阶段5(T6/P-UX-1)：toast 兜底（请求类异常拦截器已弹，总线层同文案去重防双弹）
      toast.error(error?.message || '价格分析执行失败');
      console.error('分析失败:', error);
    } finally {
      setAnalyzing(false);
    }
  };

  const { confirm, dialog } = useConfirm();

  const handleDeleteAnalysis = () => {
    if (!analysisId) return;
    confirm({
      title: '删除分析结果',
      message: '确定删除当前分析结果？删除后需重新执行分析。',
      danger: true,
      onConfirm: async () => {
        setDeleting(true);
        try {
          await deleteAnalysis(analysisId);
          setHasData(false);
          setAnalysisId(null);
          setMatrix([]);
          setInsights([]);
          setRecommendations('');
          setLastAnalyzed('');
          toast.success('分析记录已删除');
        } finally {
          setDeleting(false);
        }
      },
    });
  };

  const isEmpty = !loading && !hasData && !loadError;

  // 摘要：有多少个细分市场 Bluetti 均价占优（与矩阵单元格同口径）
  const advantageCount = matrix.filter((item) => {
    const bps: Record<string, any> = (item.brandPrices as any) || {};
    const g = (b: string): number | null =>
      (bps[b] && bps[b].avgPrice != null) ? Number(bps[b].avgPrice) : null;
    const bl = g('bluetti'); const jk = g('jackery'); const ef = g('ecoflow'); const an = g('anker');
    const comps = [jk, ef, an].filter((v): v is number => v != null);
    const compAvg = comps.length ? comps.reduce((s, v) => s + v, 0) / comps.length : 0;
    const gap: number | null = (bl != null && compAvg > 0)
      ? Math.round(((bl - compAvg) / compAvg) * 1000) / 10 : null;
    const present = (['bluetti', 'jackery', 'ecoflow', 'anker'] as const).filter(b => g(b) != null);
    const position: number | null = bl != null ? present.indexOf('bluetti') + 1 : null;
    return (gap != null && gap < 0) || position === 1;
  }).length;

  return (
    <div className="price-analysis-page">
      <PageHeader
        description="对比 Bluetti 与 3 家竞品在 24 个细分市场的价格定位，识别竞争优势与定价风险。"
      />

      <div className="card" style={{ padding: 'var(--card-padding)' }}>
        <h3 style={{ margin: '0 0 12px', fontSize: 16 }}>价格分析控制</h3>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <button className="btn btn-primary" onClick={handleRunAnalysis} disabled={analyzing}>
            {analyzing ? '分析中...' : '执行价格分析'}
          </button>
          <button className="btn btn-outline" onClick={fetchAnalysis} disabled={loading}>
            {loading ? '刷新中...' : '刷新数据'}
          </button>
          {/* 阶段3(T1/P-CRUD-1)：手动导入分析记录入口 */}
          <button className="btn btn-outline" onClick={() => setCreateModalOpen(true)} title="登记外部产出的分析结果（不触发实时计算）">
            ＋ 导入分析记录
          </button>
          {hasData && (
            <button className="btn btn-outline" onClick={handleDeleteAnalysis} disabled={deleting}
                    style={{ color: 'var(--advantage-low)', borderColor: 'var(--paper-danger)' }}>
              {deleting ? '删除中...' : '删除此分析'}
            </button>
          )}
          {lastAnalyzed && (
            <span style={{ fontSize: 12, color: 'var(--paper-muted)' }}>
              上次分析: {lastAnalyzed}
            </span>
          )}
        </div>
      </div>

      {loading && (
        <div style={{ padding: 40, textAlign: 'center' }}>
          <LoadingSpinner text="正在加载分析数据..." />
        </div>
      )}

      {!loading && loadError && (
        <ErrorState
          title="加载分析数据失败"
          description="无法获取价格矩阵或最新分析结果，请检查后端服务是否在运行，或点击重试。"
          detail={loadError}
          actionLabel="重试"
          onAction={fetchAnalysis}
        />
      )}

      {isEmpty && (
        <EmptyState
          title="暂无分析数据"
          description="系统尚未执行价格分析。请先确保产品数据已入库（通过「数据采集」爬取），然后执行分析。"
          actionLabel="执行分析"
          onAction={handleRunAnalysis}
          actionLoading={analyzing}
          secondaryAction={onNavigate ? { label: '去采集数据', onClick: () => onNavigate('crawl') } : undefined}
          steps={['在「数据采集」页启动爬取并等待完成', '回到本页点击「执行价格分析」', '查看各细分市场 Bluetti vs 竞品的价格对比']}
          icon={
            <svg width="64" height="64" viewBox="0 0 64 64" fill="none">
              <circle cx="32" cy="32" r="28" stroke="var(--paper-line)" strokeWidth="2" fill="var(--paper-card)" />
              <path d="M16 44L28 32L34 38L48 20" stroke="var(--paper-line)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx="48" cy="20" r="3" fill="var(--paper-line)" />
            </svg>
          }
        />
      )}

      {/* 价格矩阵表 */}
      {!loading && hasData && matrix.length > 0 && (
        <div className="card" style={{ padding: 'var(--card-padding)', overflow: 'auto' }}>
          <h3 style={{ margin: '0 0 12px', fontSize: 16 }}>价格矩阵</h3>
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 12.5, color: 'var(--paper-muted)', marginBottom: 12 }}>
            <span>共 <strong style={{ color: 'var(--paper-ink)' }}>{matrix.length}</strong> 个细分市场对比</span>
            <span>Bluetti 均价占优 <strong style={{ color: 'var(--advantage-high)' }}>{advantageCount}</strong> 个</span>
          </div>
          <table className="data-table" style={{ width: '100%', minWidth: 700, borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ background: 'var(--paper-card)', borderBottom: '2px solid var(--paper-line)' }}>
                <th style={{ padding: '10px 12px', textAlign: 'left', fontWeight: 600 }}>品类</th>
                <th style={{ padding: '10px 12px', textAlign: 'left', fontWeight: 600 }}>容量</th>
                <th style={{ padding: '10px 12px', textAlign: 'left', fontWeight: 600 }}>类型</th>
                <th style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 600, color: 'var(--brand-bluetti)' }}>Bluetti</th>
                <th style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 600 }}>Jackery</th>
                <th style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 600 }}>EcoFlow</th>
                <th style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 600 }}>Anker</th>
                <th style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 600 }}>价差</th>
                <th style={{ padding: '10px 12px', textAlign: 'center', fontWeight: 600 }}>Bluetti排名</th>
              </tr>
            </thead>
            <tbody>
              {matrix.map((item, idx) => {
                const bp: Record<string, any> = (item.brandPrices as any) || {};
                const getAvg = (b: string): number | null =>
                  (bp[b] && bp[b].avgPrice != null) ? Number(bp[b].avgPrice) : null;
                const bl = getAvg('bluetti');
                const jk = getAvg('jackery');
                const ef = getAvg('ecoflow');
                const an = getAvg('anker');
                // 价差：Bluetti 相对竞品均价的百分比（负 = Bluetti 更便宜 = 优势）
                const comps = [jk, ef, an].filter((v): v is number => v != null);
                const compAvg = comps.length ? comps.reduce((s, v) => s + v, 0) / comps.length : 0;
                const gap: number | null = (bl != null && compAvg > 0)
                  ? Math.round(((bl - compAvg) / compAvg) * 1000) / 10
                  : null;
                // Bluetti 排名（按均价升序，1 = 最便宜）
                const present = (['bluetti', 'jackery', 'ecoflow', 'anker'] as const).filter(b => getAvg(b) != null);
                const position: number | null = bl != null ? present.indexOf('bluetti') + 1 : null;
                const isAdvantage = (gap != null && gap < 0) || position === 1;
                return (
                  <tr key={idx} style={{ borderBottom: '1px solid var(--paper-rail)' }}>
                    <td style={{ padding: '10px 12px' }}>{CATEGORY_MAP[item.category] || item.category}</td>
                    <td style={{ padding: '10px 12px' }}>{item.subCategory || item.sub_category}</td>
                    <td style={{ padding: '10px 12px' }}>{item.type}</td>
                    <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 600, color: 'var(--brand-bluetti)' }}>
                      {bl != null ? `$${bl.toFixed(0)}` : '-'}
                    </td>
                    <td style={{ padding: '10px 12px', textAlign: 'right' }}>{jk != null ? `$${jk.toFixed(0)}` : '-'}</td>
                    <td style={{ padding: '10px 12px', textAlign: 'right' }}>{ef != null ? `$${ef.toFixed(0)}` : '-'}</td>
                    <td style={{ padding: '10px 12px', textAlign: 'right' }}>{an != null ? `$${an.toFixed(0)}` : '-'}</td>
                    <td style={{ padding: '10px 12px', textAlign: 'right' }}>
                      {gap != null ? (
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 3 }}>
                          <span style={{ color: isAdvantage ? 'var(--advantage-high)' : 'var(--advantage-low)', fontWeight: 600, fontSize: 13 }}>
                            {gap > 0 ? '+' : ''}{gap.toFixed(1)}%
                          </span>
                          <div style={{ width: 64, height: 4, background: 'var(--paper-chip)', borderRadius: 2, overflow: 'hidden' }}>
                            <div style={{
                              width: `${Math.min(100, Math.abs(gap))}%`, height: '100%',
                              background: isAdvantage ? 'var(--advantage-high)' : 'var(--advantage-low)', borderRadius: 2,
                            }} />
                          </div>
                        </div>
                      ) : '-'}
                    </td>
                    <td style={{ padding: '10px 12px', textAlign: 'center' }}>
                      <span style={{
                        display: 'inline-block', padding: '2px 10px', borderRadius: 12,
                        fontSize: 12, fontWeight: 600,
                        background: isAdvantage ? 'var(--paper-ok-bg)' : 'var(--paper-danger-bg)',
                        color: isAdvantage ? 'var(--advantage-high)' : 'var(--advantage-low)',
                      }}>
                        #{position ?? '-'}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* 价格对比图表（纯 SVG，无依赖）：品牌均价 + 分品类 + 细分市场价差 */}
      {!loading && hasData && matrix.length > 0 && (
        <div className="grid-cards-340" style={{ gap: 16 }}>
          <BrandAvgChart matrix={matrix} />
          <CategoryPriceChart matrix={matrix} />
        </div>
      )}
      {!loading && hasData && matrix.length > 0 && (
        <div>
          <SegmentGapChart matrix={matrix} />
        </div>
      )}

      {/* 洞察卡片 */}
      {!loading && hasData && insights.length > 0 && (
        <div>
          <h3 style={{ fontSize: 16, margin: '0 0 12px' }}>分析洞察</h3>
          <div className="grid-cards-320" style={{ gap: 12 }}>
            {insights.map((ins, insIdx) => {
              const s = SEVERITY_MAP[ins.severity] || SEVERITY_MAP.neutral;
              return (
                // 后端规则洞察不带 id（AnalysisInsight 无该字段），ins.id 恒 undefined
                // → key 全冲突触发 React 警告且列表重排会错乱；用稳定复合 key。
                <div key={`${ins.type}-${ins.title}-${insIdx}`} className="card" style={{ borderLeft: `4px solid ${s.color}`, padding: 'var(--card-padding-sm)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8 }}>
                    <h4 style={{ fontSize: 14, fontWeight: 600, margin: 0, lineHeight: 1.4 }}>{ins.title}</h4>
                    <span style={{
                      fontSize: 11, padding: '2px 8px', borderRadius: 10,
                      background: s.bg, color: s.color, fontWeight: 600, flexShrink: 0,
                    }}>
                      {s.label}
                    </span>
                  </div>
                  <p style={{ fontSize: 13, color: 'var(--paper-muted)', margin: '0 0 8px', lineHeight: 1.5 }}>
                    {ins.description}
                  </p>
                  <div style={{ fontSize: 12, color: 'var(--paper-faint)' }}>
                    影响度: {'⭐'.repeat(ins.impactScore || 0)}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 策略建议 */}
      {!loading && hasData && recommendations && (
        <div className="card" style={{ padding: 'var(--card-padding)', background: 'var(--paper-info-bg)', border: '1px solid var(--paper-info)' }}>
          <h3 style={{ fontSize: 16, margin: '0 0 12px', color: 'var(--paper-info)' }}>策略建议</h3>
          <pre style={{ fontSize: 13, lineHeight: 1.7, whiteSpace: 'pre-wrap', fontFamily: 'inherit', color: 'var(--paper-ink)', margin: 0 }}>
            {recommendations}
          </pre>
        </div>
      )}

      {/* 分析方法说明（弱视觉注脚，避免抢焦点） */}
      <div className="card" style={{ padding: 'var(--card-padding-sm)', background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)' }}>
        <h3 style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-secondary)', margin: '0 0 8px' }}>分析方法与口径</h3>
        <ul style={{ fontSize: 12.5, lineHeight: 1.7, color: 'var(--paper-muted)', margin: 0, paddingLeft: 18 }}>
          <li><strong>品类:</strong> 储能 / 太阳能板 / 电池包 / 配件</li>
          <li><strong>子品类(容量):</strong> 1度电({'≤'}1kWh) / 1-2度电(1-2kWh) / 3度电+({'>'}3kWh)</li>
          <li><strong>类型:</strong> 组合品(Bundle) / 单品(Standalone)</li>
          <li><strong>分析维度:</strong> 24个细分市场 x 4个品牌 = 全方位价格对比</li>
        </ul>
      </div>
      {/* 阶段3(T1/P-CRUD-1)：手动导入分析记录 */}
      {createModalOpen && (
        <AnalysisCreateModal
          onClose={() => setCreateModalOpen(false)}
          onCreated={fetchAnalysis}
        />
      )}
      {dialog}
    </div>
  );
}
