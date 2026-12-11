/**
 * 项目路由（P1）· /api/projects
 *
 * 项目 CRUD + 项目内品牌绑定（主品牌/对比品牌）+ 未归属品牌池。
 * 术语：主品牌（role='primary'）= 本品，每项目最多 1 个；对比品牌（role='competitor'）= 竞品。
 */
import express, { Request, Response } from 'express';
import { ProjectRepository } from '../database/repositories/ProjectRepository.js';

const router = express.Router();

// ── 项目 CRUD ──

/** 项目列表 */
router.get('/', (_req: Request, res: Response) => {
  try {
    res.json({ data: ProjectRepository.list() });
  } catch (error: any) {
    res.status(500).json({ error: '获取项目列表失败', message: error.message });
  }
});

/** 项目详情 */
router.get('/:id', (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    const project = ProjectRepository.getById(id);
    if (!project) return res.status(404).json({ error: '项目不存在' });
    res.json({ data: project });
  } catch (error: any) {
    res.status(500).json({ error: '获取项目详情失败', message: error.message });
  }
});

/** 创建项目 */
router.post('/', (req: Request, res: Response) => {
  try {
    const { name, industry_key, description, slug } = req.body || {};
    if (typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: '项目名称必填' });
    }
    // industry_key 可选，未传时取第一个 industry_config 作为默认行业模板
    const ikey = (typeof industry_key === 'string' && industry_key.trim())
      ? industry_key.trim()
      : ProjectRepository.getFirstIndustryKey();
    const { project, created } = ProjectRepository.create({
      name: name.trim(),
      industry_key: ikey,
      description: typeof description === 'string' ? description : undefined,
      slug: typeof slug === 'string' && slug.trim() ? slug.trim() : undefined,
    });
    res.status(created ? 201 : 200).json({ ok: true, created, project });
  } catch (error: any) {
    res.status(500).json({ error: '创建项目失败', message: error.message });
  }
});

/** 编辑项目 */
router.put('/:id', (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    const project = ProjectRepository.getById(id);
    if (!project) return res.status(404).json({ error: '项目不存在' });
    const { name, industry_key, description } = req.body || {};
    const updated = ProjectRepository.update(id, { name, industry_key, description });
    res.json({ ok: true, project: updated });
  } catch (error: any) {
    res.status(500).json({ error: '更新项目失败', message: error.message });
  }
});

/** 删除项目（关联任务/分析/报告/快照的 project_id 置 NULL，project_brands 级联删） */
router.delete('/:id', (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    const project = ProjectRepository.getById(id);
    if (!project) return res.status(404).json({ error: '项目不存在' });
    const deleted = ProjectRepository.delete(id);
    res.json({ ok: true, deleted });
  } catch (error: any) {
    res.status(500).json({ error: '删除项目失败', message: error.message });
  }
});

// ── 项目内品牌绑定 ──

/** 项目品牌列表 */
router.get('/:id/brands', (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!ProjectRepository.getById(id)) return res.status(404).json({ error: '项目不存在' });
    res.json({ data: ProjectRepository.listBrands(id) });
  } catch (error: any) {
    res.status(500).json({ error: '获取项目品牌列表失败', message: error.message });
  }
});

/** 向项目添加品牌 */
router.post('/:id/brands', (req: Request, res: Response) => {
  try {
    const projectId = parseInt(req.params.id, 10);
    if (!ProjectRepository.getById(projectId)) return res.status(404).json({ error: '项目不存在' });
    const { brand_id, role } = req.body || {};
    const bid = parseInt(brand_id, 10);
    if (isNaN(bid)) return res.status(400).json({ error: '品牌 ID 必填' });
    const r = typeof role === 'string' && role === 'primary' ? 'primary' : 'competitor';
    const pb = ProjectRepository.addBrand(projectId, bid, r);
    res.status(201).json({ ok: true, projectBrand: pb });
  } catch (error: any) {
    res.status(400).json({ error: '添加品牌失败', message: error.message });
  }
});

/** 从项目移除品牌 */
router.delete('/:id/brands/:brandId', (req: Request, res: Response) => {
  try {
    const projectId = parseInt(req.params.id, 10);
    const brandId = parseInt(req.params.brandId, 10);
    if (!ProjectRepository.getById(projectId)) return res.status(404).json({ error: '项目不存在' });
    const removed = ProjectRepository.removeBrand(projectId, brandId);
    if (!removed) return res.status(404).json({ error: '品牌不在该项目中' });
    res.json({ ok: true });
  } catch (error: any) {
    res.status(500).json({ error: '移除品牌失败', message: error.message });
  }
});

/** 更新项目内品牌角色 */
router.put('/:id/brands/:brandId', (req: Request, res: Response) => {
  try {
    const projectId = parseInt(req.params.id, 10);
    const brandId = parseInt(req.params.brandId, 10);
    if (!ProjectRepository.getById(projectId)) return res.status(404).json({ error: '项目不存在' });
    const { role } = req.body || {};
    const r = typeof role === 'string' && role === 'primary' ? 'primary' : 'competitor';
    const pb = ProjectRepository.updateBrandRole(projectId, brandId, r);
    res.json({ ok: true, projectBrand: pb });
  } catch (error: any) {
    res.status(400).json({ error: '更新品牌角色失败', message: error.message });
  }
});

// ── 全局 ──

/** 未归属品牌池 */
router.get('/-/unassigned-brands', (_req: Request, res: Response) => {
  try {
    res.json({ data: ProjectRepository.listUnassignedBrands() });
  } catch (error: any) {
    res.status(500).json({ error: '获取未归属品牌失败', message: error.message });
  }
});

export default router;
