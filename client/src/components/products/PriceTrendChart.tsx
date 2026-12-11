/**
 * 价格趋势图表（S1.1 — Chart.js 折线图）
 *
 * 消费后端已有 API：GET /products/:id/price-history + GET /products/:id/variants/:vid/price-history。
 * 支持产品级价格趋势（单线）+ 变体级叠加（多线），供 VariantsModal「价格趋势」Tab 使用。
 *
 * 涨跌语义（A 股惯例）：上涨=红(#dc2626)、下跌=绿(#16a34a)。
 * 图表配色：产品线=品牌主色(#00A0E9 Bluetti 蓝)、变体线=各品牌区分色。
 */
import { useEffect, useState, useMemo } from 'react';
import { Line } from 'react-chartjs-2';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
  Filler,
  type ChartOptions,
  type TooltipItem,
} from 'chart.js';
import { getProductPriceHistory, getVariantPriceHistory } from '../../services/api';
import { formatMoney } from '../../lib/display';
import { LoadingSpinner } from '../LoadingSpinner';
import { ErrorState } from '../ErrorState';
import type { VariantPriceHistoryPoint, PriceHistoryPoint } from '../../services/types';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Title, Tooltip, Legend, Filler);

// ── 常量 ──

/** 变体折线色板（多款产品区分） */
const VARIANT_COLORS = [
  '#f97316', // orange
  '#8b5cf6', // purple
  '#10b981', // emerald
  '#e11d48', // rose
  '#06b6d4', // cyan
  '#f59e0b', // amber
] as const;
const PRODUCT_COLOR = '#00A0E9'; // Bluetti 品牌蓝

// ── 类型 ──

interface VariantMeta {
  id: number;
  title: string;
}

interface PriceTrendChartProps {
  productId: number;
  productName?: string;
  variants: VariantMeta[];
  /** 产品当前货币（用于 Y 轴标注），缺省 USD */
  currency?: string;
}

// ── 工具 ──

/** 格式化日期：YYYY-MM-DD */
function fmtDate(iso: string): string {
  if (!iso) return '';
  try { return new Date(iso).toISOString().slice(0, 10); } catch { return iso.slice(0, 10); }
}

/** 判断数据序列的整体价格走势（涨/跌/持平），用于图例标注 */
function trendDirection(points: readonly { price: number }[]): 'up' | 'down' | 'flat' {
  if (points.length < 2) return 'flat';
  const first = points[0].price;
  const last = points[points.length - 1].price;
  if (last > first * 1.01) return 'up';
  if (last < first * 0.99) return 'down';
  return 'flat';
}

/** 趋势方向标签 + arrow 符号 */
const TREND_LABEL: Record<string, string> = { up: '↑ 涨', down: '↓ 跌', flat: '→ 平' };
const TREND_COLOR: Record<string, string> = { up: '#dc2626', down: '#16a34a', flat: '#6b7280' };

// ── 组件 ──

export function PriceTrendChart({ productId, productName, variants, currency: _currency }: PriceTrendChartProps) {
  // ── 状态 ──
  const [productHistory, setProductHistory] = useState<PriceHistoryPoint[] | null>(null);
  const [variantHistories, setVariantHistories] = useState<Record<number, VariantPriceHistoryPoint[]>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // ── 数据加载 ──
  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        // 并行加载产品级 + 各变体级价格历史
        const phPromise = getProductPriceHistory(productId);
        const vhPromises = variants.map(v => getVariantPriceHistory(productId, v.id).catch(() => null));

        const [phRes, ...vhResults] = await Promise.all([phPromise, ...vhPromises]);

        if (cancelled) return;

        const phHistory: PriceHistoryPoint[] = (phRes?.history || []).filter((p: any) => p.price != null && p.price > 0);
        setProductHistory(phHistory);

        const vhMap: Record<number, VariantPriceHistoryPoint[]> = {};
        variants.forEach((v, i) => {
          const res = vhResults[i];
          if (res?.history) {
            vhMap[v.id] = (res.history as VariantPriceHistoryPoint[]).filter(p => p.price != null && p.price > 0);
          }
        });
        setVariantHistories(vhMap);

        if (phHistory.length === 0 && Object.values(vhMap).every(a => a.length === 0)) {
          setError('暂无价格历史数据（至少需 1 次爬取记录）。');
        }
      } catch (e: any) {
        if (!cancelled) setError(e?.message || '加载价格历史失败');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, [productId, variants]);

  // ── 汇总全部日期 → 构造 X 轴标签 ──
  const allDates = useMemo(() => {
    const set = new Set<string>();
    if (productHistory) productHistory.forEach(p => set.add(fmtDate(p.crawledAt)));
    Object.values(variantHistories).forEach(pts => pts.forEach(p => set.add(fmtDate(p.crawledAt))));
    return Array.from(set).sort();
  }, [productHistory, variantHistories]);

  // ── 构造 Chart.js 数据集 ──
  const datasets = useMemo(() => {
    const ds: any[] = [];

    // 产品级主线
    if (productHistory && productHistory.length > 0) {
      const trend = trendDirection(productHistory);
      ds.push({
        label: `${productName || '产品'} · ${TREND_LABEL[trend]}`,
        data: allDates.map(d => {
          const pt = productHistory.find(p => fmtDate(p.crawledAt) === d);
          return pt ? pt.price : null;
        }),
        borderColor: PRODUCT_COLOR,
        backgroundColor: PRODUCT_COLOR + '20',
        borderWidth: 2.5,
        pointRadius: 2,
        pointHoverRadius: 5,
        tension: 0.3,
        fill: false,
        spanGaps: true,
        trend,
      });
    }

    // 变体线
    Object.entries(variantHistories).forEach(([vid, pts], ci) => {
      if (pts.length === 0) return;
      const vMeta = variants.find(v => v.id === Number(vid));
      const label = vMeta?.title || `变体 ${vid}`;
      const trend = trendDirection(pts);
      const color = VARIANT_COLORS[ci % VARIANT_COLORS.length];
      ds.push({
        label: `${label} · ${TREND_LABEL[trend]}`,
        data: allDates.map(d => {
          const pt = pts.find(p => fmtDate(p.crawledAt) === d);
          return pt ? pt.price : null;
        }),
        borderColor: color,
        backgroundColor: color + '20',
        borderWidth: 1.5,
        borderDash: [4, 3], // 变体线用虚线区分
        pointRadius: 1.5,
        pointHoverRadius: 4,
        tension: 0.3,
        fill: false,
        spanGaps: true,
        trend,
      });
    });

    return ds;
  }, [productHistory, variantHistories, allDates, productName, variants]);

  // ── Chart.js 配置 ──
  const options: ChartOptions<'line'> = useMemo(() => ({
    responsive: true,
    maintainAspectRatio: false,
    animation: { duration: 400 },
    interaction: {
      mode: 'index',
      intersect: false,
    },
    plugins: {
      legend: {
        position: 'top',
        align: 'start',
        labels: {
          usePointStyle: true,
          boxWidth: 8,
          boxHeight: 8,
          padding: 16,
          font: { size: 11 },
        },
      },
      tooltip: {
        backgroundColor: '#1f2937',
        titleFont: { size: 12 },
        bodyFont: { size: 12 },
        padding: 10,
        cornerRadius: 6,
        callbacks: {
          title: (items: TooltipItem<'line'>[]) => `📅 ${items[0].label}`,
          label: (item: TooltipItem<'line'>) => {
            const raw = item.raw as number | null;
            if (raw == null) return `${item.dataset.label}: 无数据`;
            const ds = item.dataset as any;
            const arrow = ds.trend === 'up' ? '↑' : ds.trend === 'down' ? '↓' : '';
            return ` ${item.dataset.label}: ${formatMoney(raw)} ${arrow}`;
          },
        },
      },
    },
    scales: {
      x: {
        title: { display: true, text: '爬取日期', font: { size: 11 } },
        ticks: { maxRotation: 45, font: { size: 10 }, maxTicksLimit: 12 },
        grid: { display: false },
      },
      y: {
        title: { display: true, text: `价格 (${_currency || 'USD'})`, font: { size: 11 } },
        ticks: {
          font: { size: 10 },
          callback: (v: string | number) => formatMoney(Number(v)),
        },
        beginAtZero: false,
      },
    },
  }), [_currency]);

  // ── 渲染 ──

  if (loading) {
    return (
      <div style={{ padding: 40, textAlign: 'center' }}>
        <LoadingSpinner text="加载价格历史..." />
      </div>
    );
  }

  if (error) {
    return (
      <ErrorState
        title="价格历史"
        description="暂无价格趋势数据或加载失败。至少需要一次爬取记录才能展示趋势图。"
        detail={error}
      />
    );
  }

  if (datasets.length === 0) {
    return (
      <div style={{ textAlign: 'center', color: '#9ca3af', padding: 40, fontSize: 13 }}>
        📊 暂无有效价格数据可绘制趋势图。<br />
        <span style={{ fontSize: 11, marginTop: 8, display: 'inline-block' }}>需至少一次爬取入库后才能看到价格变化。</span>
      </div>
    );
  }

  // 汇总趋势：若含变体，从第一条数据集（产品级）的主趋势判断整体涨跌
  const mainTrend = (datasets[0] as any)?.trend || 'flat';
  const trendText = TREND_LABEL[mainTrend];
  const trendColor = TREND_COLOR[mainTrend];

  return (
    <div>
      {/* 图例区统计卡片 */}
      <div style={{ display: 'flex', gap: 12, marginBottom: 12, flexWrap: 'wrap' }}>
        <StatsBadge label="数据点" value={allDates.length} unit="天" />
        <StatsBadge label="产品价格记录" value={productHistory?.length ?? 0} unit="条" />
        {variants.length > 0 && (
          <StatsBadge label="变体记录" value={Object.values(variantHistories).reduce((s, a) => s + a.length, 0)} unit="条" />
        )}
        <div style={{
          display: 'inline-flex', alignItems: 'center', gap: 4,
          padding: '4px 10px', borderRadius: 6, fontSize: 12,
          background: trendColor + '15', color: trendColor, fontWeight: 600,
        }}>
          整体趋势 {trendText}
        </div>
      </div>

      {/* 图表区 */}
      <div style={{ height: 320 }}>
        <Line data={{ labels: allDates, datasets }} options={options} />
      </div>

      {/* 提示 */}
      <div style={{ fontSize: 11, color: '#9ca3af', textAlign: 'center', marginTop: 8 }}>
        图表基于已爬取的价格历史（product_price_history + variant_price_history）。
        最新数据点越新、历史越连续，趋势越可靠。变体为虚线。
      </div>
    </div>
  );
}

/** 内联统计徽章（复用） */
function StatsBadge({ label, value, unit }: { label: string; value: number; unit: string }) {
  return (
    <div style={{
      display: 'inline-flex', alignItems: 'center', gap: 4,
      padding: '4px 10px', borderRadius: 6, fontSize: 12,
      background: '#f3f4f6', color: '#374151',
    }}>
      <span style={{ color: '#6b7280' }}>{label}:</span>
      <span style={{ fontWeight: 600 }}>{value}</span>
      <span style={{ color: '#9ca3af' }}>{unit}</span>
    </div>
  );
}