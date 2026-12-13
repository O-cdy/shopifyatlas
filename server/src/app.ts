/**
 * Express 应用配置 — 路由装配入口
 *
 * 路由已按 domain 拆分到 server/src/routes/（dashboard / products / crawl /
 * analysis / reports / catalog），本文件只负责：
 *   1. 全局中间件（helmet / cors / 日志 / 解析）
 *   2. 静态资源（/reports 下载 + 生产 SPA 托管）
 *   3. 挂载各 domain 路由
 *   4. 404 与全局错误处理
 */

import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import path from 'path';
import fs from 'fs';
import { getDb } from './database/db.js';

import dashboardRouter from './routes/dashboard.js';
import productsRouter from './routes/products.js';
import crawlRouter from './routes/crawl.js';
import analysisRouter from './routes/analysis.js';
import reportsRouter from './routes/reports.js';
import blogsRouter from './routes/blogs.js';
import catalogRouter from './routes/catalog.js';
import industryConfigsRouter from './routes/industryConfigs.js';
import industryAdaptersRouter from './routes/industryAdapters.js';
import { registerBuiltinAdapters } from './scope/adapters/index.js';
import settingsRouter from './routes/settings.js';
import systemRouter from './routes/system.js';
import projectsRouter from './routes/projects.js';
import { authMiddleware } from './middleware/auth.js';

export function createApp(): express.Application {
  const app = express();

  // S2：内置行业适配器热插拔注册（幂等；显式注册优先于 industry_configs 派生）
  registerBuiltinAdapters();

  // 基础中间件
  app.use(helmet({
    contentSecurityPolicy: false,
  }));
  // CORS 白名单：开发(Vite 5173) + 常见生产/测试端口；可用环境变量 CORS_ORIGINS 扩展(逗号分隔)
  // 修复 #2：原仅允许 5173，导致生产前端(不同源)调用 /api 被拦截
  const allowedOrigins = new Set<string>([
    'http://localhost:5173', 'http://127.0.0.1:5173',
    'http://localhost:3000', 'http://127.0.0.1:3000',
    'http://localhost:3001', 'http://127.0.0.1:3001',
    'http://localhost:3999', 'http://127.0.0.1:3999',
  ]);
  (process.env.CORS_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean)
    .forEach(o => allowedOrigins.add(o));
  app.use(cors({
    origin: (origin, cb) => {
      // 同源请求(origin 为 undefined，如服务端间调用或同端口静态页)直接放行
      if (!origin || allowedOrigins.has(origin)) return cb(null, true);
      cb(null, false);
    },
    credentials: true,
  }));
  app.use(morgan('dev'));
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));

  // 静态文件服务 - 报告下载
  const reportsDir = path.join(__dirname, '../../data/reports');
  app.use('/reports', express.static(reportsDir));

  // 健康检查
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
    });
  });

  // P0-2（R-总-2）：/api 网关式鉴权。挂载在 /api 下，对所有 /api/* 生效；
  // /api/health 在上方已先行注册并响应，故天然豁免；另在中间件内对 health 前缀
  // 做冗余豁免以防路由顺序调整。本地 dev 缺省不启用（见 middleware/auth.ts 开关）。
  app.use('/api', authMiddleware);

  // 挂载各 domain 路由
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/products', productsRouter);
  app.use('/api/crawl', crawlRouter);
  app.use('/api/analysis', analysisRouter);
  app.use('/api/reports', reportsRouter);
  app.use('/api/blogs', blogsRouter);
  // G3：行业配置（通用字段自动推断落库）—— 须在 /api catch-all 之前挂载
  app.use('/api/industry-configs', industryConfigsRouter);
  // S2：行业适配器契约（L5 动态筛选/表格/图表的单一来源）
  app.use('/api/industry-adapters', industryAdaptersRouter);
  // S2：傻瓜式代理设置（须在 /api catch-all 之前挂载，避免被 catalog 吞掉）
  app.use('/api/settings', settingsRouter);
  app.use('/api/system', systemRouter);
  // P1：项目（对标课题）组织层
  app.use('/api/projects', projectsRouter);
  // catalog 兜底捕获剩余 /api/*（brands / sites / discovery / regions）
  app.use('/api', catalogRouter);

  // ==========================================
  //  生产环境：托管前端构建产物（同端口同源，避免 CORS 问题）
  //  仅当 client/dist 存在时启用；开发模式由 Vite(5173) 代理，不受影响
  // ==========================================
  const clientDist = path.resolve(__dirname, '../../client/dist');
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    // SPA 兜底：未匹配静态资源且非 /api、非 /ws 的 GET 路由回退到 index.html
    app.get('*', (req: Request, res: Response, next: NextFunction) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/ws')) return next();
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  // ==========================================
  //  404 / 错误处理
  // ==========================================
  app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: 'Not Found' });
  });

  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[Error]', err.stack);
    res.status(500).json({
      error: 'Internal Server Error',
      message: process.env.NODE_ENV === 'development' ? err.message : undefined,
    });
  });

  return app;
}
