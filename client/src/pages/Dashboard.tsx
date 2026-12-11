/**
 * 仪表盘页面 - 首页 (v3.0 — 紧凑布局重设计)
 *
 * 设计要点：
 *  1) KPI顶栏：核心覆盖指标单行内联，一屏可见全部关键数字；
 *  2) 价格/运营指标紧凑网格（4列），卡片高度从~140px压至~85px；
 *  3) 品牌分布 + 数据质量左右并排，消除纵向堆叠浪费；
 *  4) Sparkline 缩小为背景装饰（16px高），不抢视觉焦点；
 *  5) 所有 Tooltip / 防截断 / 防点击穿透等已修复bug不回归。
 */

import {
  Package, Sparkles, BatteryCharging, Swords,
  CircleDollarSign, ArrowLeftRight, Activity, FileText, AlertTriangle,
} from 'lucide-react';
import { ProgressBar } from '../components/ProgressBar';
import { StatusBadge } from '../components/StatusBadge';
import { Card, StatCard, type MetricTooltip } from '../components/Card';
import { DistributionBar } from '../components/stats/DistributionBar';
import { DashboardSkeleton } from '../components/Skeleton';
import { RegionSwitcher } from '../components/RegionSwitcher';
import { useRegion } from '../context/RegionContext';
import { useDashboardData } from '../hooks/useDashboardData';
import { useCrawlScope } from '../hooks/useCrawlScope';
import { CrawlStartConfirmModal } from '../components/crawl/CrawlStartConfirmModal';
import { toast } from '../components/toastStore';
import type { DashboardStats } from '../services/types';
import { formatMoney } from '../lib/display';
import { useState } from 'react';
import './Dashboard.css';

interface DashboardProps {
  onNavigate?: (page: any) => void;
}

/* ---------- 格式化助手（金额单源收敛至 lib/display.formatMoney） ---------- */

const brandClass = (name: string): string => `brand-${name.toLowerCase().replace(/\s+/g, '')}`;

/* ---------- 指标组配置（定义/口径/含义 内联，保证口径一致） ---------- */
interface MetricDef {
  key: string;
  title: string;
  icon: React.ReactNode;
  value: number | string | null;
  trend?: 'up' | 'down' | 'neutral';
  trendValue?: string;
  tooltip: MetricTooltip;
}

function buildGroups(stats: DashboardStats | null, _snaps: any[] | null): {
  key: string; title: string; accent: string; metrics: MetricDef[];
}[] {
  const s = stats;
  const primaryName = s?.primaryBrandName || 'Bluetti';
  return [
    {
      key: 'coverage',
      title: '产品覆盖与增长',
      accent: 'var(--brand-bluetti)',
      metrics: [
        {
          key: 'total', title: '总产品数', icon: <Package size={16} />,
          value: s?.totalProducts ?? 0,
          tooltip: {
            definition: '系统内已采集并标记为有效的监测产品总数（含本品与竞品）。',
            caliber: "数据源：products 表（is_active=1）；公式 COUNT(*) WHERE is_active=1；窗口：全量累计，非时间窗。",
            meaning: '数值越高代表监测覆盖面越广；长期偏低说明爬取覆盖不足或大量产品被置为非活跃。',
          },
        },
        {
          key: 'today', title: '今日新增', icon: <Sparkles size={16} />,
          value: s?.todayNew ?? 0,
          tooltip: {
            definition: '当日新入库的产品数量。',
            caliber: "数据源：products 表；公式 COUNT(*) WHERE is_active=1 AND date(created_at)=当地今日（localtime）；窗口：自然日。",
            meaning: '偏高说明当日爬取活跃、竞品上新型号多；持续为 0 说明爬取未跑或目标站点无更新。',
          },
        },
        {
          key: 'bluetti', title: `${primaryName} 本品`, icon: <BatteryCharging size={16} />,
          value: s?.bluettiProducts ?? 0,
          tooltip: {
            definition: `本品（${primaryName}）在库产品数。`,
            caliber: '数据源：products JOIN brands WHERE is_competitor=0 AND is_active=1；窗口：全量累计。',
            meaning: '反映本品监测广度，与“竞品产品”相邻对比可看双方产品线丰富度差距。',
          },
        },
        {
          key: 'comp', title: '竞品产品', icon: <Swords size={16} />,
          value: s?.competitorProducts ?? 0,
          tooltip: {
            definition: '全部竞品在库产品数之和；竞品名单以「品牌与行业」中标记为竞品的品牌为准。',
            caliber: "数据源：products JOIN brands WHERE is_competitor=1 AND is_active=1；窗口：全量累计。",
            meaning: '与本品相邻对比，直观看“本品 vs 竞品”产品线覆盖差距。',
          },
        },
      ],
    },
    {
      key: 'price',
      title: '价格竞争力',
      accent: 'var(--advantage-medium)',
      metrics: [
        {
          key: 'bluAvg', title: '本品均价', icon: <CircleDollarSign size={16} />,
          value: formatMoney(s?.avgBluettiPrice),
          tooltip: {
            definition: '本品有效定价产品的平均售价（默认币种 USD）。',
            caliber: '数据源：products JOIN brands WHERE is_competitor=0 AND 0<price<999999 AND currency=USD；公式 AVG(price)；窗口：全量可比价，排除标价占位品与非基准币种样本。',
            meaning: `本品价格水位；结合“竞品均价”看定位（高端 / 性价比）。注：${primaryName} 官网为内容站、多数型号无价，均值仅基于有价样本。`,
          },
        },
        {
          key: 'compAvg', title: '竞品均价', icon: <CircleDollarSign size={16} />,
          value: formatMoney(s?.avgCompetitorPrice),
          tooltip: {
            definition: '全部竞品有效定价产品的平均售价。',
            caliber: "数据源：products JOIN brands WHERE is_competitor=1 AND 0<price<999999 AND currency=USD；公式 AVG(price)；窗口：全量可比价，排除标价占位品与非基准币种样本。",
            meaning: '竞品整体价格水位；与“本品均价”相邻对比判断价差方向。竞品站点存在 EUR/GBP/CAD/AUD 标价，混算不可比，故仅取 USD 样本。',
          },
        },
        {
          key: 'gap', title: '均价价差', icon: <ArrowLeftRight size={16} />,
          value: formatMoney(s?.avgPriceGap, { sign: true }),
          trend: s?.avgPriceGap != null && s.avgPriceGap < 0 ? 'up' : (s?.avgPriceGap != null ? 'down' : undefined),
          trendValue: s?.avgPriceGap != null && s.avgPriceGap < 0 ? '本品更便宜' : (s?.avgPriceGap != null ? '本品更贵' : undefined),
          tooltip: {
            definition: '本品均价 − 竞品均价（差额，带正负）。',
            caliber: "数据源：上述两项均值之差；公式 ROUND(AVG(本品价) − AVG(竞品价))；单位统一为 USD，两侧均排除标价占位品与非 USD 样本。",
            meaning: '负值 = 本品更便宜（价格优势）；正值 = 本品更贵（价格劣势）；接近 0 = 双方定价持平。注：当任一方无价样本时显示 "--"，避免误导。',
          },
        },
        // 数据质量 KPI：有价产品占比
        {
          key: 'coverage', title: '有价占比', icon: <Activity size={16} />,
          value: s?.priceCoverage != null ? `${s.priceCoverage}%` : '--',
          tooltip: {
            definition: '有明确标价的产品占全部活跃产品的百分比。',
            caliber: "数据源：COUNT(0<price<999999) / COUNT(is_active=1) × 100；窗口：全量有效产品；排除 price=0、NULL 与标价占位品。",
            meaning: '100% = 全部有价，数据完整可靠；偏低 = 部分品牌官网为内容站/无公开价（如 Bluettipower 多数型号无价），均值参考性下降。建议结合具体品牌分布判断。',
          },
        },
      ],
    },
    {
      key: 'ops',
      title: '运营效率',
      accent: 'var(--color-success)',
      metrics: [
        {
          key: 'tasks', title: '进行中任务', icon: <Activity size={16} />,
          value: s?.activeTasks ?? 0,
          tooltip: {
            definition: '当前处于 pending / running 状态的爬取任务数。',
            caliber: "数据源：crawl_tasks 表；公式 COUNT(*) WHERE status IN ('pending','running')；窗口：实时。",
            meaning: '>0 表示有爬取正在进行或排队；长期堆积可能卡死，需到“数据采集”页取消 / 重试。',
          },
        },
        {
          key: 'reports', title: '报告数量', icon: <FileText size={16} />,
          value: s?.reportCount ?? 0,
          tooltip: {
            definition: '已成功生成的竞品分析（HTML / PDF / MD）报告总数。',
            caliber: "数据源：reports 表；公式 COUNT(*) WHERE status='completed'；窗口：全量累计。",
            meaning: '反映情报产出量；偏低说明分析 / 报告生成环节未跑通或失败。',
          },
        },
      ],
    },
  ];
}

export function Dashboard({ onNavigate }: DashboardProps) {
  const { region } = useRegion();
  // 数据层整体下沉至 useDashboardData（P1 #377）：fetch / 30s 轮询 / WS 订阅 / 进度对账 / 快照。
  const {
    stats, summary, dataQuality, snapshots, progress,
    isCrawling, loading, error, refetch, startCrawl,
  } = useDashboardData(region);

  // S4：下钻到「商品与内容」页，按指定质量缺陷筛选
  const drillToQuality = (flag: string) => {
    try {
      localStorage.setItem('ci:products:filters', JSON.stringify({
        search: '', category: '', sub_category: '', type: '',
        quality: flag, sortBy: 'last_crawled_at', sortOrder: 'DESC',
      }));
    } catch {/* ignore */}
    onNavigate?.('products');
  };

  // S4：覆盖率配色（>=90 绿 / >=70 琥珀 / 否则红）—— 收敛到语义 token，深浅主题自动适配
  const covColor = (pct: number): string =>
    pct >= 90 ? 'var(--paper-ok)' : pct >= 70 ? 'var(--paper-warn)' : 'var(--paper-danger)';

  // 品类分布序列配色（6 色循环，同族协调；CSS 变量随主题自动适配）
  const SERIES_COLORS = [
    'var(--paper-series-1)', 'var(--paper-series-2)', 'var(--paper-series-3)',
    'var(--paper-series-4)', 'var(--paper-series-5)', 'var(--paper-series-6)',
  ];

  // 阶段1(#447/#448)：全量爬取范围与确认框
  const scope = useCrawlScope();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const handleOpenCrawl = () => setConfirmOpen(true);
  const handleConfirmCrawl = (opts: { siteIds: number[]; regions: string[]; minGapMs?: number; count: number; types: string[] }) => {
    setConfirmOpen(false);
    // 立即反馈：任务已创建（具体进度由全局进度条 + 完成摘要 toast 反馈）
    startCrawl(opts);
    const t = opts.types || [];
    const typeLabel =
      t.includes('product') && t.includes('blog') ? '产品+博客'
      : t.includes('blog') ? '仅博客'
      : t.includes('product') ? '仅产品'
      : '无类型';
    toast.success(
      `全量爬取任务已创建（${opts.count} 个站点${opts.minGapMs ? ` · 限流 ${opts.minGapMs / 1000}s` : ''} · ${typeLabel}）`
    );
  };

  const totalProducts = stats?.totalProducts ?? 0;
  const rawGroups = buildGroups(stats, snapshots);

  // 从快照中为每个指标卡附加环比增量与趋势数据
  const snapFieldMap: Record<string, string> = {
    total:'total_products', today:'today_new',
    bluetti:'bluetti_products', comp:'competitor_products',
    bluAvg:'avg_bluetti_price', compAvg:'avg_competitor_price',
    gap:'avg_price_gap', coverage:'price_coverage',
    tasks:'active_tasks', reports:'report_count',
  };

  const groups = rawGroups.map(g => ({
    ...g,
    metrics: g.metrics.map(m => {
      const fk = snapFieldMap[m.key];
      const sparkData = fk && snapshots?.length
        ? snapshots.map((r: any) => r[fk] != null ? Number(r[fk]) : null).filter((v): v is number => v != null)
        : null;
      // delta：最近两份快照的差
      let delta: { value: number; label: string } | null = null;
      if (fk && snapshots && snapshots.length >= 2) {
        const last = snapshots[snapshots.length - 1]?.[fk] ?? null;
        const prev = snapshots[snapshots.length - 2]?.[fk] ?? null;
        if (last != null && prev != null) {
          const d = Math.round((Number(last) - Number(prev)) * 100) / 100;
          delta = { value: d, label: d >= 0 ? `+${d}` : `${d}` };
        }
      }
      return { ...m, delta, sparkData };
    }),
  }));

  const brandCounts: any[] = summary?.brandCounts || [];
  const categoryDist: any[] = summary?.categoryDistribution || [];
  const maxBrand = Math.max(1, ...brandCounts.map((b: any) => b.count || 0));
  const maxCat = Math.max(1, ...categoryDist.map((c: any) => c.count || 0));

  return (
    <div className="dashboard-page">
      {/* F1: 区域切换（已采集可选；未采集灰显「无数据」） */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
        <RegionSwitcher />
        <span className="dash-view-note">
          当前视图：{region} 站点数据
        </span>
      </div>

      {/* 加载失败提示 */}
      {error && (
        <div className="dash-error" role="alert">
          <span className="dash-error-icon"><AlertTriangle size={18} /></span>
          <div>
            <strong>数据加载失败</strong>
            <div style={{ marginTop: 2 }}>{error}</div>
            <button className="btn btn-outline" style={{ marginTop: 8 }} onClick={refetch}>重试</button>
          </div>
        </div>
      )}

      {/* N6: 骨架屏加载态（替代纯 spinner） */}
      {loading && !error && (
        <DashboardSkeleton />
      )}

      {/* ===== v3.0 紧凑布局 ===== */}

      {/* 第一行：KPI 顶栏 — 产品覆盖核心指标单行内联 */}
      {!loading && !error && (
        <div className="kpi-bar">
          <div className="kpi-segment">
            <span className="kpi-label">总产品</span>
            <span className="kpi-value">{totalProducts.toLocaleString()}</span>
            {groups[0]?.metrics[0]?.delta && (
              <span className={`kpi-delta ${groups[0].metrics[0].delta!.value >= 0 ? 'up' : 'down'}`}>
                {groups[0].metrics[0].delta!.label}
              </span>
            )}
          </div>
          <div className="kpi-divider" />
          <div className="kpi-segment">
            <span className="kpi-label">今日新增</span>
            <span className="kpi-value">{stats?.todayNew ?? 0}</span>
          </div>
          <div className="kpi-divider" />
          <div className="kpi-segment">
            <span className="kpi-label">{stats?.primaryBrandName || 'Bluetti'}</span>
            <span className="kpi-value kpi-accent-blu">{stats?.bluettiProducts ?? 0}</span>
          </div>
          <div className="kpi-divider" />
          <div className="kpi-segment">
            <span className="kpi-label">竞品</span>
            <span className="kpi-value kpi-accent-comp">{stats?.competitorProducts ?? 0}</span>
          </div>
          {/* 运营指标内联到顶栏右侧 */}
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 2, alignItems: 'center' }}>
            <div className="kpi-divider" />
            <div className="kpi-segment">
              <span className="kpi-label">任务</span>
              <span className="kpi-value" style={{ fontSize: 14 }}>{stats?.activeTasks ?? 0}</span>
            </div>
            <div className="kpi-divider" />
            <div className="kpi-segment">
              <span className="kpi-label">报告</span>
              <span className="kpi-value" style={{ fontSize: 14 }}>{stats?.reportCount ?? 0}</span>
            </div>
          </div>
        </div>
      )}

      {/* 第二行：价格竞争力 + 有价占比 — 4列紧凑网格 */}
      {!loading && !error && groups.slice(1).map((g) => (
        <div className="metric-group" key={g.key} style={{ '--group-accent': g.accent } as React.CSSProperties}>
          <div className="metric-group-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span>{g.title}</span>
            {/* 疑问二：价格竞争力仅为概览，深钻（24 细分市场 × 4 品牌矩阵 / 图表 / 策略）→ 价格分析页 */}
            {g.key === 'price' && (
              <button
                type="button"
                className="dash-link"
                onClick={() => onNavigate?.('analysis')}
                title="查看 24 细分市场 × 4 品牌价格矩阵、图表与策略建议"
              >
                价格分析详情 →
              </button>
            )}
          </div>
          <div className="metric-grid metric-grid--compact">
            {g.metrics.map((m) => (
              <StatCard
                key={m.key}
                title={m.title}
                value={m.value}
                icon={m.icon}
                trend={m.trend}
                trendValue={m.trendValue}
                tooltip={m.tooltip}
                accent={g.accent}
                delta={m.delta}
                sparkData={m.sparkData}
              />
            ))}
          </div>
        </div>
      ))}

      {/* 空数据引导区（仅当确有数据且非错误/加载时） */}
      {!loading && !error && totalProducts === 0 && (
        <Card>
          <div className="empty-state" style={{ border: 'none', margin: 0 }}>
            <div className="empty-state-icon">📊</div>
            <h3 style={{ fontSize: 18, fontWeight: 600, margin: '0 0 8px' }}>欢迎使用竞品情报系统</h3>
            <p style={{ color: 'var(--paper-muted)', fontSize: 14, margin: '0 0 20px', maxWidth: 480, lineHeight: 1.6 }}>
              系统当前暂无产品数据。请启动爬取任务采集各品牌官网的真实产品数据。
            </p>
            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', justifyContent: 'center' }}>
              <div style={{ padding: 16, border: '1px solid var(--paper-line)', borderRadius: 8, width: 240, textAlign: 'left' }}>
                <div style={{ fontSize: 24, marginBottom: 8 }}>🤖</div>
                <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 4 }}>开始数据采集</div>
                <div style={{ fontSize: 12, color: 'var(--paper-muted)', marginBottom: 12 }}>
                  启动爬虫，自动采集全部已配置活跃站点（共 {scope.loading ? '…' : scope.allSiteIds.length} 个站点 · 跨 {scope.loading ? '…' : scope.allRegions.length} 个区域）的产品数据
                </div>
                <button className="btn btn-primary btn-sm" onClick={handleOpenCrawl} disabled={isCrawling}>
                  {isCrawling ? '爬取中...' : '开始全量爬取'}
                </button>
              </div>
              <div style={{ padding: 16, border: '1px solid var(--paper-line)', borderRadius: 8, width: 240, textAlign: 'left' }}>
                <div style={{ fontSize: 24, marginBottom: 8 }}>⚙️</div>
                <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 4 }}>高级控制</div>
                <div style={{ fontSize: 12, color: 'var(--paper-muted)', marginBottom: 12 }}>
                  选择品牌、查看进度、管理任务历史
                </div>
                <button className="btn btn-outline btn-sm" onClick={() => onNavigate?.('crawl')}>
                  前往数据采集
                </button>
              </div>
            </div>
          </div>
        </Card>
      )}

      {/* 底部区域：品牌/品类分布（左）+ 数据质量（右）+ 采集入口 — 紧凑并排 */}
      {!loading && !error && totalProducts > 0 && summary && (
        <div className="bottom-grid">
          {/* 左栏：品牌分布 + 品类分布 */}
          <div className="bottom-left">
            <Card title="品牌分布" subtitle={`累计 ${totalProducts} 个产品（含多站点）`} className="compact-card">
              <DistributionBar
                items={brandCounts.map((b: any) => ({
                  name: b.name + (b.site_count ? ` · ${b.site_count} 站` : ''), count: b.count, fillClassName: brandClass(b.name),
                }))}
                max={maxBrand}
              />
            </Card>

            {/* 品类分布 — 内联到左栏下方 */}
            {categoryDist.length > 0 && (
              <Card title="品类分布" className="compact-card">
                <DistributionBar
                  items={categoryDist.slice(0, 6).map((c: any, i: number) => ({
                    name: c.category, count: c.count,
                    fill: SERIES_COLORS[i % SERIES_COLORS.length],
                  }))}
                  max={maxCat}
                />
              </Card>
            )}
          </div>

          {/* 右栏：数据质量 */}
          {!loading && !error && totalProducts > 0 && dataQuality && (
            <Card title="数据质量" subtitle={`${dataQuality.clean}/${dataQuality.total} 完好 · ${dataQuality.anyDefect} 有缺陷`}
                 className="compact-card">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {([
                  { key: 'price', label: '价格完整度', cov: dataQuality.coverage.price, miss: dataQuality.missing_price, flag: 'missing_price' },
                  { key: 'image', label: '图片完整度', cov: dataQuality.coverage.image, miss: dataQuality.missing_image, flag: 'missing_image' },
                  { key: 'capacity', label: '容量完整度', cov: dataQuality.coverage.capacity, miss: dataQuality.missing_capacity, flag: 'missing_capacity' },
                  { key: 'specs', label: '规格完整度', cov: dataQuality.coverage.specs, miss: dataQuality.missing_specs, flag: 'missing_specs' },
                ] as Array<{ key: string; label: string; cov: number; miss: number; flag: string }>
                ).sort((a, b) => (a.cov ?? 0) - (b.cov ?? 0)).map((row) => (
                  <div key={row.key} style={{ cursor: 'pointer' }} onClick={() => drillToQuality(row.flag)}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, marginBottom: 2 }}>
                      <span style={{ fontWeight: 600, color: 'var(--paper-ink)' }}>{row.label}</span>
                      <span style={{ color: covColor(row.cov), fontWeight: 700, fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>{row.cov}%</span>
                    </div>
                    <div style={{ height: 5, background: 'var(--paper-chip)', borderRadius: 3, overflow: 'hidden' }}>
                      <div style={{ height: '100%', width: `${row.cov}%`, background: covColor(row.cov), borderRadius: 3, transition: 'width .3s' }} />
                    </div>
                  </div>
                ))}
              </div>
              <div style={{ marginTop: 8, fontSize: 11, color: 'var(--paper-muted)' }}>
                整体完整度 <strong style={{ color: covColor(dataQuality.coverage.overall) }}>{dataQuality.coverage.overall}%</strong>
                {' '}· 总览视图，逐条修复请到「商品与内容」· 点击下钻筛选
              </div>
            </Card>
          )}
        </div>
      )}

      {/* 数据采集快捷入口 — 紧凑单行 */}
      {totalProducts > 0 && (
        <Card title="数据采集" subtitle={isCrawling ? '爬取进行中…' : '配置并启动数据采集任务'} className="compact-card">
          {isCrawling && progress ? (
            <div className="crawl-compact" style={{ cursor: 'pointer' }} onClick={() => onNavigate?.('crawl')}>
              <ProgressBar
                percent={progress.progress ?? 0}
                size="sm"
                variant={
                  progress.stage === 'error' ? 'danger' :
                  progress.stage === 'done' ? 'success' :
                  progress.stage === 'cancelled' ? 'warning' : 'default'
                }
              />
              <span style={{ fontSize: 11.5, color: 'var(--paper-muted)', marginLeft: 10 }}>
                <StatusBadge status={(progress.stage as any) || 'pending'} size="sm" />
                {' '}{progress.message || '准备中…'}
                {' '}<strong>{progress.productsCompleted ?? 0}/{progress.productsTotal ?? 0}</strong>
                <span className="dash-link" style={{ marginLeft: 4 }}>查看详情 →</span>
              </span>
            </div>
          ) : (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <button className="btn btn-primary btn-sm" onClick={handleOpenCrawl}>
                快速全量爬取
              </button>
              <button className="btn btn-outline btn-sm" onClick={() => onNavigate?.('crawl')}>
                高级配置
              </button>
              <span style={{ fontSize: 11.5, color: 'var(--paper-muted)' }}>
                目标: 全部已配置活跃站点（{scope.loading ? '…' : `${scope.allSiteIds.length} 站 / ${scope.allRegions.length} 区域 / ${scope.groupedByBrand.length} 品牌`}）
              </span>
            </div>
          )}
        </Card>
      )}

      {/* 阶段1(#448)：全量爬取确认框（范围展示 + 分组勾选 + 限流模式） */}
      <CrawlStartConfirmModal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={handleConfirmCrawl}
        groupedByBrand={scope.groupedByBrand}
        estimateSeconds={scope.estimateSeconds}
        loading={scope.loading}
        error={scope.error}
      />
    </div>
  );
}
