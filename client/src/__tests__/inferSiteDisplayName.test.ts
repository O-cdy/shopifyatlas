/**
 * Round 5 — inferSiteDisplayName 单元测试（零覆盖 → 锁定行为）
 *
 * 该函数是站点发现面板的核心纯函数（R10 等多轮迭代过），
 * 此前仅靠手动浏览验证。此处以文档承诺的 URL→显示名映射为基线锁定回归。
 */
import { describe, it, expect } from 'vitest';
import { inferSiteDisplayName } from '../pages/CrawlManagement';

const BL = 'Bluetti';

describe('inferSiteDisplayName — 裸域/主站', () => {
  it('裸 .com 主站 + US → 美国站（统一裸域与 us. 子域展示）', () => {
    expect(inferSiteDisplayName('https://bluettipower.com', BL, 'US')).toBe('Bluetti 美国站');
  });
  it('www 变体 .com + US → 美国站', () => {
    expect(inferSiteDisplayName('https://www.bluetti.com/', BL, 'US')).toBe('Bluetti 美国站');
  });
  it('裸 .net/.org + US → 美国站', () => {
    expect(inferSiteDisplayName('http://bluettipower.net', BL, 'US')).toBe('Bluetti 美国站');
  });
  it('裸 .com 主站 + 非 US → 仍全球站（保留兜底语义）', () => {
    expect(inferSiteDisplayName('https://bluettipower.com', BL, 'OTHER')).toBe('Bluetti 全球站');
  });
});

describe('inferSiteDisplayName — 双节 ccTLD (R10 修复点)', () => {
  it('bluettipower.co.uk → 英国站', () => {
    expect(inferSiteDisplayName('https://bluettipower.co.uk', BL, 'UK')).toBe('Bluetti 英国站');
  });
  it('bluettipower.com.au → 澳洲站', () => {
    expect(inferSiteDisplayName('https://bluettipower.com.au', BL, 'AU')).toBe('Bluetti 澳洲站');
  });
});

describe('inferSiteDisplayName — 子域国家码', () => {
  it('br.bluettipower.com → 巴西站', () => {
    expect(inferSiteDisplayName('https://br.bluettipower.com', BL, 'BR')).toBe('Bluetti 巴西站');
  });
  it('nga.bluettipower.com → 尼日利亚站', () => {
    expect(inferSiteDisplayName('https://nga.bluettipower.com', BL, 'NG')).toBe('Bluetti 尼日利亚站');
  });
  it('us.bluettipower.com → 美国站', () => {
    expect(inferSiteDisplayName('https://us.bluettipower.com', BL, 'US')).toBe('Bluetti 美国站');
  });
  it('eu.bluettipower.com → 欧洲站', () => {
    expect(inferSiteDisplayName('https://eu.bluettipower.com', BL, 'EU')).toBe('Bluetti 欧洲站');
  });
  it('nl.bluettipower.eu → 荷兰站（子域优先于 .eu apex）', () => {
    expect(inferSiteDisplayName('https://nl.bluettipower.eu', BL, 'NL')).toBe('Bluetti 荷兰站');
  });
});

describe('inferSiteDisplayName — 区域/国家专属域 + 语言路径 → 国家(语言)站', () => {
  // 这一整类是 R11 根因修复目标：语言码路径不得被当成国家名。
  it('bluettipower.ca/fr/ → 加拿大(法语)站', () => {
    expect(inferSiteDisplayName('https://bluettipower.ca/fr/', BL, 'CA')).toBe('Bluetti 加拿大(法语)站');
  });
  // 回归闸口：DB 中存储的 URL 常无尾部斜杠；旧硬编码正则仅匹配 /fr/，
  // 导致 https://bluettipower.ca/fr 落入通用表 fr→法国，误标「法国站」。
  it('bluettipower.ca/fr (无尾部斜杠) → 仍 加拿大(法语)站', () => {
    expect(inferSiteDisplayName('https://bluettipower.ca/fr', BL, 'CA')).toBe('Bluetti 加拿大(法语)站');
  });
  // R11 新增回归：.eu 区域域 + 语言路径，修复前被误标为该语言的母国（丹麦/芬兰/荷兰...站）。
  it('www.bluettipower.eu/da → 欧洲(丹麦语)站（非「丹麦站」）', () => {
    expect(inferSiteDisplayName('https://www.bluettipower.eu/da', BL, 'EU')).toBe('Bluetti 欧洲(丹麦语)站');
  });
  it('www.bluettipower.eu/nl → 欧洲(荷兰语)站（非「荷兰站」）', () => {
    expect(inferSiteDisplayName('https://www.bluettipower.eu/nl', BL, 'EU')).toBe('Bluetti 欧洲(荷兰语)站');
  });
  it('www.bluettipower.eu/sv → 欧洲(瑞典语)站', () => {
    expect(inferSiteDisplayName('https://www.bluettipower.eu/sv', BL, 'EU')).toBe('Bluetti 欧洲(瑞典语)站');
  });
  // R11 新增回归：国家子域 + 语言路径（us. 是美国市场，/es 是西语），修复前误标「西班牙站」。
  it('us.ecoflow.com/es → 美国(西语)站（非「西班牙站」）', () => {
    expect(inferSiteDisplayName('https://us.ecoflow.com/es', 'EcoFlow', 'US')).toBe('EcoFlow 美国(西语)站');
  });
});

describe('inferSiteDisplayName — 全球通用域 + 市场路径 → 市场国家站（不得回归）', () => {
  // 与上组相反：ankersolix.com 是全球 .com，路径是市场码，应显示为该市场国家。
  it('ankersolix.com/fr → 法国站（全球域的市场路径，非语言）', () => {
    expect(inferSiteDisplayName('https://ankersolix.com/fr', 'Anker', 'FR')).toBe('Anker 法国站');
  });
  it('ankersolix.com/de → 德国站', () => {
    expect(inferSiteDisplayName('https://ankersolix.com/de', 'Anker', 'DE')).toBe('Anker 德国站');
  });
  it('ankersolix.com/ca-fr → 加拿大(法语)站（复合市场码）', () => {
    expect(inferSiteDisplayName('https://www.ankersolix.com/ca-fr', 'Anker', 'CA')).toBe('Anker 加拿大(法语)站');
  });
  it('bluettipower.com/my → 马来西亚站', () => {
    expect(inferSiteDisplayName('https://bluettipower.com/my', BL, 'MY')).toBe('Bluetti 马来西亚站');
  });
});

describe('inferSiteDisplayName — 边界/降级', () => {
  it('非法 URL → 安全降级为「站点」而非抛错', () => {
    expect(inferSiteDisplayName('not a url', BL, 'US')).toBe('Bluetti 站点');
  });
  it('无法识别的子域 → 兜底「站」', () => {
    expect(inferSiteDisplayName('https://unknown12.bluettipower.com', BL, 'US')).toBe('Bluetti 站');
  });
});
