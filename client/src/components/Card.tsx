/**
 * 卡片容器组件
 */

import React from 'react';
import './Card.css';

interface CardProps {
  title?: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  noPadding?: boolean;
}

export function Card({ title, subtitle, action, children, className = '', noPadding = false }: CardProps) {
  return (
    <div className={`card ${noPadding ? 'no-padding' : ''} ${className}`}>
      {(title || action) && (
        <div className="card-header">
          <div className="card-header-left">
            {title && <h3 className="card-title">{title}</h3>}
            {subtitle && <span className="card-subtitle">{subtitle}</span>}
          </div>
          {action && <div className="card-action">{action}</div>}
        </div>
      )}
      <div className="card-body">
        {children}
      </div>
    </div>
  );
}

/** 指标悬停说明（让用户在卡片内即可理解口径，避免口径不一致导致的理解偏差） */
export interface MetricTooltip {
  definition: string; // 一句话定义
  caliber: string;    // 计算口径：公式 / 数据源 / 时间窗口
  meaning: string;     // 业务含义：高低代表的业务状态
}

/**
 * Sparkline 趋势折线渲染器（专业数据可视化风格）。
 * 特性：
 *   - 渐变面积填充（增强趋势感知）
 *   - 平滑曲线 + 端点高亮
 *   - 零值/平底线自动降级（不画误导性折线）
 *   - 自适应 y 轴范围（留 5% 边距）
 */
function SparklinePath({ data, color }: { data: number[]; color: string }) {
  const len = data.length;
  if (len < 2) return null;
  const valid = data.filter((v): v is number => v != null && !isNaN(v));
  if (!valid.length) return null;

  const min = Math.min(...valid);
  const max = Math.max(...valid);

  // 零值/平底线：所有值相同 → 不画误导折线，显示平坦虚线
  const isFlat = max - min < 0.001;

  const W = 100, H = 24, padY = 2;
  // 留 5% 边距避免线贴边
  const range = (max - min) || 1;
  const yMin = min - range * 0.05;
  const yMax = max + range * 0.05;
  const yRange = yMax - yMin || 1;

  // 构建路径点
  const points: string[] = [];
  const areaPoints: string[] = [`0,${H}`]; // 面积填充：从左下角开始

  data.forEach((v, i) => {
    const x = len > 1 ? (i / (len - 1)) * W : W / 2;
    const y = v != null && !isNaN(v)
      ? H - padY - ((v - yMin) / yRange) * (H - 2 * padY)
      : H / 2;
    const px = x.toFixed(1), py = y.toFixed(1);
    points.push(`${px},${py}`);
    areaPoints.push(`${px},${py}`);
  });

  areaPoints.push(`${W},${H}`); // 面积闭合到右下角

  // 渐变色（主色 → 透明）
  const gradientId = `spark-${color.replace('#','')}`;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.18" />
          <stop offset="100%" stopColor={color} stopOpacity="0.02" />
        </linearGradient>
      </defs>

      {/* 面积填充 */}
      {!isFlat && (
        <polygon
          points={areaPoints.join(' ')}
          fill={`url(#${gradientId})`}
        />
      )}

      {/* 折线 */}
      {isFlat ? (
        /* 平底线用虚线，降低视觉权重 */
        <line
          x1="0" y1={(H/2).toFixed(1)} x2={W} y2={(H/2).toFixed(1)}
          stroke={color} strokeWidth="1" strokeDasharray="3,3"
          opacity="0.35"
        />
      ) : (
        <polyline
          points={points.join(' ')}
          fill="none"
          stroke={color}
          strokeWidth="1.8"
          strokeLinejoin="round"
          strokeLinecap="round"
          opacity="0.85"
        />
      )}

      {/* 仅非平底线时显示端点 */}
      {!isFlat && len >= 2 && (
        <>
          <circle cx={points[0].split(',')[0]} cy={points[0].split(',')[1]} r="2" fill={color} opacity="0.7" />
          <circle cx={points[points.length-1].split(',')[0]} cy={points[points.length-1].split(',')[1]} r="2.5" fill={color} opacity="0.9" />
        </>
      )}
    </svg>
  );
}

/** 统计卡片（支持悬停说明、分组强调色、智能防溢出定位、环比增量、趋势折线） */
export function StatCard({
  title,
  value,
  icon,
  trend,
  trendValue,
  tooltip,
  accent,
  delta,
  sparkData,
}: {
  title: string;
  value: number | string | null;
  icon?: React.ReactNode;
  trend?: 'up' | 'down' | 'neutral';
  trendValue?: string;
  tooltip?: MetricTooltip;
  accent?: string;
  /** 环比增量（较昨日） */
  delta?: { value: number; label: string } | null;
  /** 最近 N 天的数值序列，用于渲染 sparkline 折线 */
  sparkData?: number[] | null;
}) {
  const tip = tooltip;
  const hasTooltip = !!tip;
  const cardRef = React.useRef<HTMLDivElement>(null);
  const [open, setOpen] = React.useState(false);
  const [tipStyle, setTipStyle] = React.useState<React.CSSProperties>({ right: 0 });
  const [tipSide, setTipSide] = React.useState<'right' | 'left'>('right');

  // 智能定位：根据卡片在视口中的位置，自动选择从右/左对齐，
  // 防止边缘列卡片的 Tooltip 溢出视口（R4 风险）。
  const positionTip = React.useCallback(() => {
    const card = cardRef.current;
    if (!card) return;
    const cr = card.getBoundingClientRect();
    const vw = window.innerWidth;
    const gap = 8;
    const ttW = Math.min(320, Math.round(vw * 0.86));
    // 默认：Tooltip 右边缘与卡片右边缘对齐
    let side: 'right' | 'left' = 'right';
    let style: React.CSSProperties = { right: 0, left: 'auto', width: ttW };
    const proposedLeft = cr.right - ttW;
    if (proposedLeft < gap) {
      // 左对齐会越界 → 改为左边缘对齐
      const leftEdge = cr.left;
      if (leftEdge + ttW > vw - gap) {
        // 两端都放不下 → 限制在视口内（拉伸满宽）
        side = 'left';
        style = { left: gap, right: gap, width: 'auto' };
      } else {
        side = 'left';
        style = { left: leftEdge, right: 'auto', width: ttW };
      }
    }
    setTipSide(side);
    setTipStyle(style);
  }, []);

  React.useEffect(() => {
    if (!open) return;
    const onResize = () => positionTip();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [open, positionTip]);

  const show = () => { positionTip(); setOpen(true); };
  const hide = () => setOpen(false);

  // N7: ESC 关闭 Tooltip（无障碍增强）
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') hide();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const tipId = hasTooltip ? `tt-${title}` : undefined;

  return (
    <div
      ref={cardRef}
      className={`stat-card${accent ? ' stat-card--accent' : ''}${open ? ' tip-open' : ''}`}
      style={accent ? ({ ['--stat-accent']: accent } as React.CSSProperties) : undefined}
      tabIndex={hasTooltip ? 0 : undefined}
      aria-label={title}
      aria-describedby={tipId}
      onMouseEnter={hasTooltip ? show : undefined}
      onMouseLeave={hasTooltip ? hide : undefined}
      onFocus={hasTooltip ? show : undefined}
      onBlur={hasTooltip ? hide : undefined}
    >
      <div className="stat-header">
        <span className="stat-title">{title}</span>
        <span className="stat-header-right">
          {icon && <span className="stat-icon">{icon}</span>}
          {hasTooltip && (
            <span className="stat-info" role="img" aria-label="查看指标说明" title="查看指标说明">&#9432;</span>
          )}
        </span>
      </div>
      <div className="stat-value">
        {value !== null && value !== undefined ? value : '--'}
        {delta != null && (
          <span className={`stat-delta ${delta.value >= 0 ? 'stat-delta-up' : 'stat-delta-down'}`}>
            {delta.label} 较昨日
          </span>
        )}
      </div>
      {sparkData && sparkData.length > 1 && (
        <div className="stat-sparkline" aria-hidden="true">
          {/* E29: SparklinePath 自身输出完整 <svg>，无需外层包裹 */}
          <SparklinePath data={sparkData} color={accent || '#00A0E9'} />
        </div>
      )}
      {trendValue && (
        <div className={`stat-trend stat-trend-${trend}`}>
          {trend === 'up' && '↑'}
          {trend === 'down' && '↓'}
          {' '}{trendValue}
        </div>
      )}
      {hasTooltip && (
        <div
          id={tipId}
          className={`stat-tooltip${tipSide === 'left' ? ' tip-left' : ''}`}
          role="tooltip"
          style={tipStyle}
        >
          <div className="tt-section">
            <span className="tt-label">定义</span>
            <span className="tt-text">{tip!.definition}</span>
          </div>
          <div className="tt-section">
            <span className="tt-label">口径</span>
            <span className="tt-text">{tip!.caliber}</span>
          </div>
          <div className="tt-section">
            <span className="tt-label">含义</span>
            <span className="tt-text">{tip!.meaning}</span>
          </div>
        </div>
      )}
    </div>
  );
}
