/**
 * OverviewPanel<T> — 与实体无关的通用「可折叠概览摘要条」。
 *
 * 把「概览」从产品页专属能力提升为跨模块通用能力（回应用户诉求：概览应是通用能力）。
 * 通过 DimensionConfig<T>[] 声明式描述要统计的维度，内部对 items 客户端聚合计数，
 * 复用 P0 抽出的 StatGroup / MiniStat（视觉一致）。
 *
 * 复用示例：
 *  - 产品页 OverviewBar：dimensions = [区域, 品类, 品牌]，items = Product[]；
 *  - 内容页 BlogList：dimensions = [品牌, 语言, 区域]，items = BlogRow[]。
 */
import { Fragment } from 'react';
import { StatGroup } from '../stats/StatGroup';

const DEFAULT_COLORS = ['#0369a1', '#0891b2', '#0d9488', '#7c3aed', '#db2777', '#ea580c', '#ca8a04', '#16a34a'];

export interface DimensionConfig<T> {
  /** 稳定 key（React list key + 语义标识） */
  key: string;
  /** 分组标题（如「区域」「品牌」） */
  title: string;
  /** 从数据项提取该维度的分组标签；返回空则归入「—」 */
  accessor: (item: T) => string | null | undefined;
  /** 该维度的配色序列；缺省用通用色板 */
  colors?: string[];
  /** 展示上限，超出折叠为 +N */
  limit?: number;
}

/** 对 items 按维度聚合计数，返回按数量降序的 [标签, 数量] 对 */
export function computeDistribution<T>(items: T[], dim: DimensionConfig<T>): [string, number][] {
  const counts: Record<string, number> = {};
  for (const it of items) {
    const raw = dim.accessor(it);
    const k = raw == null || raw === '' ? '—' : raw;
    counts[k] = (counts[k] || 0) + 1;
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1]);
}

export function OverviewPanel<T>({ items, dimensions, open, onToggle, heroLabel = '条记录' }: {
  items: T[];
  dimensions: DimensionConfig<T>[];
  open: boolean;
  onToggle: () => void;
  /** hero 数字后的单位标签（如「条产品」「条博客」） */
  heroLabel?: string;
}) {
  return (
    <div className="pc-overview">
      <button className="pc-overview__toggle" onClick={onToggle} type="button">
        <span className="pc-overview__chevron" style={{ transform: open ? 'rotate(90deg)' : 'rotate(0deg)' }}>▸</span>
        概览摘要
        <span className="pc-overview__hero">{items.length}</span>
        <span className="pc-overview__hero-label">{heroLabel}</span>
        <span className="pc-overview__hint">{open ? '收起' : '展开分布'}</span>
      </button>

      {open && items.length > 0 && (
        <div className="dv-stats-bar" style={{ borderRadius: '0 0 8px 8px' }}>
          {dimensions.map((dim, i) => (
            <Fragment key={dim.key}>
              {i > 0 && <div className="dv-stat-divider" />}
              <StatGroup
                title={dim.title}
                items={computeDistribution(items, dim)}
                colors={dim.colors || DEFAULT_COLORS}
                limit={dim.limit}
              />
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
}
