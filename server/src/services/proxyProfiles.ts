/**
 * 出口代理「多配置」Profile 存储与服务层（方案 B）。
 * ============================================================================
 * 背景：原 S2 仅支持单一代理配置（互斥三态 off/provider/custom，存于 .env 的
 *   CRAWL_PROXY_URL）。用户反馈：已配却看不到状态、无法感知已有配置、无法增删
 *   （CRUD）、无法启用/关闭、无法选择「哪一条」作为生效配置。
 *
 * 本模块把代理配置升级为「命名 profile 列表」：
 *   - 每条 profile 独立保存 { name, mode, provider, key, customUrl, enabled }；
 *   - 全局有且仅有一个「生效」profile（activeId），其编译出的 raw URL 实时镜像
 *     到 CRAWL_PROXY_URL（env + .env）+ 重置 proxyConfig 解析缓存 → 下次爬取
 *     自动生效，proxyConfig.ts 的读取链路完全不变（零侵入）。
 *   - GET 只回脱敏视图（keyMasked / customUrlMasked），密钥明文永不进响应。
 *   - 存储于 data/proxy_profiles.json（chmod 0600，与 .env 同级安全隔离）。
 *
 * 安全边界（沿袭 S2）：
 *   - 密钥在「静态存储（0600）」与「传输（脱敏）」两处均受控，绝不进日志/响应。
 *   - 任意写入后收紧文件权限；原子写（临时文件 + rename）防半截写入。
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import {
  PROXY_ENV_KEY,
  getProxyProvider,
  buildProxyUrl,
  listProxyProviders,
  parseProxyUrl,
  stripCredentials,
  ProxyProfileMode,
  ProxyProfileView,
} from '@cia/shared';
import { writeEnvVar, resolveEnvPath, readEnvFile, hardenFile } from '../utils/envFile.js';
import { __resetProxyMemo } from '../crawler/proxyConfig.js';
import logger from '../utils/logger.js';

// 注：ProxyProfileMode / ProxyProfileView 已迁至 @cia/shared（跨栈单源，详见 types/proxy.ts）。

/** 持久化的一条代理配置（含明文密钥，静态存储 0600）。 */
export interface ProxyProfile {
  id: string;
  name: string;
  mode: ProxyProfileMode;
  provider: string | null;
  /** provider 模式下的明文密钥（静态 0600，传输脱敏）。 */
  key: string | null;
  /** custom 模式下的完整代理 URL（含凭据，静态 0600，传输仅回显 host）。 */
  customUrl: string | null;
  /** 是否启用（关闭后不可作为生效配置；关闭生效中的条目会清空 CRAWL_PROXY_URL）。 */
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

/** 磁盘上的存储结构。 */
interface ProxyStore {
  activeId: string | null;
  profiles: ProxyProfile[];
}

// 注：ProxyProfileView 已迁至 @cia/shared（跨栈单源，详见 shared/src/types/proxy.ts）。
// 本服务仅消费该类型，不再本地重复定义。

/** 存储路径：repoRoot/data/proxy_profiles.json（与 intelligence.db 同目录层级）。 */
const STORE_PATH = path.join(path.dirname(resolveEnvPath()), 'data', 'proxy_profiles.json');

// ── 脱敏工具 ─────────────────────────────────────────────────────────────
function maskSecret(secret: string): string {
  if (!secret) return '';
  if (secret.length <= 4) return '*'.repeat(secret.length);
  return '****' + secret.slice(-4);
}

function maskProxyHost(url: string): string {
  return stripCredentials(url); // 委托单源（A 类）：剥离凭据，非法返回 ''
}

/** 探测 raw URL 是否为已知托管服务商（按 host 识别），用于 .env 迁移。 */
function detectProviderHost(raw: string): string | null {
  try {
    const u = new URL(raw);
    if (u.host === 'proxy-server.scraperapi.com:8001') return 'scraperapi';
  } catch {
    /* ignore */
  }
  return null;
}

// ── 存储读写（原子写 + 权限收紧） ─────────────────────────────────────────
function readRaw(): ProxyStore {
  if (!fs.existsSync(STORE_PATH)) return { activeId: null, profiles: [] };
  try {
    const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8')) as ProxyStore;
    if (!Array.isArray(parsed.profiles)) return { activeId: null, profiles: [] };
    return { activeId: parsed.activeId ?? null, profiles: parsed.profiles };
  } catch {
    // 损坏则回退空存储（不致命，下次保存覆盖）
    return { activeId: null, profiles: [] };
  }
}

function writeRaw(store: ProxyStore): void {
  const dir = path.dirname(STORE_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmp = `${STORE_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmp, STORE_PATH);
  hardenFile(STORE_PATH); // 安全隔离：0600
}

/**
 * 首次访问时从既有 .env 的 CRAWL_PROXY_URL 迁移出一条「默认配置」profile，
 * 使存量用户（已配 ScraperAPI）无感升级，不丢配置。
 */
function migrateFromEnvIfNeeded(): ProxyStore {
  const store = readRaw();
  if (store.profiles.length > 0) return store;

  const envPath = resolveEnvPath();
  const raw = process.env[PROXY_ENV_KEY] || readEnvFile(envPath)[PROXY_ENV_KEY] || '';
  if (!raw) return store;

  const providerId = detectProviderHost(raw);
  let profile: ProxyProfile;
  if (providerId) {
    let key = '';
    try { key = decodeURIComponent(new URL(raw).password || ''); } catch { /* ignore */ }
    profile = makeProfile({ name: '默认配置', mode: 'provider', provider: providerId, key });
  } else {
    profile = makeProfile({ name: '默认配置', mode: 'custom', customUrl: raw });
  }
  profile.enabled = true;
  store.profiles.push(profile);
  store.activeId = profile.id;
  writeRaw(store);
  return store;
}

function makeProfile(input: {
  name: string;
  mode: ProxyProfileMode;
  provider?: string | null;
  key?: string | null;
  customUrl?: string | null;
  enabled?: boolean;
}): ProxyProfile {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    name: input.name,
    mode: input.mode,
    provider: input.provider ?? null,
    key: input.key ?? null,
    customUrl: input.customUrl ?? null,
    enabled: input.enabled ?? true,
    createdAt: now,
    updatedAt: now,
  };
}

function providerLabelOf(id: string | null): string | null {
  if (!id) return null;
  return listProxyProviders().find((p) => p.id === id)?.label ?? id;
}

function toView(p: ProxyProfile, activeId: string | null): ProxyProfileView {
  return {
    id: p.id,
    name: p.name,
    mode: p.mode,
    provider: p.provider,
    providerLabel: providerLabelOf(p.provider),
    keyMasked: p.mode === 'provider' && p.key ? maskSecret(p.key) : null,
    customUrlMasked: p.mode === 'custom' && p.customUrl ? maskProxyHost(p.customUrl) : null,
    enabled: p.enabled,
    isActive: p.id === activeId,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

/** 由 profile 编译出 proxyConfig 可直消费的 raw URL；非法配置抛错。 */
export function compileProfileUrl(p: ProxyProfile): string {
  if (p.mode === 'provider') {
    if (!p.provider || !p.key) throw new Error('provider 模式缺少服务商或密钥');
    return buildProxyUrl(p.provider, p.key);
  }
  if (p.mode === 'custom') {
    if (!p.customUrl) throw new Error('custom 模式缺少代理 URL');
    parseProxyUrl(p.customUrl); // 校验（与 proxyConfig 同语义），非法抛错
    return p.customUrl; // 返回 raw（契约不变）
  }
  throw new Error('未知的代理模式');
}

/** 把某 profile 的 URL 镜像到 CRAWL_PROXY_URL（env + .env）+ 重置解析缓存。 */
function mirrorToEnv(url: string | null): void {
  const envPath = resolveEnvPath();
  if (url === null) {
    delete process.env[PROXY_ENV_KEY];
    writeEnvVar(envPath, PROXY_ENV_KEY, null);
  } else {
    process.env[PROXY_ENV_KEY] = url;
    writeEnvVar(envPath, PROXY_ENV_KEY, url);
  }
  __resetProxyMemo();
}

// ── 对外服务 API ──────────────────────────────────────────────────────────

/** GET：返回全部脱敏 profile + 当前生效 id。 */
export function listProfiles(): { profiles: ProxyProfileView[]; activeId: string | null; active: boolean } {
  const store = migrateFromEnvIfNeeded();
  const profiles = store.profiles.map((p) => toView(p, store.activeId));
  // 防御：activeId 指向已删除条目时回正
  const activeStillExists = store.profiles.some((p) => p.id === store.activeId);
  const activeId = activeStillExists ? store.activeId : null;
  return { profiles, activeId, active: activeId !== null };
}

/** POST：创建 profile。首个 profile 自动成为生效配置。 */
export function createProfile(input: {
  name: string;
  mode: ProxyProfileMode;
  provider?: string | null;
  key?: string | null;
  customUrl?: string | null;
}): ProxyProfileView {
  const name = (input.name ?? '').toString().trim();
  if (!name) throw new Error('配置名称不能为空');
  if (!['provider', 'custom'].includes(input.mode)) throw new Error('mode 必须为 provider / custom');

  const store = migrateFromEnvIfNeeded();
  let profile: ProxyProfile;
  if (input.mode === 'provider') {
    const provider = getProxyProvider(input.provider ?? '');
    if (!provider) throw new Error(`未知代理服务商: ${input.provider}`);
    const key = (input.key ?? '').toString().trim();
    if (!key) throw new Error('代理密钥不能为空');
    profile = makeProfile({ name, mode: 'provider', provider: provider.id, key });
  } else {
    const customUrl = (input.customUrl ?? '').toString().trim();
    if (!customUrl) throw new Error('自定义代理 URL 不能为空');
    profile = makeProfile({ name, mode: 'custom', customUrl });
  }

  store.profiles.push(profile);
  // 首个 profile 自动生效，给用户即时可见效果
  if (!store.activeId) {
    store.activeId = profile.id;
    mirrorToEnv(compileProfileUrl(profile));
  }
  writeRaw(store);
  return toView(profile, store.activeId);
}

/** PUT：更新 profile（key/customUrl 留空则保留原值）。 */
export function updateProfile(
  id: string,
  patch: {
    name?: string;
    mode?: ProxyProfileMode;
    provider?: string | null;
    key?: string | null;
    customUrl?: string | null;
    enabled?: boolean;
  },
): ProxyProfileView {
  const store = migrateFromEnvIfNeeded();
  const p = store.profiles.find((x) => x.id === id);
  if (!p) throw new Error('配置不存在');

  if (patch.name !== undefined) {
    const name = patch.name.toString().trim();
    if (!name) throw new Error('配置名称不能为空');
    p.name = name;
  }
  if (patch.mode !== undefined) {
    if (!['provider', 'custom'].includes(patch.mode)) throw new Error('mode 必须为 provider / custom');
    p.mode = patch.mode;
  }
  if (patch.provider !== undefined) {
    if (patch.provider && !getProxyProvider(patch.provider)) throw new Error(`未知代理服务商: ${patch.provider}`);
    p.provider = patch.provider;
  }
  // key / customUrl 仅在「显式传入且非空」时覆盖；留空（含 undefined）保留原值
  if (patch.key !== undefined && patch.key !== null && patch.key.toString().trim() !== '') {
    p.key = patch.key.toString().trim();
  }
  if (patch.customUrl !== undefined && patch.customUrl !== null && patch.customUrl.toString().trim() !== '') {
    p.customUrl = patch.customUrl.toString().trim();
  }

  // 模式校验：切到 provider 但无 provider/key → 非法
  if (p.mode === 'provider' && (!p.provider || !p.key)) {
    throw new Error('provider 模式需同时具备服务商与密钥');
  }
  if (p.mode === 'custom' && !p.customUrl) {
    throw new Error('custom 模式需具备代理 URL');
  }

  if (patch.enabled !== undefined) {
    p.enabled = !!patch.enabled;
    // 关闭「当前生效」的配置 → 清空 CRAWL_PROXY_URL，避免死配置继续生效
    if (!p.enabled && store.activeId === p.id) {
      store.activeId = null;
      mirrorToEnv(null);
    }
  }

  p.updatedAt = new Date().toISOString();
  // 若修改的是生效配置且仍启用 → 重新镜像（密钥可能变更）
  if (store.activeId === p.id && p.enabled) {
    mirrorToEnv(compileProfileUrl(p));
  }
  writeRaw(store);
  return toView(p, store.activeId);
}

/** DELETE：删除 profile。若删除的是生效配置，须指定 successorId 承接，否则清空代理。 */
export function deleteProfile(id: string, successorId?: string | null): { deletedId: string; activeId: string | null } {
  const store = migrateFromEnvIfNeeded();
  const idx = store.profiles.findIndex((x) => x.id === id);
  if (idx === -1) throw new Error('配置不存在');

  const wasActive = store.activeId === id;
  store.profiles.splice(idx, 1);

  if (wasActive) {
    if (successorId && successorId !== id) {
      const succ = store.profiles.find((x) => x.id === successorId);
      if (succ && succ.enabled) {
        store.activeId = succ.id;
        mirrorToEnv(compileProfileUrl(succ));
      } else {
        // 承接者不存在或已禁用 → 清空
        store.activeId = null;
        mirrorToEnv(null);
      }
    } else {
      // 未指定承接者 → 清空代理
      store.activeId = null;
      mirrorToEnv(null);
    }
  }
  writeRaw(store);
  return { deletedId: id, activeId: store.activeId };
}

/** POST /:id/activate：设为生效配置（隐含启用）。 */
export function activateProfile(id: string): ProxyProfileView {
  const store = migrateFromEnvIfNeeded();
  const p = store.profiles.find((x) => x.id === id);
  if (!p) throw new Error('配置不存在');
  p.enabled = true;
  p.updatedAt = new Date().toISOString();
  store.activeId = p.id;
  mirrorToEnv(compileProfileUrl(p));
  writeRaw(store);
  return toView(p, store.activeId);
}

/**
 * 启动同步：将「生效代理 profile」镜像进 process.env[CRAWL_PROXY_URL]。
 * ----------------------------------------------------------------------------
 * 根因修复：crawler 的 getProxyConfig()/getProxyDispatcher() 只读
 * process.env.CRAWL_PROXY_URL，而 profile 系统读 proxy_profiles.json。若 server
 * 在 .env 写入代理【之前】启动、或某次 mirrorToEnv(null) 清掉了 process.env，
 * crawler 便再也读不到代理 → 浏览器直连被 Cloudflare 拦截 → 0 产品，而
 * /api/settings/proxy 仍显示「已激活」（因它读 proxy_profiles.json）。
 * 本函数在启动时把生效 profile 的 URL 同步进 process.env 并重置解析缓存，
 * 保证 crawler 与 profile 系统始终同一真相源。
 */
export function syncProxyEnvOnStartup(): void {
  try {
    const store = migrateFromEnvIfNeeded();
    if (!store.activeId) return;
    const p = store.profiles.find((x) => x.id === store.activeId);
    if (!p || !p.enabled) return;
    const url = compileProfileUrl(p);
    if (!url) return;
    process.env[PROXY_ENV_KEY] = url;
    __resetProxyMemo();
  } catch (err) {
    logger.warn('proxyProfiles', `启动同步代理环境失败（忽略，沿用现有配置）: ${(err as Error).message}`);
  }
}

/**
 * 向后兼容：旧单配置 PUT /proxy（{ mode, provider, key, customUrl }）。
 * 等价于「upsert 一条名为『默认配置』的 profile 并设为生效」，保证旧调用方不破。
 */
export function legacyUpsert(body: {
  mode: string;
  provider?: string;
  key?: string;
  customUrl?: string;
}): { data: any; message: string } {
  const store = migrateFromEnvIfNeeded();
  const LEGACY_ID_HINT = 'legacy-default';
  let p = store.profiles.find((x) => x.name === '默认配置') || store.profiles[0];

  if (body.mode === 'off') {
    if (store.activeId) {
      store.activeId = null;
      mirrorToEnv(null);
      writeRaw(store);
    }
    return { data: { mode: 'off', active: false }, message: '已关闭代理' };
  }

  if (body.mode === 'provider') {
    const provider = getProxyProvider(body.provider ?? '');
    if (!provider) throw new Error(`未知代理服务商: ${body.provider}`);
    let key = (body.key ?? '').toString().trim();
    if (!key && p && p.mode === 'provider' && detectProviderHost(maybeUrl(p)) === provider.id) {
      key = p.key || '';
    }
    if (!key) throw new Error('代理密钥不能为空（首次配置请粘贴 ScraperAPI API Key）');
    if (!p) {
      p = makeProfile({ name: '默认配置', mode: 'provider', provider: provider.id, key });
      store.profiles.push(p);
    } else {
      p.name = p.name || '默认配置';
      p.mode = 'provider';
      p.provider = provider.id;
      p.key = key;
    }
    store.activeId = p.id;
    mirrorToEnv(compileProfileUrl(p));
    writeRaw(store);
    return {
      data: { mode: 'provider', provider: provider.id, keyMasked: maskSecret(key), active: true },
      message: '代理已保存（下次爬取自动生效，无需重启）',
    };
  }

  // custom
  let customUrl = (body.customUrl ?? '').toString().trim();
  if (!customUrl && p && p.mode === 'custom') customUrl = p.customUrl || '';
  if (!customUrl) throw new Error('自定义代理 URL 不能为空（首次配置请粘贴）');
  parseProxyUrl(customUrl); // 校验（与 proxyConfig 同语义），非法抛错
  if (!p) {
    p = makeProfile({ name: '默认配置', mode: 'custom', customUrl });
    store.profiles.push(p);
  } else {
    p.name = p.name || '默认配置';
    p.mode = 'custom';
    p.customUrl = customUrl;
  }
  store.activeId = p.id;
  mirrorToEnv(compileProfileUrl(p));
  writeRaw(store);
  return {
    data: { mode: 'custom', customUrlMasked: maskProxyHost(customUrl), active: true },
    message: '代理已保存（下次爬取自动生效，无需重启）',
  };
}

/** 仅用于 legacy 复用判定（provider 模式回编 URL 以便 detectProviderHost）。 */
function maybeUrl(p: ProxyProfile): string {
  try { return compileProfileUrl(p); } catch { return ''; }
}
