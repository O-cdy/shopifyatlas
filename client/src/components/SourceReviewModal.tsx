/**
 * 数据溯源 / 复核弹窗 — 用户友好 + 可溯源 重设计
 *
 * 设计原则（针对"点击来源后的弹窗不友好"反馈）：
 *   1. 归一化字段为主视图，按「基础信息 / 规格参数 / 价格与媒体 / 数据质量」分组卡片展示，
 *      而非把原始爬取 JSON 直接丢给用户；
 *   2. 溯源信息条置于顶部并突出：来源页 URL（可点击打开）、原始数据文件（sourceDataPath，可查看）、
 *      关联爬取任务、最近爬取时间 —— 让每一条数据都能回溯到"从哪来、何时来"；
 *   3. 来源可达性验证结果醒目展示（可达绿 / 异常红 + HTTP 状态 + 原因）；
 *   4. 原始爬取 JSON 改为可折叠的浅色面板，默认收起，作为"证据"而非主视图；
 *   5. 保留「重新验证来源」「标记为已复核」操作。
 */

import { useEffect } from 'react';
import type { Product } from '../services/types';
// S3·#340 单源：CATEGORY_MAP / QUALITY_LABELS 收敛至 lib/display，消除手抄副本
import { CATEGORY_MAP, QUALITY_LABELS } from '../lib/display';
import './SourceReviewModal.css';

interface VerifyResult {
  alive: boolean;
  status?: number | string;
  note?: string;
  checkedAt?: string;
}

interface Props {
  product: Product;
  rawData: any;
  sourceDataPath: string | null;
  crawlResultId?: number | null;
  region?: string | null;
  lastCrawledAt?: string | null;
  url?: string | null;
  loadingRaw?: boolean;
  verifyResult: VerifyResult | null;
  verifyLoading?: boolean;
  isReviewed: boolean;
  /** 点击「来源」时的视口坐标，用于将弹窗定位到点击行附近 */
  origin?: { x: number; y: number } | null;
  onVerify: () => void;
  onToggleReviewed: () => void;
  /** 阶段5(#430)：打开变体管理弹窗 */
  onManageVariants?: () => void;
  onClose: () => void;
}

/** 字段行：标签 + 值 */
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="srm-field">
      <span className="srm-field__label">{label}</span>
      <span className="srm-field__value">{children}</span>
    </div>
  );
}

export function SourceReviewModal({
  product, rawData, sourceDataPath, crawlResultId, region, lastCrawledAt, url,
  loadingRaw, verifyResult, verifyLoading, isReviewed, origin, onVerify, onToggleReviewed, onManageVariants, onClose,
}: Props) {
  const qualityFlags: string[] = Array.isArray(product.qualityFlags) ? product.qualityFlags : [];
  const images: string[] = Array.isArray(product.image_urls) ? product.image_urls : [];
  const keywords: string[] = Array.isArray(product.seo_keywords) ? product.seo_keywords : [];
  const blogs: any[] = Array.isArray(product.blogs) ? product.blogs : [];

  const isAlive = verifyResult?.alive;

  // R4：ESC 关闭弹窗（无障碍增强，与 StatCard Tooltip 行为一致）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  // 根据点击坐标计算弹窗定位：弹窗顶部尽量靠近点击行，同时防溢出
  const modalStyle: React.CSSProperties = (() => {
    if (!origin) return {};
    const vh = window.innerHeight;
    // 弹窗最大高度 88vh，但实际内容可能更短；用 70vh 作为预估定位高度
    const estH = Math.min(vh * 0.7, 700);
    let top = origin.y - 10; // 弹窗顶部在按钮略上方
    // 防溢出：底部不能超出视口
    if (top + estH > vh - 24) top = vh - estH - 24;
    // 防溢出：顶部不能超出视口
    if (top < 24) top = 24;
    return { '--srm-top': `${Math.round(top)}px` } as React.CSSProperties;
  })();

  return (
    <div className="srm-overlay" onClick={onClose}>
      <div
        className={`srm-modal${origin ? ' srm-modal--positioned' : ''}`}
        style={modalStyle}
        onClick={(e) => e.stopPropagation()}
      >
        {/* ===== 头部 ===== */}
        <div className="srm-header">
          <div className="srm-header__title">
            <span className="srm-header__icon">🔎</span>
            <div>
              <div className="srm-header__name" title={product.name}>{product.name}</div>
              <div className="srm-header__badges">
                <span className="srm-badge srm-badge--brand">{product.brand_name || '—'}</span>
                <span className="srm-badge srm-badge--region">{region || product.region || 'US'}</span>
                {product.type && <span className="srm-badge">{product.type}</span>}
                {isReviewed && <span className="srm-badge srm-badge--ok">✓ 已复核</span>}
              </div>
            </div>
          </div>
          <button
            className="srm-variants-btn"
            onClick={onManageVariants}
            disabled={!onManageVariants}
            title="查看 / 编辑该产品的所有变体（SKU、价格、可售状态）"
            style={{ marginRight: 8, padding: '4px 10px', borderRadius: 6, border: '1px solid #00A0E9', background: '#fff', color: '#00A0E9', cursor: 'pointer', fontSize: 12 }}
          >管理变体</button>
          <button className="srm-close" onClick={onClose} aria-label="关闭">✕</button>
        </div>

        {/* ===== 溯源信息条（可溯源核心） ===== */}
        <div className="srm-trace">
          <div className="srm-trace__item">
            <span className="srm-trace__k">来源页面</span>
            {url ? (
              <a className="srm-trace__link" href={url} target="_blank" rel="noreferrer">
                {url.replace(/^https?:\/\//, '').slice(0, 56)}{url.length > 56 ? '…' : ''} ↗
              </a>
            ) : <span className="srm-trace__muted">无来源网址</span>}
          </div>
          <div className="srm-trace__item">
            <span className="srm-trace__k">原始数据文件</span>
            {sourceDataPath ? (
              <span className="srm-trace__path" title={sourceDataPath}>{sourceDataPath.split(/[\\/]/).pop()}</span>
            ) : <span className="srm-trace__muted">—</span>}
          </div>
          <div className="srm-trace__item">
            <span className="srm-trace__k">关联爬取任务</span>
            <span className="srm-trace__v">#{crawlResultId ?? '—'}</span>
          </div>
          <div className="srm-trace__item">
            <span className="srm-trace__k">最近爬取</span>
            <span className="srm-trace__v">{lastCrawledAt ? String(lastCrawledAt).slice(0, 10) : '—'}</span>
          </div>
        </div>

        {/* ===== 来源可达性验证（醒目） ===== */}
        <div className={`srm-verify ${verifyResult ? (isAlive ? 'srm-verify--ok' : 'srm-verify--bad') : ''}`}>
          <div className="srm-verify__status">
            {verifyResult ? (
              <>
                <span className="srm-verify__dot" />
                <strong>{isAlive ? '来源可达' : '来源异常'}</strong>
                {verifyResult.status != null && (
                  <span className="srm-verify__code">HTTP {verifyResult.status}</span>
                )}
              </>
            ) : (
              <span className="srm-verify__muted">尚未验证来源可达性</span>
            )}
          </div>
          {verifyResult?.note && <div className="srm-verify__note">{verifyResult.note}</div>}
          <button className="srm-verify__btn" onClick={onVerify} disabled={verifyLoading || !url}>
            {verifyLoading ? '验证中…' : '重新验证来源'}
          </button>
        </div>

        {/* ===== 归一化字段（主视图） ===== */}
        <div className="srm-body">
          {/* 基础信息 */}
          <section className="srm-card">
            <h4 className="srm-card__title">基础信息</h4>
            <Field label="名称">{product.name}</Field>
            <Field label="品牌">{product.brand_name || '—'}</Field>
            <Field label="品类">{CATEGORY_MAP[product.category] || product.category || '—'}</Field>
            <Field label="类型">{product.type || '—'}</Field>
            <Field label="区域">{region || product.region || 'US'}</Field>
          </section>

          {/* 规格参数 */}
          <section className="srm-card">
            <h4 className="srm-card__title">规格参数</h4>
            <Field label="功率">{product.power_watt != null ? `${product.power_watt} W` : '—'}</Field>
            <Field label="容量">{product.capacity_kwh != null ? `${product.capacity_kwh} kWh` : '—'}</Field>
            <Field label="规格类型">{product.spec_type || '—'}</Field>
            {product.specs && typeof product.specs === 'object' && (
              <Field label="规格明细">
                <span className="srm-specs">
                  {Object.entries(product.specs)
                    .filter(([, v]) => v != null && v !== '')
                    .map(([k, v]) => (
                      <span key={k} className="srm-specs__chip">{k}: {String(v)}</span>
                    ))}
                </span>
              </Field>
            )}
          </section>

          {/* 价格与媒体 */}
          <section className="srm-card srm-card--wide">
            <h4 className="srm-card__title">价格与媒体</h4>
            <div className="srm-price">
              <Field label="现价">
                <span className="srm-price__now">{product.price ? `$${product.price}` : 'N/A'}</span>
              </Field>
              {product.original_price && (
                <Field label="原价">
                  <span className="srm-price__orig">${product.original_price}</span>
                </Field>
              )}
              <Field label="货币">{product.currency || '—'}</Field>
            </div>
            <div className="srm-media">
              <div className="srm-media__label">图片（{images.length}）</div>
              {images.length > 0 ? (
                <div className="srm-thumbs">
                  {images.slice(0, 8).map((src, i) => (
                    <div className="srm-thumb" key={i}>
                      <img src={src} alt="" loading="lazy"
                           onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }} />
                    </div>
                  ))}
                </div>
              ) : <span className="srm-trace__muted">无图片</span>}
            </div>
            {keywords.length > 0 && (
              <div className="srm-media">
                <div className="srm-media__label">SEO 关键词（{keywords.length}）</div>
                <div className="srm-kw">
                  {keywords.slice(0, 10).map((kw, i) => <span key={i} className="srm-kw__chip">{kw}</span>)}
                </div>
              </div>
            )}
            {blogs.length > 0 && (
              <div className="srm-media">
                <div className="srm-media__label">关联博客（{blogs.length}）</div>
                <ul className="srm-blog">
                  {blogs.slice(0, 5).map((b, i) => (
                    <li key={i}>
                      <a href={b.url} target="_blank" rel="noreferrer">{b.title || '(无标题)'}</a>
                      {b.publishDate && <span className="srm-blog__date">{b.publishDate}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          {/* 数据质量 */}
          <section className="srm-card">
            <h4 className="srm-card__title">数据质量</h4>
            {qualityFlags.length > 0 ? (
              <div className="srm-quality">
                {qualityFlags.map((f) => {
                  const q = QUALITY_LABELS[f] || { label: f, color: '#6b7280', bg: '#f3f4f6' };
                  return <span key={f} className="srm-quality__chip" style={{ color: q.color, background: q.bg }}>{q.label}</span>;
                })}
              </div>
            ) : (
              <span className="srm-quality__ok">✓ 字段完整</span>
            )}
          </section>

          {/* 原始爬取 JSON（证据，可折叠、浅色） */}
          <section className="srm-card srm-card--wide">
            <details className="srm-raw">
              <summary className="srm-raw__summary">查看原始爬取 JSON（证据溯源）</summary>
              <div className="srm-raw__box">
                {loadingRaw ? (
                  <span className="srm-trace__muted">加载中…</span>
                ) : rawData == null ? (
                  /* 阶段5(T6)·消化阶段3挂账：手动创建的产品无原始爬取 JSON（rawData=null），
                     或原始数据文件已缺失 —— 显式提示而非渲染字面量 "null" */
                  <span className="srm-trace__muted">
                    无原始爬取数据（该产品为手动创建，或原始数据文件已缺失）
                  </span>
                ) : (
                  <pre className="srm-raw__pre">{JSON.stringify(rawData, null, 2)}</pre>
                )}
              </div>
            </details>
          </section>
        </div>

        {/* ===== 底部操作 ===== */}
        <div className="srm-footer">
          <button
            className={`srm-footer__btn ${isReviewed ? 'srm-footer__btn--done' : ''}`}
            onClick={onToggleReviewed}>
            {isReviewed ? '✓ 已复核' : '标记为已复核'}
          </button>
          <span className="srm-footer__hint">数据来自真实爬取 · 可逐字段溯源至原始页面与爬取任务</span>
        </div>
      </div>
    </div>
  );
}
