/**
 * ProjectBrandPanel · 项目内品牌管理面板
 *
 * 展示当前项目的主品牌 / 对比品牌列表 + 未归属品牌迁移入口。
 * 热插拔：切换项目自动加载对应品牌；新建项目自动空品牌列表。
 */
import { useCallback, useState } from 'react';
import { useProject, type ProjectBrandInfo, type UnassignedBrand } from '../../context/ProjectContext';
import { toast } from '../toastStore';
import './ProjectBrandPanel.css';

interface ProjectBrandPanelProps {
  /** 父组件传入的紧凑模式（用于嵌入 BrandsAndIndustries 页而非全屏独立） */
  compact?: boolean;
}

export function ProjectBrandPanel({ compact }: ProjectBrandPanelProps) {
  const { project, brands, unassignedBrands, refresh } = useProject();
  const [addingId, setAddingId] = useState<number | null>(null);

  /** 将未归属品牌迁移到当前项目 */
  const migrateBrand = useCallback(async (brandId: number) => {
    if (!project) return;
    setAddingId(brandId);
    try {
      const r = await fetch('/api/projects/' + project.id + '/brands', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ brand_id: brandId, role: 'competitor' }),
      });
      if (!r.ok) {
        const e = await r.json();
        toast.error(e.message || '迁移失败');
        return;
      }
      toast.success('品牌已加入当前项目');
      refresh();
    } catch {
      toast.error('网络错误，请重试');
    } finally {
      setAddingId(null);
    }
  }, [project, refresh]);

  /** 移除品牌 */
  const removeBrand = useCallback(async (brandId: number) => {
    if (!project) return;
    try {
      const r = await fetch('/api/projects/' + project.id + '/brands/' + brandId, { method: 'DELETE' });
      if (!r.ok) throw new Error('移除失败');
      toast.success('已从项目移除');
      refresh();
    } catch {
      toast.error('移除失败');
    }
  }, [project, refresh]);

  /** 切换角色 */
  const toggleRole = useCallback(async (brandId: number, currentRole: string) => {
    if (!project) return;
    const newRole = currentRole === 'primary' ? 'competitor' : 'primary';
    try {
      const r = await fetch('/api/projects/' + project.id + '/brands/' + brandId, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: newRole }),
      });
      if (!r.ok) {
        const e = await r.json();
        toast.error(e.message || '角色切换失败');
        return;
      }
      toast.success('角色已更新');
      refresh();
    } catch {
      toast.error('角色切换失败');
    }
  }, [project, refresh]);

  if (!project) {
    return <div style={{ padding: 24, color: 'var(--paper-ink-muted, #888)' }}>请先选择项目</div>;
  }

  const primary = brands.filter((b: ProjectBrandInfo) => b.role === 'primary');
  const competitors = brands.filter((b: ProjectBrandInfo) => b.role === 'competitor');

  return (
    <div className={compact ? 'pbrand-panel pbrand-panel--compact' : 'pbrand-panel'}>
      {/* 主品牌 */}
      <div className="pbrand-section">
        <h3 className="pbrand-section-title">
          <span className="pbrand-badge pbrand-badge--primary">主品牌</span>
          {primary.length > 0 ? primary.map((b: ProjectBrandInfo) => b.brand_name).join(', ') : '未设置'}
        </h3>
        {primary.map((b: ProjectBrandInfo) => (
          <div key={b.brand_id} className="pbrand-row">
            <span className="pbrand-name">{b.brand_name}</span>
            <span className="pbrand-url">{b.brand_website}</span>
            <button className="pbrand-act" onClick={() => toggleRole(b.brand_id, 'primary')} title="降级为对比品牌">
              ↓ 降级
            </button>
            <button className="pbrand-act pbrand-act--danger" onClick={() => removeBrand(b.brand_id)}>
              移除
            </button>
          </div>
        ))}
      </div>

      {/* 对比品牌 */}
      <div className="pbrand-section">
        <h3 className="pbrand-section-title">
          <span className="pbrand-badge pbrand-badge--competitor">对比品牌</span>
          {competitors.length} 个
        </h3>
        {competitors.map((b: ProjectBrandInfo) => (
          <div key={b.brand_id} className="pbrand-row">
            <span className="pbrand-name">{b.brand_name}</span>
            <span className="pbrand-url">{b.brand_website}</span>
            <button className="pbrand-act" onClick={() => toggleRole(b.brand_id, 'competitor')} title="升级为主品牌">
              ↑ 升主
            </button>
            <button className="pbrand-act pbrand-act--danger" onClick={() => removeBrand(b.brand_id)}>
              移除
            </button>
          </div>
        ))}
      </div>

      {/* 未归属品牌池 */}
      {unassignedBrands.length > 0 && (
        <div className="pbrand-section pbrand-section--unassigned">
          <h3 className="pbrand-section-title">
            <span className="pbrand-badge" style={{ background: '#f0f0f0', color: '#666' }}>待归属</span>
            {unassignedBrands.length} 个品牌尚未加入任何项目
          </h3>
          {unassignedBrands.map((b: UnassignedBrand) => (
            <div key={b.id} className="pbrand-row">
              <span className="pbrand-name">{b.name}</span>
              <span className="pbrand-url">{b.website}</span>
              <button
                className="pbrand-act pbrand-act--add"
                onClick={() => migrateBrand(b.id)}
                disabled={addingId === b.id}
              >
                {addingId === b.id ? '迁移中…' : '+ 加入当前项目'}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}