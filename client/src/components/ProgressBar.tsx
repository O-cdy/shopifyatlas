/**
 * 进度条组件
 */

import './ProgressBar.css';

interface ProgressBarProps {
  percent: number;
  showLabel?: boolean;
  size?: 'sm' | 'md' | 'lg';
  variant?: 'default' | 'success' | 'warning' | 'danger';
}

export function ProgressBar({
  percent,
  showLabel = true,
  size = 'md',
  variant = 'default',
}: ProgressBarProps) {
  const clampedPercent = Math.min(100, Math.max(0, percent));

  return (
    <div className={`progress-bar-wrapper progress-${size}`}>
      <div className="progress-bar-track">
        <div
          className={`progress-bar-fill progress-${variant}`}
          style={{ width: `${clampedPercent}%` }}
        />
      </div>
      {showLabel && (
        <span className="progress-label">{Math.round(clampedPercent)}%</span>
      )}
    </div>
  );
}
