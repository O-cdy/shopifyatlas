/**
 * 阶段3(T1/P-CRUD-1)：轻量表单弹窗外壳。
 * 统一实现设计宪法第⑥条模态三要素：点击遮罩关闭 + ESC 关闭 + 关闭按钮；
 * 内容与提交逻辑由调用方注入。样式沿用 BlogEditModal 的内联范式（项目无通用 Modal 基类）。
 */
import React, { useEffect } from 'react';

export function FormModal({ title, onClose, children, footer, width = 560 }: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  width?: number;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div onClick={e => e.stopPropagation()} style={{ background: '#fff', borderRadius: 10, padding: 20, width, maxWidth: '92vw', maxHeight: '88vh', overflowY: 'auto', boxShadow: '0 12px 40px rgba(0,0,0,0.18)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
          <div style={{ fontSize: 16, fontWeight: 600 }}>{title}</div>
          <button onClick={onClose} aria-label="关闭"
                  style={{ border: 'none', background: 'transparent', fontSize: 18, lineHeight: 1, cursor: 'pointer', color: '#6b7280', padding: 4 }}>×</button>
        </div>
        {children}
        {footer && <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 18 }}>{footer}</div>}
      </div>
    </div>
  );
}

/** 共享的表单控件内联样式（与 BlogEditModal 一致） */
export const formLabelStyle = { fontSize: 12, color: '#6b7280', marginBottom: 4, display: 'block' } as const;
export const formInputStyle = { width: '100%', padding: '6px 8px', border: '1px solid #d1d5db', borderRadius: 6, fontSize: 13, fontFamily: 'inherit', boxSizing: 'border-box' } as const;
export const modalCancelBtnStyle = { padding: '7px 16px', borderRadius: 6, border: '1px solid #d1d5db', background: '#fff', cursor: 'pointer', fontSize: 13 } as const;
export const modalPrimaryBtnStyle = { padding: '7px 16px', borderRadius: 6, border: 'none', background: '#00A0E9', color: '#fff', cursor: 'pointer', fontSize: 13 } as const;
