import React from 'react';
import './EmptyState.css';

interface EmptyStateProps {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  actionLoading?: boolean;
  secondaryAction?: { label: string; onClick: () => void };
  icon?: React.ReactNode;
  steps?: string[];
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  title,
  description,
  actionLabel,
  onAction,
  actionLoading = false,
  secondaryAction,
  icon,
  steps,
}) => {
  return (
    <div className="empty-state">
      <div className="empty-state-icon">
        {icon || (
          <svg width="64" height="64" viewBox="0 0 64 64" fill="none">
            <circle cx="32" cy="32" r="28" stroke="#e5e7eb" strokeWidth="2" fill="#f9fafb" />
            <path d="M24 36L30 30L34 34L40 28" stroke="#cbd5e1" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="40" cy="28" r="2" fill="#cbd5e1" />
          </svg>
        )}
      </div>
      <h3 className="empty-state-title">{title}</h3>
      <p className="empty-state-desc">{description}</p>

      {steps && (
        <div className="empty-state-steps">
          {steps.map((step, i) => (
            <div key={i} className="empty-state-step">
              <span className="step-number">{i + 1}</span>
              <span className="step-text">{step}</span>
            </div>
          ))}
        </div>
      )}

      <div className="empty-state-actions">
        {actionLabel && onAction && (
          <button
            className="btn btn-primary"
            onClick={onAction}
            disabled={actionLoading}
          >
            {actionLoading ? '加载中...' : actionLabel}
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
