/**
 * 状态标签组件
 * 支持：任务状态(pending/running/completed...) + 爬取阶段(init/crawling/parsing...)
 */

import './StatusBadge.css';

type BadgeStatus =
  // 任务状态（用于任务历史表）
  | 'pending' | 'running' | 'completed' | 'failed' | 'cancelled'
  // 连接状态
  | 'online' | 'offline'
  // 爬取阶段（用于实时进度）
  | 'init' | 'crawling' | 'parsing' | 'analyzing' | 'reporting' | 'done' | 'error';

type BadgeSize = 'sm' | 'md';

interface StatusBadgeProps {
  status: BadgeStatus;
  text?: string;
  size?: BadgeSize;
}

const STATUS_CONFIG: Record<BadgeStatus, { label: string }> = {
  // 任务状态
  pending:    { label: '等待中' },
  running:    { label: '运行中' },
  completed:  { label: '已完成' },
  failed:     { label: '失败' },
  cancelled:  { label: '已取消' },
  // 连接状态
  online:     { label: '在线' },
  offline:    { label: '离线' },
  // 爬取阶段
  init:       { label: '初始化' },
  crawling:   { label: '爬取中' },
  parsing:    { label: '解析中' },
  analyzing:  { label: '分析中' },
  reporting:  { label: '报告生成' },
  done:       { label: '完成' },
  error:      { label: '错误' },
};

export function StatusBadge({ status, text, size = 'sm' }: StatusBadgeProps) {
  return (
    <span className={`status-badge status-${status} badge-${size}`}>
      <span className={`badge-dot status-${status}-dot`} />
      <span>{text || STATUS_CONFIG[status]?.label || String(status)}</span>
    </span>
  );
}
