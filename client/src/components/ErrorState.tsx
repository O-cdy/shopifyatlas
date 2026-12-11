import React from 'react';
import './ErrorState.css';

interface ErrorStateProps {
  title: string;
  description: string;
  /** 主操作按钮文案，默认「重试」 */
  actionLabel?: string;
  onAction?: () => void;
  actionLoading?: boolean;
  secondaryAction?: { label: string; onClick: () => void };
  /** 原始错误文案（如服务端 message），以静默等宽小字展示，便于排查 */
  detail?: string;
  icon?: React.ReactNode;
}

/**
 * ErrorState —— P2-c 统一错误态 UI。
 * 复用 EmptyState 的居中卡片骨架，但改用警示色（红/琥珀）区分「空」与「出错」，
 * 并提供「重试」主操作 + 可选次要操作。fetch 失败不再静默 console.error 吞错。
 */
export const ErrorState: React.FC<ErrorStateProps> = ({
  title,
  description,
  actionLabel = '重试',
  onAction,
  actionLoading = false,
  secondaryAction,
  detail,
  icon,
}) => {
  return (
    <div className="error-state" role="alert">
      <div className="error-state-icon">
        {icon || (
          <svg width="64" height="64" viewBox="0 0 64 64" fill="none">
            <circle cx="32" cy="32" r="28" stroke="#fecaca" strokeWidth="2" fill="#fef2f2" />
            <path d="M32 20v16" stroke="#dc2626" strokeWidth="3" strokeLinecap="round" />
            <circle cx="32" cy="43" r="2.6" fill="#dc2626" />
          </svg>
        )}
      </div>
      <h3 className="error-state-title">{title}</h3>
      <p className="error-state-desc">{description}</p>

      {detail && (
        <pre className="error-state-detail">{detail}</pre>
      )}

      <div className="error-state-actions">
        {actionLabel && onAction && (
          <button
            className="btn btn-primary"
            onClick={onAction}
            disabled={actionLoading}
          >
            {actionLoading ? '重试中...' : actionLabel}
          </button>
        )}
        {secondaryAction && (
          <button className="btn btn-outline" onClick={secondaryAction.onClick}>
            {secondaryAction.label}
          </button>
        )}
      </div>
    </div>
  );
};
