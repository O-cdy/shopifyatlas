/**
 * 爬虫输出 DTO —— 跨栈单一真相源（D.1 / D.2 重构单源收口）
 * ============================================================================
 * BlogPost / ProductSpecs 此前在 server/src/crawler/types.ts 与
 * client/src/services/types.ts 各写一份。现统一收敛至此，两端共用。
 *
 * ⚠️ ProductSpecs 取服务端【超集】：保留 `capacity_kwh?: number`，并放宽索引签名
 * 含 number（客户端为陈旧副本，缺 capacity_kwh 且索引签名不含 number）。取超集后
 * 仅更宽松，客户端侧向后兼容，安全。
 */

/** 博客文章 */
export interface BlogPost {
  title: string;
  url: string;
  publishDate: string;
  summary: string;
  keywords: string[];
  /** 内容语言（由爬取站点 locale 标注，如 fr-CA / de-DE），用于多语言博客区分 */
  locale?: string;
}

/** 规格参数 */
export interface ProductSpecs {
  capacity?: string; // e.g., "1024Wh"
  capacity_kwh?: number; // e.g., 1.024（服务端超集：客户端旧副本缺此字段）
  outputPower?: string; // e.g., "1000W"
  batteryType?: string; // e.g., "LiFePO4"
  lifecycle?: string; // e.g., "3500+ cycles"
  weight?: string;
  dimensions?: string;
  outputs?: string[]; // 输出接口列表
  solarInput?: string;
  chargingTime?: string;
  warranty?: string;
  // ⚠️ 取服务端超集：索引签名含 number（客户端旧副本仅 string|string[]|undefined）
  [key: string]: string | string[] | number | undefined;
}
