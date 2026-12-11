/**
 * 统一的页面副头部：只放「描述 + 右侧操作」，不再重复大标题。
 * 页面主标题已由 Layout 顶栏统一渲染（避免双标题 = 头重）。
 */
import React from 'react';
import './PageHeader.css';

interface PageHeaderProps {
  description?: string;
  right?: React.ReactNode;
}

export function PageHeader({ description, right }: PageHeaderProps) {
  return (
    <div className="page-header">
      {description && <p className="page-header__desc">{description}</p>}
      {right && <div className="page-header__right">{right}</div>}
    </div>
  );
}

export default PageHeader;
