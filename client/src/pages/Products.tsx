/**
 * 商品与内容 - v6（合并「数据查看」+「产品复核」为单一模块）
 *
 * v6 关键改进（合并重构）：
 *  - 将原「数据查看」（概览统计 / 博客 / SEO）与「产品复核」（筛选 / 品牌分组表 / 内联编辑 / 溯源）
 *    整合为单一「商品与内容」，消除两页职责重叠（此前两页都调用同一 getProducts 接口、都展示产品表）；
 *  - 顶部：区域筛选 + Tab（产品[含可折叠 SEO 面板] / 博客）；
 *  - 产品 Tab：可折叠「概览摘要条」+ 完整筛选栏 + 品牌分组表 + 字段级内联编辑 + 溯源复核；
 *  - 博客 Tab：复用原 BlogList，基于区域全量数据（不受产品筛选影响）；SEO 元信息以可折叠面板嵌于产品 Tab 内（复用 SeoTable）。
 *
 * v5 能力（全部保留）：
 *  - 按品牌折叠分组陈列产品；提取并展示单品/组合品规格；
 *  - 分页列表支持字段级内联编辑纠错；容量段自动从 capacity_kwh 推断；
 *  - R6/R7 竞态修复：fetchProducts(overrideParams) 显式传入新值绕过 stale-closure。
 *
 * 重构：纯常量 / 纯函数下沉到 components/products/constants.ts（页面专属 UI 配置单源）；
 *      OverviewBar / EditableCell / FilterPill / ProductFilters / ProductTable 抽为独立展示组件。
 *      B4（R-总-3）：BlogList（含 BlogEditModal）/ SeoTable 抽为独立组件；
 *      P3（#380）：按领域重组，BlogList / SeoTable 迁至 components/content/（「内容」领域）。
 *      阶段7（#432 / 3.2-#1）：本文件退化为「视图壳」——全部 state / effect / handler
 *      已抽离至 useProductsController，本文件仅保留 JSX 渲染与受控弹窗接线。
 */

import './PageStyles.css'; // ★ 产品页面样式：表格冻结/筛选器v3/响应式（必须导入才生效）
import './DataViewer.css'; // ★ 概览摘要条 / Tab 栏 / 博客·SEO 表样式（合并自原数据查看页）
import { RegionSwitcher } from '../components/RegionSwitcher';
import { PageHeader } from '../components/PageHeader';
import { SourceReviewModal } from '../components/SourceReviewModal';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { LoadingSpinner } from '../components/LoadingSpinner';
import { CENTER_TABS, capacityLabel } from '../components/products/constants';
import { OverviewBar } from '../components/products/OverviewBar';
import { ProductFilters } from '../components/products/ProductFilters';
import { ProductTable } from '../components/products/ProductTable';
import { AdapterInsights } from '../components/products/AdapterInsights';
import { ProductCards } from '../components/products/ProductCards';
import { IndustryConfigModal } from '../components/products/IndustryConfigModal';
import { ProductCreateModal } from '../components/products/ProductCreateModal';
import { VariantsModal } from '../components/products/VariantsModal';
import { BlogList } from '../components/content/BlogList';
import { SeoTable } from '../components/content/SeoTable';
import { Pagination } from '../components/shared/Pagination';
import { useProductsController } from '../hooks/useProductsController';

/* ==================== 主组件：商品与内容 ==================== */

interface ProductsProps {
  onNavigate?: (page: any) => void;
}

export function Products({ onNavigate }: ProductsProps) {
  const {
    activeTab, setActiveTab, overviewOpen,
    setOverviewOpen, seoOpen, setSeoOpen, products, fullSet,
    pagination, loading, loadError, page,
    setPage, pageSize, setPageSizeState, productListRef,
    viewMode, setViewMode, auxProducts, auxError, reloadAux, filters,
    setFilters, hasActiveFilters, expandedBrands, setExpandedBrands,
    saveStatus, sourceModal, setSourceModal, sourceLoading,
    verifyState, reviewedIds, selectedIds, setSelectedIds,
    batchDeleting, createModalOpen, setCreateModalOpen, variantsModalProductId,
    setVariantsModalProductId, configList, activeKey, activeConfig,
    dynFilter, configModalOpen, setConfigModalOpen, loadConfigList,
    loadActiveConfig, isDynamic, dynamicFiltered, handleDynFilterChange,
    handleDynReset, handleSwitchIndustry, fetchProducts, handleOpenSource,
    handleVerify, toggleReviewed, handleSaveField, toggleSelectProduct,
    toggleSelectGroup, dialog, handleDeleteProduct, handleBatchDeleteProducts,
    handleExportProducts, handleProductsPageChange, isEmpty, brandFacets,
    productsByBrand, tabCounts, seoCount, facets, productCount,
    scopeP, scopeAdapter, scopeMeta, adapterLoading,
    adapterFilterFields, effectiveDisplayColumns, dynamicCoreFields,
  } = useProductsController();

  // 阶段B(#455)：已应用筛选可视 chip —— 派生自 filters 状态，供一键移除/清除；仅展示数据筛选维度（不含 sort）
  const activeFilterChips = [
    filters.search ? { key: 'search', label: `搜索：${filters.search}` } : null,
    filters.brand ? { key: 'brand', label: `品牌：${filters.brand}` } : null,
    filters.category ? { key: 'category', label: `品类：${filters.category}` } : null,
    filters.sub_category ? { key: 'sub_category', label: `容量/功率：${capacityLabel(filters.sub_category)}` } : null,
    filters.type ? { key: 'type', label: `类型：${filters.type}` } : null,
    filters.quality ? { key: 'quality', label: `质量：${filters.quality}` } : null,
    filters.region ? { key: 'region', label: `区域：${filters.region}` } : null,
  ].filter(Boolean) as { key: string; label: string }[];

  return (
    <div className="products-page">
      <PageHeader
        description="统一管理已采集竞品：产品复核（筛选 / 内联修正 / 溯源）+ 内容（博客 / SEO 元信息）统一查看。"
        right={<RegionSwitcher onChange={(r) => { setPage(1); fetchProducts({ region: r, page: 1 }); }} />}
      />

      {/* Tab 栏（产品含 SEO 折叠面板 / 博客） */}
      <div className="dv-tabs">
        {CENTER_TABS.map(tab => {
          const isActive = activeTab === tab.key;
          return (
            <button key={tab.key}
                    onClick={() => setActiveTab(tab.key)}
                    className={`dv-tab ${isActive ? 'dv-tab--active' : ''}`}>
              <span className="dv-tab__icon">{tab.icon}</span>
              {tab.label}
              <span className={`dv-tab__badge ${isActive ? 'dv-tab__badge--active' : ''}`}>
                {tabCounts[tab.key]}
              </span>
            </button>
          );
        })}
      </div>

      {/* ==================== 产品 Tab ==================== */}
      {activeTab === 'product' && (
        <>
          {/* 可折叠概览摘要条 —— 消费 auxProducts（区域全量），与下方「品牌分布」chips 口径一致，
              避免按「最近爬取 DESC」排序时概览条被「当前页全 Jackery」误导，误判数据集只有 1 个品牌 */}
          {!loading && !loadError && auxProducts.length > 0 && (
            <OverviewBar products={auxProducts} open={overviewOpen} onToggle={() => setOverviewOpen(o => !o)} />
          )}

          {/* 筛选栏 + 行业配置按钮（一体化布局） */}
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
            <ProductFilters
              filters={filters}
              paginationTotal={scopeAdapter || isDynamic ? productCount : pagination?.total}
              hasActiveFilters={hasActiveFilters}
              facets={facets}
              onSearchChange={(v)=>setFilters((f:any)=>({...f,search:v}))}
              onSearchEnter={(v)=>{setPage(1);fetchProducts({search:v, page:1});}}
              onFilterChange={(field,v)=>{setPage(1);setFilters((f:any)=>({...f,[field]:v}));fetchProducts({[field]:v, page:1} as any);}}
              onReset={()=>{const reset={search:'',brand:'',category:'',sub_category:'',type:'',quality:'',sortBy:'last_crawled_at',sortOrder:'DESC',region:''};setPage(1);setFilters(reset);fetchProducts({...reset, page:1});}}
              adapterFilterFields={adapterFilterFields}
              dynamicFilterFields={isDynamic ? activeConfig!.filter_fields : (dynamicCoreFields.length ? dynamicCoreFields : undefined)}
              dynamicFilterValues={dynFilter}
              onDynamicFilterChange={handleDynFilterChange}
              onDynamicReset={handleDynReset}
              industryConfigButton={(
                <button onClick={() => setConfigModalOpen(true)}
                        title="切换行业 / 从站点自动推断新行业字段"
                        style={{ padding: '5px 14px', borderRadius: 6, border: '1px solid #00A0E9', background: '#fff', color: '#00A0E9', cursor: 'pointer', fontSize: 12, fontWeight: 500, whiteSpace: 'nowrap' }}>
                  ⚙ 行业配置{isDynamic ? ` · ${activeConfig!.display_name}` : ''}
                </button>
              )}
            />
          </div>

          {/* 阶段B(#455)：已应用筛选可视 chip + 一键清除 —— 仅依赖 filters 状态，不引用阶段C的 facet 数据 */}
          {activeFilterChips.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10, alignItems: 'center' }}>
              <span style={{ fontSize: 12, color: '#6b7280' }}>已应用筛选：</span>
              {activeFilterChips.map(chip => (
                <span key={chip.key}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '3px 6px 3px 10px', borderRadius: 14, fontSize: 12, background: '#ecfeff', border: '1px solid #a5f3fc', color: '#0369a1' }}>
                  {chip.label}
                  <button
                    onClick={() => { const f = chip.key; setPage(1); const next = { ...filters, [f]: '' }; setFilters(next); fetchProducts({ ...next, page: 1 } as any); }}
                    title="移除该筛选"
                    style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: '#0369a1', fontSize: 14, lineHeight: 1, padding: '0 2px' }}>×</button>
                </span>
              ))}
              <button
                onClick={() => { const reset = { search: '', brand: '', category: '', sub_category: '', type: '', quality: '', sortBy: filters.sortBy, sortOrder: filters.sortOrder, region: '' }; setPage(1); setFilters(reset); fetchProducts({ ...reset, page: 1 } as any); }}
                title="清除全部已应用筛选（保留排序）"
                style={{ padding: '3px 10px', borderRadius: 14, fontSize: 12, cursor: 'pointer', border: '1px solid #d1d5db', background: '#fff', color: '#6b7280' }}>清除全部筛选</button>
            </div>
          )}

          {/* P3-1（UX-5）：表格 / 卡片 视图切换（复用 BlogList F3 双视图模式）+ 阶段3 手动新增入口 */}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
            <button
              onClick={() => setCreateModalOpen(true)}
              title="手动新增产品（不经爬取）"
              style={{
                padding: '5px 12px', borderRadius: 6, border: '1px solid #00A0E9',
                background: '#00A0E9', cursor: 'pointer', fontSize: 12, color: '#fff',
                display: 'flex', alignItems: 'center', gap: 4, fontWeight: 500,
              }}
            >
              ＋ 新增产品
            </button>
            <button
              onClick={() => setViewMode(m => m === 'table' ? 'card' : 'table')}
              title={viewMode === 'table' ? '切换到卡片视图' : '切换到表格视图'}
              style={{
                padding: '5px 12px', borderRadius: 6, border: '1px solid #d1d5db',
                background: '#fff', cursor: 'pointer', fontSize: 12, color: '#6b7280',
                display: 'flex', alignItems: 'center', gap: 6,
              }}
            >
              {viewMode === 'table' ? (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/>
                  <rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>
                </svg>
              ) : (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>
                </svg>
              )}
              {viewMode === 'table' ? '卡片视图' : '表格视图'}
            </button>
          </div>

          <div style={{ fontSize: 11.5, color: '#94a3b8', margin: '10px 0 0' }}>
            {scopeAdapter
              ? `当前项目「${scopeMeta.slug || scopeP}」· 行业「${scopeAdapter.displayName}」：筛选器、表格列与图表由行业适配器驱动${adapterLoading ? '（刷新中…）' : ''}。`
              : isDynamic
                ? '已切换至动态行业配置：表头与筛选器由 industry_configs 驱动；点击「⚙ 行业配置」可切换或重新推断。'
                : '质量复核在此逐条处置；完整度总览见「仪表盘 · 数据质量」。'}
          </div>

          {/* S2：行业图表由 adapter.chartPresets 驱动；无 p / 无预设时零渲染 */}
          {scopeAdapter && <AdapterInsights products={products} adapter={scopeAdapter} />}

          {/* G2 品牌分面计数条（零成本复用 auxProducts 区域全量；点击钻取 filters.brand + 重置 page=1，与 G1 分页协同） */}
          {!loading && brandFacets.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, margin: '8px 0 4px', alignItems: 'center' }}>
              <span style={{ fontSize: 12, color: '#6b7280', marginRight: 2 }}>品牌分布：</span>
              {brandFacets.map(({ name, count }) => {
                const active = (filters.brand || '') === name;
                return (
                  <button
                    key={name}
                    onClick={() => { setPage(1); setFilters((f: any) => ({ ...f, brand: active ? '' : name })); fetchProducts({ brand: active ? '' : name, page: 1 }); }}
                    title={active ? '点击取消品牌筛选' : `仅看 ${name}`}
                    style={{
                      padding: '4px 10px', borderRadius: 14, fontSize: 12, cursor: 'pointer',
                      border: active ? '1px solid #0369a1' : '1px solid #e5e7eb',
                      background: active ? '#eff6ff' : '#fff',
                      color: active ? '#0369a1' : '#374151', fontWeight: active ? 600 : 400,
                    }}
                  >
                    {name} <span style={{ color: active ? '#0369a1' : '#9ca3af', marginLeft: 3 }}>{count}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* 加载 / 空状态（在滚动锚点外部，避免翻页后跳到加载提示） */}
          {loading && <div style={{ padding: 40, textAlign: 'center' }}><LoadingSpinner text="正在加载产品..." /></div>}
          {!loading && loadError && (
            <ErrorState
              title="加载产品失败"
              description="无法获取产品数据，请检查后端服务是否在运行，或点击重试。"
              detail={loadError}
              actionLabel="重试"
              onAction={() => fetchProducts()}
            />
          )}

          {isEmpty && (
            // 阶段A(#454)：EmptyState 双态文案 —— 区分"真无数据"vs"筛选无命中"
            // 历史问题：1544 行产品下，因 100~200W + 缺图 + 美国三筛交集=0 而误报"系统尚未爬取"
            // 修复：DB 区有数据(brandFacets>0) 或 有筛选(hasActiveFilters) → 提示放宽筛选；其他才是真无数据
            (hasActiveFilters || brandFacets.length > 0) ? (
              <EmptyState
                title="暂无符合条件的产品"
                description="当前筛选组合命中 0 条数据。请尝试放宽筛选条件（如清除品牌/品类/类型筛选，或扩大容量/功率区间）。"
                secondaryAction={hasActiveFilters ? {
                  label: '清除全部筛选',
                  onClick: () => {
                    const reset = { search: '', brand: '', category: '', sub_category: '', type: '', quality: '', sortBy: 'last_crawled_at', sortOrder: 'DESC', region: '' };
                    setPage(1);
                    setFilters(reset as any);
                    fetchProducts({ ...reset, page: 1 } as any);
                  },
                } : undefined}
                icon={
                  <svg width="64" height="64" viewBox="0 0 64 64" fill="none"><circle cx="28" cy="28" r="14" stroke="#cbd5e1" strokeWidth="2" fill="#f9fafb" /><line x1="38" y1="38" x2="50" y2="50" stroke="#cbd5e1" strokeWidth="2" /><line x1="22" y1="28" x2="34" y2="28" stroke="#cbd5e1" strokeWidth="2" /><line x1="28" y1="22" x2="28" y2="34" stroke="#cbd5e1" strokeWidth="2" /></svg>
                }
              />
            ) : (
              <EmptyState title="暂无产品数据" description="系统尚未爬取任何产品数据。请前往「数据采集」页执行爬取任务。"
                       actionLabel="开始爬取" onAction={() => onNavigate?.('crawl')}
                       steps={['选择要爬取的品牌', '等待爬取完成', '返回本页查看数据']} icon={
                <svg width="64" height="64" viewBox="0 0 64 64" fill="none"><rect x="8" y="12" width="48" height="40" rx="4" stroke="#cbd5e1" strokeWidth="2" fill="#f9fafb" /><line x1="16" y1="24" x2="48" y2="24" stroke="#cbd5e1" strokeWidth="2" /><line x1="16" y1="32" x2="40" y2="32" stroke="#cbd5e1" strokeWidth="2" /><line x1="16" y1="40" x2="36" y2="40" stroke="#cbd5e1" /></svg>
              } />
            )
          )}

          {/* v5：产品列表 — 按品牌分组（ref 锚点仅包 ProductTable，翻页后精准滚到表头）。
              分组基于服务端过滤全量(fullSet)，故即使按 last_crawled_at DESC 排序、首页被单一品牌占满，
              也始终渲染全部品牌组（每个品牌组独立虚拟化），不会再误显"仅 1 个品牌"。 */}
          {!loading && !loadError && Object.keys(productsByBrand).length > 0 && (
            <div ref={productListRef} style={{ scrollMarginTop: 'calc(var(--header-height, 56px) + 120px)' }}>
            {/* P3-1：卡片视图下的批量操作条（表格视图的批量按钮内置于 ProductTable，卡片视图需在此补出，保持两种视图均可批量删除） */}
            {viewMode === 'card' && selectedIds.size > 0 && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12, gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12, color: '#0369a1', fontWeight: 600 }}>已选 {selectedIds.size} 个</span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button onClick={handleBatchDeleteProducts} disabled={batchDeleting}
                          style={{ padding: '6px 14px', borderRadius: 6, border: '1px solid #dc2626', background: '#fff', color: '#dc2626', cursor: batchDeleting ? 'not-allowed' : 'pointer', fontSize: 12, fontWeight: 500 }}>
                    {batchDeleting ? '删除中…' : `批量删除（${selectedIds.size}）`}
                  </button>
                  <button onClick={() => setSelectedIds(new Set())}
                          style={{ padding: '6px 12px', borderRadius: 6, border: '1px solid #d1d5db', background: '#fff', color: '#6b7280', cursor: 'pointer', fontSize: 12 }}>
                    取消选择
                  </button>
                </div>
              </div>
            )}

            {viewMode === 'table' ? (
              <ProductTable
                groups={productsByBrand}
                expandedBrands={expandedBrands}
                selectedIds={selectedIds}
                saveStatus={saveStatus}
                reviewedIds={reviewedIds}
                total={scopeAdapter || isDynamic ? productCount : fullSet.length}
                displayColumns={effectiveDisplayColumns}
                batchDeleting={batchDeleting}
                onToggleBrand={(bid)=>setExpandedBrands(prev=>{const n=new Set(prev);n.has(bid)?n.delete(bid):n.add(bid);return n;})}
                onToggleSelectGroup={toggleSelectGroup}
                onToggleSelect={toggleSelectProduct}
                onSaveField={handleSaveField}
                onOpenSource={handleOpenSource}
                onDeleteProduct={handleDeleteProduct}
                onBatchDelete={handleBatchDeleteProducts}
                onExport={handleExportProducts}
                onClearSelection={()=>setSelectedIds(new Set())}
                onToggleReviewed={toggleReviewed}
              />
            ) : (
              /* P3-1（UX-5）：卡片视图（只读 + 快捷操作；批量选择 checkbox 仍可用） */
              <ProductCards
                items={dynamicFiltered}
                selectedIds={selectedIds}
                onToggleSelect={toggleSelectProduct}
                onOpenSource={handleOpenSource}
                onDeleteProduct={handleDeleteProduct}
              />
            )}
            </div>
          )}

          {/* G1 服务端分页栏（复用 Pagination.tsx，后端 /api/products 原生支持 page/pageSize）。
              仅「动态模式」或「卡片视图」显示：表格视图在非动态模式下已按品牌全量分组+虚拟化，
              无需扁平翻页；卡片视图无虚拟化，仍依赖翻页控制当前页 50 条。 */}
          {!loading && (isDynamic || viewMode === 'card') && (pagination?.total ?? 0) > 0 && (
            <Pagination
              current={page}
              total={Math.max(1, Math.ceil((pagination?.total ?? 0) / pageSize))}
              pageSize={pageSize}
              totalItems={pagination?.total ?? 0}
              onChange={handleProductsPageChange}
              onPageSizeChange={(sz) => { setPageSizeState(sz); setPage(1); requestAnimationFrame(() => productListRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })); }}
            />
          )}

          {/* SEO 元信息（折叠面板，合并自原独立 SEO Tab；SEO 是产品的派生视图，随产品一起查看） */}
          {!loading && !loadError && products.length > 0 && (
            <div className="card" style={{ marginTop: 16, padding: 0, overflow: 'hidden' }}>
              <button
                onClick={() => setSeoOpen(o => !o)}
                style={{
                  width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  padding: '12px 16px', background: '#f9fafb', border: 'none', cursor: 'pointer',
                  fontSize: 13.5, fontWeight: 600, color: '#374151', textAlign: 'left',
                }}>
                <span>🔍 SEO 元信息{seoCount > 0 ? `（${seoCount}）` : ''}</span>
                <span style={{ fontSize: 11, color: '#9ca3af' }}>{seoOpen ? '收起 ▲' : '展开查看 ▼'}</span>
              </button>
              {seoOpen && (
                <div style={{ padding: 16, borderTop: '1px solid #e5e7eb' }}>
                  <div style={{ fontSize: 11.5, color: '#94a3b8', margin: '0 0 12px' }}>
                    SEO 元信息（关键词 / 描述）随产品详情抓取自动采集，展示当前区域全量产品。
                  </div>
                  {auxError ? (
                    <ErrorState
                      title="SEO 数据加载失败"
                      description="无法获取当前区域全量产品，SEO 元信息不可用。请重试或检查后端服务。"
                      detail={auxError}
                      onAction={reloadAux}
                    />
                  ) : (
                    <SeoTable products={auxProducts} />
                  )}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* ==================== 博客 Tab ==================== */}
      {activeTab === 'blog' && (
        <div className="card" style={{ marginTop: 12, padding: 16 }}>
          <BlogList />
        </div>
      )}

      {/* 数据溯源 / 复核弹窗（用户友好 + 可溯源 重设计） */}
      {sourceModal && sourceModal.product && (
        <SourceReviewModal
          product={sourceModal.product}
          rawData={sourceModal.rawData}
          sourceDataPath={sourceModal.sourceDataPath}
          crawlResultId={sourceModal.crawlResultId}
          region={sourceModal.region}
          lastCrawledAt={sourceModal.lastCrawledAt}
          url={sourceModal.url}
          origin={sourceModal.origin}
          loadingRaw={sourceLoading}
          verifyResult={verifyState.result}
          verifyLoading={verifyState.loading}
          isReviewed={reviewedIds.includes(sourceModal.product.id)}
          onVerify={() => handleVerify(sourceModal!.product!.id)}
          onToggleReviewed={() => toggleReviewed(sourceModal!.product!.id)}
          onManageVariants={() => sourceModal?.product ? setVariantsModalProductId(sourceModal.product.id) : undefined}
          onClose={() => setSourceModal(null)}
        />
      )}

      {/* 阶段5(#430/P-CRUD-2)：变体管理弹窗 */}
      {variantsModalProductId != null && (
        <VariantsModal
          productId={variantsModalProductId}
          onClose={() => setVariantsModalProductId(null)}
          onChanged={() => { /* 变体变更不强制刷新产品主表，用户可手动刷新 */ }}
        />
      )}

      {/* G4：行业字段配置（动态渲染 + 确认 UX） */}
      {configModalOpen && (
        <IndustryConfigModal
          configs={configList}
          activeKey={activeKey}
          onSwitch={handleSwitchIndustry}
          onConfigsChanged={() => { loadConfigList(); loadActiveConfig(activeKey); }}
          onClose={() => setConfigModalOpen(false)}
        />
      )}
      {/* 阶段3(T1/P-CRUD-1)：手动新增产品（闭合 P1-1 后端端点前端零调用的权陷） */}
      {createModalOpen && (
        <ProductCreateModal
          onClose={() => setCreateModalOpen(false)}
          onCreated={() => { setPage(1); fetchProducts({ page: 1 }); }}
        />
      )}
      {dialog}
    </div>
  );
}

