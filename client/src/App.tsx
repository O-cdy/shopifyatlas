import { Layout } from './components/Layout';
import { ErrorBoundary } from './components/ErrorBoundary';
import { RegionProvider } from './context/RegionContext';
import { ProjectProvider } from './context/ProjectContext';
import { ToastProvider } from './components/Toast';
import { Dashboard } from './pages/Dashboard';
import { CrawlManagement } from './pages/CrawlManagement';
import { Products } from './pages/Products';
import { PriceAnalysis } from './pages/PriceAnalysis';
import { Reports } from './pages/Reports';
import { BrandsAndIndustries } from './pages/BrandsAndIndustries';
import { SystemSettings } from './pages/SystemSettings';
import { useRoute, type Page } from './router/routeState';

// Page 类型现由 router/routeState 定义并集中管理；此处再导出以兼容既有导入方（如 Layout.tsx）
export type { Page };

export function App() {
  // 路由状态下沉至 useRoute（P2 #378）：URL hash 深链 + 前进/后退 + localStorage 回退
  const [currentPage, navigate] = useRoute();

  const renderPage = () => {
    switch (currentPage) {
      case 'dashboard': return <Dashboard onNavigate={navigate} />;
      case 'crawl': return <CrawlManagement onNavigate={navigate} />;
      case 'products': return <Products onNavigate={navigate} />;
      case 'analysis': return <PriceAnalysis onNavigate={navigate} />;
      case 'reports': return <Reports onNavigate={navigate} />;
      case 'brands': return <BrandsAndIndustries />;
      case 'system': return <SystemSettings />;
      default: return <Dashboard onNavigate={navigate} />;
    }
  };

  // C5：路由级错误边界 label 映射
  const PAGE_LABELS: Record<Page, string> = {
    dashboard: '仪表盘', crawl: '数据采集', products: '商品与内容',
    analysis: '价格分析', reports: '报告中心', brands: '品牌与行业', system: '系统设置',
  };

  return (
    <RegionProvider>
      {/* S3：项目切换的「智能落点」由 App 注入页面导航能力；空项目/缺主品牌直达品牌绑定引导 */}
      <ProjectProvider onNavigate={navigate}>
        <ToastProvider>
          <Layout currentPage={currentPage} onNavigate={navigate}>
            <ErrorBoundary key={currentPage} label={PAGE_LABELS[currentPage]}>
              <div className="animate-fadeIn">
                {renderPage()}
              </div>
            </ErrorBoundary>
          </Layout>
        </ToastProvider>
      </ProjectProvider>
    </RegionProvider>
  );
}

export default App;
