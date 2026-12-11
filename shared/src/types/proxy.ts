/**
 * 出口代理配置 DTO —— 跨栈单一真相源（D.5 重构单源收口）
 * ============================================================================
 * 此前 ProxyProfileMode / ProxyProfileView 在服务端 proxyProfiles.ts（权威定义）、
 * 路由 settings.ts（局部重声明）、前端 api.ts（内联 `'provider' | 'custom'`）三处
 * 重复声明。统一收敛至此，server（经 @cia/shared 消费 dist）与 client（经 vite alias
 * 消费源码）共用，杜绝漂移与值不一致。
 */

/** 代理配置模式（provider = 托管服务商 / custom = 自定义 raw URL）。 */
export type ProxyProfileMode = 'provider' | 'custom';

/** 对外脱敏视图（GET 列表返回，绝不出现明文密钥/credentials）。 */
export interface ProxyProfileView {
  id: string;
  name: string;
  mode: ProxyProfileMode;
  provider: string | null;
  providerLabel: string | null;
  keyMasked: string | null;
  customUrlMasked: string | null;
  enabled: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}
