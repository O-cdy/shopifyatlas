/**
 * 数据采集管理页面 - v5.0（发现目标区域 → 站点级勾选 → 启动爬取 → 完成）
 *
 * 本文件为「视图壳」：仅保留 JSX 渲染与受控弹窗接线；
 * 全部 state / useEffect / useCallback / WebSocket / 数据加载 / start-cancel 逻辑
 * 已抽离至 useCrawlController（阶段7 #432 / 3.2-#1，对齐 useDashboardData，提升可测性）。
 */

import { EmptyState } from '../components/EmptyState';
import { LoadingSpinner } from '../components/LoadingSpinner';
import { PageHeader } from '../components/PageHeader';
import { ConfirmDialog } from '../components/shared/ConfirmDialog';
// 单元测试从本模块导入该函数，故从 helpers 透传（唯一实现位于 helpers.ts，避免重复定义）
export { inferSiteDisplayName } from '../lib/display';
import { BRAND_OPTIONS } from '../lib/display';
import { SiteSelectionPanel } from '../components/crawl/SiteSelectionPanel';
import { CrawlScopePanel } from '../components/crawl/CrawlScopePanel';
import { TaskHistoryTable } from '../components/crawl/TaskHistoryTable';
import { SiteEditModal, TaskEditModal, TaskDetailModal } from '../components/crawl/CrawlModals';
import { useCrawlController } from '../hooks/useCrawlController';
import { useMemo, useState, useEffect } from 'react';
import { getProxySettings } from '../services/api';

/* ---------- 常量（helpers.ts 未导出的部分仍保留在此） ---------- */

const DATA_TYPE_OPTIONS = [
  { value: 'product', label: '产品', hint: '产品规格 / 价格 / 图片' },
  { value: 'blog', label: '博客', hint: '博客文章（部分品牌支持，服务端自动解析）' },
];

/* ---------- 视图壳组件 ---------- */

export function CrawlManagement({ onNavigate }: { onNavigate?: (p: any) => void }) {
  const c = useCrawlController();

  // S4：读取出口代理是否启用 —— 用于「Cloudflare 拦截 / 0 产品」失败归因提示的显示条件。
  // 仅取脱敏视图的 active 标志，不触碰任何密钥。
  const [proxyEnabled, setProxyEnabled] = useState<boolean>(false);
  useEffect(() => {
    let alive = true;
    getProxySettings()
      .then((res) => { if (alive) setProxyEnabled(!!res.data?.active); })
      .catch(() => { if (alive) setProxyEnabled(false); });
    return () => { alive = false; };
  }, []);
  const {
    discoverExpanded, setDiscoverExpanded, lastDiscoveredAt, sitesError,
    discovering, sites, sitesByBrand, selectedSiteIds,
    expandedBrands, selectedBrandSet, selectedRegionSet, activeSites,
    handleDiscoverAll, fetchDiscoveryData, toggleBrandExpand, handleDiscoverBrand,
    toggleAllForBrand, toggleMarket, toggleSite, handleDiscoverUrls,
    urlDiscovering, urlDiscoverSummary, urlDiscoverCooldownUntil, expandedMarkets, toggleMarketExpand,
    searchText, setSearchText, openEditSite, handleDeleteSite,
    selectedBrands, setSelectedBrands, regions, selectedRegions,
    setSelectedRegions, selectedTypes, setSelectedTypes, starting,
    resuming, hasCheckpoint, handleStartCrawl, handleResumeCrawl,
    wsProgress, brandProgress, isActiveBrand, handleCancelCrawl,
    cancelling, loading, tasksError, isEmpty, fetchTasks,
    tasks, pagination, rerunningId, crawlActive,
    selectedTaskIds, toggleTaskSelect, toggleTaskSelectAll, openTaskDetail,
    handleRerunTask, openEditTask, handleDeleteTask, handleBatchDeleteTasks,
    batchDeleting, taskPage, taskPageSize, setTaskPage,
    setTaskPageSize, editingSite, editRegion, editLocale,
    editActive, savingSite, setEditRegion, setEditLocale,
    setEditActive, setEditingSite, handleSaveSite, editingTask,
    editTaskRegions, editTaskTypes, savingTask, setEditTaskRegions,
    setEditTaskTypes, setEditingTask, handleSaveTask, detailTask,
    setDetailTask, confirmDialog, setConfirmDialog
  } = c;

  // 阶段1(#450)：站点 id → 区域 映射，供任务历史范围列展示「区域×数量」分布。
  const siteRegionMap = useMemo(
    () => Object.fromEntries((sites || []).map((s: any) => [s.id, s.region])),
    [sites],
  );

  return (
    <div className="crawl-management-page">
      <PageHeader
        description="先扫描各品牌全球站点并勾选目标，再启动爬取；实时进度见下方面板。"
      />

      {/* ============================================================ */}
      {/* Step 1: 发现目标区域（前置步骤 → 站点级透明清单）            */}
      {/* ============================================================ */}
      <SiteSelectionPanel
        discoverExpanded={discoverExpanded}
        lastDiscoveredAt={lastDiscoveredAt}
        sitesError={sitesError}
        discovering={discovering}
        hasSites={sites.length > 0}
        sitesByBrand={sitesByBrand}
        selectedSiteIds={selectedSiteIds}
        expandedBrands={expandedBrands}
        selectedSiteCount={selectedSiteIds.length}
        selectedBrandCount={selectedBrandSet.size}
        selectedRegionCount={selectedRegionSet.size}
        activeSiteCount={activeSites.length}
        discoveredRegionCount={[...new Set(activeSites.map(s => s.region))].length}
        brandGroupCount={sitesByBrand.length}
        onToggleDiscoverExpanded={() => setDiscoverExpanded(!discoverExpanded)}
        onDiscoverAll={handleDiscoverAll}
        onRetryDiscovery={fetchDiscoveryData}
        onToggleBrandExpand={toggleBrandExpand}
        onDiscoverBrand={handleDiscoverBrand}
        onToggleAllForBrand={toggleAllForBrand}
        onToggleMarket={toggleMarket}
        onToggleSite={toggleSite}
        onDiscoverUrls={handleDiscoverUrls}
        urlDiscovering={urlDiscovering}
        urlDiscoverSummary={urlDiscoverSummary}
        urlDiscoverCooldownUntil={urlDiscoverCooldownUntil}
        expandedMarkets={expandedMarkets}
        onToggleMarketExpand={toggleMarketExpand}
        searchText={searchText}
        onSearchChange={setSearchText}
        onEditSite={openEditSite}
        onDeleteSite={handleDeleteSite}
      />

      {/* ============================================================ */}
      {/* Step 2: 爬取范围与类型                                         */}
      {/* ============================================================ */}
      <CrawlScopePanel
        sites={sites}
        brandOptions={BRAND_OPTIONS}
        dataTypeOptions={DATA_TYPE_OPTIONS}
        selectedBrands={selectedBrands}
        setSelectedBrands={setSelectedBrands}
        regions={regions}
        selectedRegions={selectedRegions}
        setSelectedRegions={setSelectedRegions}
        selectedTypes={selectedTypes}
        setSelectedTypes={setSelectedTypes}
        starting={starting}
        resuming={resuming}
        activeSites={activeSites}
        selectedSiteIds={selectedSiteIds}
        hasCheckpoint={hasCheckpoint}
        handleStartCrawl={handleStartCrawl}
        handleResumeCrawl={handleResumeCrawl}
        wsProgress={wsProgress}
        crawlActive={crawlActive}
        brandProgress={brandProgress}
        isActiveBrand={isActiveBrand}
        handleCancelCrawl={handleCancelCrawl}
        fetchTasks={fetchTasks}
        onNavigate={onNavigate}
        cancelling={cancelling}
        proxyEnabled={proxyEnabled}
      />

      {/* 任务历史表格 */}
      {loading && (
        <div style={{ padding: 40, textAlign: 'center' }}>
          <LoadingSpinner text="加载爬取任务..." />
        </div>
      )}

      {tasksError && !loading && (
        <div className="card" style={{ padding: 'var(--card-padding)', marginBottom: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span style={{ fontSize: 13, color: '#b91c1c', flex: 1 }}>
              加载爬取任务失败：{tasksError}（非「无任务」，请检查后端连接后重试）
            </span>
            <button className="btn btn-outline" onClick={fetchTasks} style={{ fontSize: 12 }}>
              重试
            </button>
          </div>
        </div>
      )}

      {isEmpty && (
        <EmptyState
          title="暂无爬取任务"
          description="系统尚未执行任何爬取任务。建议先「发现目标区域」，勾选要爬取的站点后点击「启动爬取」。"
          actionLabel="开始首次爬取"
          onAction={handleStartCrawl}
          actionLoading={starting}
          steps={[
            '1. 展开顶部「发现目标区域」面板，扫描全部品牌站点',
            '2. 在站点清单中勾选本次要爬取的具体站点（按品牌分组）',
            '3. 选择爬取数据类型（产品 / 博客 / SEO）',
            '4. 点击「启动爬取（已选 N 个站点）」',
            '5. 通过上方进度条实时查看状态',
            '6. 完成后前往「商品与内容」页查看结果',
          ]}
          icon={
            <svg width="64" height="64" viewBox="0 0 64 64" fill="none">
              <circle cx="32" cy="32" r="28" stroke="#e5e7eb" strokeWidth="2" fill="#f9fafb" />
              <path d="M32 20V32L40 36" stroke="#00A0E9" strokeWidth="2.5" strokeLinecap="round" />
              <circle cx="32" cy="32" r="4" fill="#00A0E9" />
            </svg>
          }
        />
      )}

      {!loading && tasks.length > 0 && (
        <TaskHistoryTable
          tasks={tasks}
          pagination={pagination}
          rerunningId={rerunningId}
          crawlActive={crawlActive}
          selectedIds={selectedTaskIds}
          onToggleSelect={toggleTaskSelect}
          onToggleSelectAll={toggleTaskSelectAll}
          onOpenDetail={openTaskDetail}
          onRerun={handleRerunTask}
          onEdit={openEditTask}
          onDelete={handleDeleteTask}
          onBatchDelete={handleBatchDeleteTasks}
          batchDeleting={batchDeleting}
          proxyEnabled={proxyEnabled}
          onOpenProxySettings={() => onNavigate?.('system')}
          page={taskPage}
          pageSize={taskPageSize}
          onPageChange={setTaskPage}
          onPageSizeChange={(sz) => { setTaskPageSize(sz); setTaskPage(1); }}
          siteRegionMap={siteRegionMap}
        />
      )}

      {/* P3-A2：站点编辑内联弹窗 */}
      {editingSite && (
        <SiteEditModal
          editingSite={editingSite}
          editRegion={editRegion}
          editLocale={editLocale}
          editActive={editActive}
          savingSite={savingSite}
          onChangeRegion={setEditRegion}
          onChangeLocale={setEditLocale}
          onChangeActive={setEditActive}
          onClose={() => setEditingSite(null)}
          onSave={handleSaveSite}
        />
      )}

      {/* A1：任务范围编辑弹窗（区域 / 数据类型，重跑时生效） */}
      {editingTask && (
        <TaskEditModal
          editingTask={editingTask}
          regions={regions}
          dataTypeOptions={DATA_TYPE_OPTIONS}
          editTaskRegions={editTaskRegions}
          editTaskTypes={editTaskTypes}
          savingTask={savingTask}
          onChangeRegions={setEditTaskRegions}
          onChangeTypes={setEditTaskTypes}
          onClose={() => setEditingTask(null)}
          onSave={handleSaveTask}
        />
      )}

      {/* P3-A3：任务详情弹窗 */}
      {detailTask && (
        <TaskDetailModal
          detailTask={detailTask}
          rerunningId={rerunningId}
          crawlActive={crawlActive}
          onClose={() => setDetailTask(null)}
          onRerun={handleRerunTask}
          onDelete={handleDeleteTask}
        />
      )}

      {/* T3：自定义确认弹窗（替代 window.confirm） */}
      {confirmDialog && (
        <ConfirmDialog
          open={confirmDialog.open}
          title={confirmDialog.title}
          message={confirmDialog.message}
          danger={confirmDialog.danger}
          onConfirm={confirmDialog.onConfirm}
          onCancel={() => setConfirmDialog(null)}
        />
      )}
    </div>
  );
}

