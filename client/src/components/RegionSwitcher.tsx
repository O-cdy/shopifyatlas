import { useState, useRef, useEffect } from 'react';
import { useRegion } from '../context/RegionContext';
import type { RegionCode } from '../services/types';
import './RegionSwitcher.css';

interface Props {
  /** 切换时回调（如需要联动其他筛选） */
  onChange?: (region: RegionCode) => void;
  /** 是否展示产品计数徽标 */
  showCount?: boolean;
}

/** 芯片栏里最多显示几个有数据区域（超出进「更多」下拉） */
const MAX_VISIBLE_CHIPS = 8;

/**
 * 区域切换器 — 紧凑模式 v2
 *
 * 设计原则：
 *   - 有数据的区域：前 MAX_VISIBLE 个以 pill 展示，其余收进「更多(N)」下拉；
 *   - 无数据区域：不占位，仅在下拉内灰显；
 *   - 当前选中始终在可见区首位（即使不在 Top N）。
 *
 * 解决了原版 30+ 芯片铺满 4~5 行吃掉 35% 视口的问题。
 */
export function RegionSwitcher({ onChange, showCount = true }: Props) {
  const { region, setRegion, regions } = useRegion();
  const [expanded, setExpanded] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // 点击外部关闭下拉
  useEffect(() => {
    if (!expanded) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setExpanded(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [expanded]);

  // 分类
  const activeRegion = regions.find(r => r.code === region);
  const available = regions.filter(r => r.available && r.code !== region);
  // 按数据量降序
  const sorted = [...available].sort((a, b) => b.productCount - a.productCount);
  const visible = sorted.slice(0, MAX_VISIBLE_CHIPS);
  const hidden = sorted.slice(MAX_VISIBLE_CHIPS);
  const unavailable = regions.filter(r => !r.available && r.code !== region);

  return (
    <div className="region-switcher-v2" role="group" aria-label="选择国家 / 地区" ref={ref}>
      {/* 当前提示 */}
      <span className="region-v2__label">地区</span>

      {/* 当前选中 */}
      <button type="button"
              className={`region-chip-v2 region-chip-v2--current`}
              aria-pressed={true}
              title={`当前选中: ${activeRegion?.label || region}`}>
        {activeRegion?.label || region}
        {showCount && (activeRegion?.productCount ?? 0) > 0 && (
          <span className="region-chip-v2__count">{activeRegion!.productCount}</span>
        )}
      </button>

      {/* Top N 可用区域 pill */}
      {visible.map(r => (
        <button key={r.code}
                type="button"
                className="region-chip-v2"
                onClick={() => { setRegion(r.code); onChange?.(r.code); }}>
          {r.label}
          {showCount && r.productCount > 0 && (
            <span className="region-chip-v2__count">{r.productCount}</span>
          )}
        </button>
      ))}

      {/* 「更多」下拉 */}
      {(hidden.length > 0 || unavailable.length > 0) && (
        <div className="region-v2__dropdown-wrap">
          <button type="button"
                  className={`region-chip-v2 region-chip-v2--more ${expanded ? 'region-chip-v2--more--open' : ''}`}
                  onClick={() => setExpanded(!expanded)}
                  aria-expanded={expanded}>
            更多 ({hidden.length + unavailable.length})
            <svg width="10" height="6" viewBox="0 0 10 6" fill="none" style={{ marginLeft: 4 }}>
              <path d="M1 1L5 5L9 1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </button>

          {expanded && (
            <div className="region-v2__menu">
              {hidden.map(r => (
                <button key={r.code} type="button" className="region-v2__item"
                        onClick={() => { setRegion(r.code); onChange?.(r.code); setExpanded(false); }}>
                  <span>{r.label}</span>
                  <span className="region-v2__item-count">{r.productCount}</span>
                </button>
              ))}
              {unavailable.length > 0 && hidden.length > 0 && (
                <div className="region-v2__divider" />
              )}
              {unavailable.map(r => (
                <span key={r.code} className="region-v2__item region-v2__item--disabled"
                      title="该区域暂无数据">
                  {r.label}
                  <span className="region-v2__badge">无数据</span>
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
