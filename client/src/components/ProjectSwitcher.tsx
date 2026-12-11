/**
 * ProjectSwitcher · 顶栏全局项目切换器
 *
 * 下拉选择当前对标课题（项目），切换后重新加载项目内品牌列表。
 * 热插拔：新增项目自动出现在下拉中；移除项目自动消失。
 */
import React from 'react';
import { useProject, type ProjectInfo } from '../context/ProjectContext';
import './ProjectSwitcher.css';

export function ProjectSwitcher() {
  const { project, projects, switchProject, loading } = useProject();

  const handleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const id = parseInt(e.target.value, 10);
    if (!isNaN(id)) switchProject(id);
  };

  return (
    <div className="project-switcher" title={project?.description || ''}>
      {loading ? (
        <span className="ps-placeholder">加载中…</span>
      ) : (
        <select
          className="ps-select"
          value={project?.id ?? ''}
          onChange={handleChange}
          aria-label="切换项目"
        >
          {projects.map((p: ProjectInfo) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
      )}
    </div>
  );
}
