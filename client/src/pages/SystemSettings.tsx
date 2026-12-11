/**
 * SystemSettings — 全局系统设置（顶层 tab）
 *
 * 承载跨品牌、跨行业的「全局爬虫基建」，与「品牌与行业」(业务配置) 正交：
 *  - 出口代理（ProxySettingsCard）：绕过 Cloudflare 等反爬质询的通用能力；
 *  - 规划中：User-Agent 轮换、请求限速 / 礼仪 等其他全局基建将陆续挂于此处。
 *
 * 设计原则：本页设置对所有品牌与站点统一生效，不属于任何行业专属配置。
 */
import { PageHeader } from '../components/PageHeader';
import { ProxySettingsCard } from '../components/ProxySettingsCard';

export function SystemSettings() {
  return (
    <div>
      <PageHeader
        description="全局系统设置 —— 对所有品牌与站点统一生效的爬虫基建，不属于任何行业专属配置。出口代理用于绕过 Cloudflare 等反爬质询。"
      />

      {/* 全局基建 1：出口代理（首位） */}
      <ProxySettingsCard />

      {/* 规划中占位：未来全局基建（UA 轮换 / 请求限速）将挂于此处，当前为非交互占位 */}
      <div style={{ border: '1px dashed #e5e7eb', borderRadius: 10, padding: 16, background: '#fafafa' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
          <span style={{ fontSize: 15, fontWeight: 600, color: '#9ca3af' }}>其他全局基建</span>
          <span style={{ fontSize: 11, padding: '1px 7px', borderRadius: 999, background: '#f1f5f9', color: '#64748b' }}>规划中</span>
        </div>
        <div style={{ fontSize: 12.5, color: '#9ca3af', lineHeight: 1.7 }}>
          以下全局能力将陆续接入本页：
          <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
            <li>User-Agent 轮换（降低单一 UA 被风控概率）</li>
            <li>请求限速 / 礼貌爬取（按域名限速、退避策略）</li>
          </ul>
        </div>
      </div>
    </div>
  );
}
