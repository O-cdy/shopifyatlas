import { useState, useEffect, type ReactNode } from 'react';

interface EditableCellProps {
  value: string | number | null;
  onSave: (val: string) => void;
  /** 非编辑态展示内容；默认显示 value，可传 ReactNode（如 StatusBadge）以保留富展示。 */
  displayText?: ReactNode;
  width?: number;
  type?: 'text' | 'select';
  options?: Array<{ value: string; label: string }>;
  placeholder?: string;
  /**
   * 阶段5(T6/P-UX-2)：编辑态变更通知。
   * BrandTable 借此在「任意单元格处于编辑态」期间暂停虚拟化窗口收缩，
   * 避免滚动导致编辑行被卸载 → 输入框失焦 / 脏值残留（#322 flake 根因侧）。
   * 通过 effect 触发并在 cleanup 中归零，组件卸载时也能正确释放计数。
   */
  onEditingChange?: (editing: boolean) => void;
}

export function EditableCell({ value, onSave, displayText, width = 90, type = 'text',
  options, placeholder, onEditingChange }: EditableCellProps) {
  const [editing, setEditing] = useState(false);
  const [tempVal, setTempVal] = useState(String(value ?? ''));

  useEffect(() => {
    setTempVal(String(value ?? ''));
  }, [value]);

  // 编辑态进入/退出（含卸载）对外通知，配对保证计数不泄漏
  useEffect(() => {
    if (!editing) return undefined;
    onEditingChange?.(true);
    return () => onEditingChange?.(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);

  if (!editing) {
    return (
      <span onClick={() => setEditing(true)}
            style={{ cursor: 'pointer', padding: '2px 6px', borderRadius: 4,
                     minWidth: width, display: 'inline-block',
                     transition: 'background 0.15s' }}
            onMouseEnter={(e) => (e.currentTarget.style.background = '#f0f9ff')}
            onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}>
        {displayText ?? (value != null ? String(value) : (
          <span style={{ color: '#c4cdd5', fontStyle: 'italic' }}>{placeholder || '—'}</span>
        ))}
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#94a3b8"
             strokeWidth="2" style={{ marginLeft: 3, verticalAlign: 'middle' }}>
          <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
        </svg>
      </span>
    );
  }

  if (type === 'select' && options) {
    const optionEls = options.map(o => (
      <option key={o.value} value={o.value}>{o.label}</option>
    ));
    return (
      <select value={tempVal}
              onChange={(e) => { setTempVal(e.target.value); onSave(e.target.value); }}
              onBlur={() => setEditing(false)}
              autoFocus
              style={{ width: Math.max(width, 110), fontSize: 12, padding: '2px 4px', border: '1px solid #00A0E9', borderRadius: 4 }}>
        {optionEls}
      </select>
    );
  }

  return (
    <input value={tempVal}
           onChange={(e) => setTempVal(e.target.value)}
           // 提交时读 DOM 当前值而非 tempVal state：自动化/IME/同 tick 输入下 state 可能尚未同步，
           // 直接读 currentTarget.value 可避免把旧值写回库（#S2 冒烟还原残留根因）。
           onBlur={(e) => { onSave(e.currentTarget.value); setEditing(false); }}
           onKeyDown={(e) => {
             if (e.key === 'Enter') { onSave(e.currentTarget.value); setEditing(false); }
           }}
           autoFocus
           style={{ width, fontSize: 12, padding: '2px 6px', border: '1px solid #00A0E9', borderRadius: 4, fontFamily: 'inherit' }} />
  );
}
