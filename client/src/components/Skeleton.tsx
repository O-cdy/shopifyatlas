/**
 * 骨架屏组件 — 加载态 shimmer 动效
 *
 * 替代纯 spinner，降低等待焦虑，提供结构化加载反馈。
 */

import './Skeleton.css';

interface SkeletonCardProps {
  /** 显示几行骨架（默认 3） */
  lines?: number;
  /** 是否显示圆形头像区域 */
  showAvatar?: boolean;
}

/** 单张指标卡骨架 */
export function StatCardSkeleton({ lines = 3, showAvatar = true }: SkeletonCardProps) {
  return (
    <div className="sk-card">
      <div className="sk-header">
        <div className="sk-title" />
        {showAvatar && <div className="sk-avatar" />}
      </div>
      <div className="sk-body">
        <div className="sk-value" />
        {Array.from({ length: Math.max(0, lines - 1) }).map((_, i) => (
          <div key={i} className={`sk-line sk-line--${(i % 2) + 1}`} />
        ))}
      </div>
    </div>
  );
}

/** 整个仪表盘网格骨架（4 卡 × 3 组 + 底部） */
export function DashboardSkeleton() {
  return (
    <div className="dashboard-page">
      {/* 产品覆盖组：4 卡 */}
      <div className="metric-group">
        <div className="sk-group-title" />
        <div className="metric-grid">
          {[...Array(4)].map((_, i) => (
            <StatCardSkeleton key={i} />
          ))}
        </div>
      </div>

      {/* 价格竞争力组：4 卡 */}
      <div className="metric-group">
        <div className="sk-group-title" style={{ width: '120px' }} />
        <div className="metric-grid">
          {[...Array(4)].map((_, i) => (
            <StatCardSkeleton key={i} lines={2} />
          ))}
        </div>
      </div>

      {/* 运营效率组：2 卡 */}
      <div className="metric-group">
        <div className="sk-group-title" style={{ width: '100px' }} />
        <div className="metric-grid">
          {[...Array(2)].map((_, i) => (
            <StatCardSkeleton key={i} lines={1} />
          ))}
        </div>
      </div>

      {/* 底部区域骨架 */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20, marginTop: 24 }}>
        <div className="sk-card" style={{ height: 200 }}>
          <div className="sk-header"><div className="sk-group-title" /></div>
          <div className="sk-body">{[...Array(4)].map((_, i) => <div key={i} className={`sk-line sk-line--${(i % 2) + 1}`} />)}</div>
        </div>
        <div className="sk-card" style={{ height: 200 }}>
          <div className="sk-header"><div className="sk-group-title" /></div>
          <div className="sk-body">{[...Array(3)].map((_, i) => <div key={i} className={`sk-line sk-line--${(i % 2) + 1}`} />)}</div>
        </div>
      </div>

      {/* 数据采集控制骨架 */}
      <div className="sk-card" style={{ marginTop: 24 }}>
        <div className="sk-header"><div className="sk-group-title" style={{ width: '140px' }} /></div>
        <div className="sk-body" style={{ padding: '16px 20px' }}>
          <div className="sk-line" style={{ width: '60%', height: 40 }} />
          <div className="sk-line sk-line--2" style={{ marginTop: 12 }} />
        </div>
      </div>
    </div>
  );
}
