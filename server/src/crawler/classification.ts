/**
 * 产品分类纯函数模块（S4·#343 从 BaseCrawler 抽取）
 *
 * 抽取动机：BaseCrawler 为 1574 行 God Class，其中「品类/子品类/容量/组合品」分类逻辑
 * 完全无状态（仅依赖入参 raw/name/description/specs，不触达 this.* 实例状态），
 * 却与 Puppeteer 抓取、博客解析等强状态逻辑耦合在同一文件，难单测、难演进。
 *
 * 本模块将分类逻辑收敛为**纯函数**（S4 宪法级单源 + 可独立测试）；BaseCrawler 保留
 * `protected` 委托方法（仅一行 delegate），既消除巨类又保留「子类可覆写分类」的扩展点
 * （项目支持多爬虫策略，protected 接缝不可丢）。
 *
 * 注意：函数签名/行为与 BaseCrawler 原方法逐字一致，仅把 `this.classifyXxx` 改为
 * 直接调用本模块自由函数（classifySubCategory 内部不再经 this.）。
 */

import { Category, SubCategory, ProductType } from './types.js';

/** 从价格字符串解析数值（去除千分位逗号） */
export function parsePrice(priceStr?: string): number {
  if (!priceStr) return 0;
  const match = priceStr.match(/[\d,]+\.?\d*/);
  if (match) return parseFloat(match[0].replace(/,/g, ''));
  return 0;
}

/**
 * 从文本中提取 Wh / watt-hour 容量并换算为 kWh。
 *
 * 千分位歧义（历史 bug）：旧正则 /(\d+(?:\.\d+)?)\s*(wh|...)/ 只认小数点，
 *  - 欧式 "1.024 Wh"（=1024 Wh）：读成 1.024 Wh → 0.001024 kWh，差 1000 倍
 *  - 美式 "1,024 Wh"（=1024 Wh）：只匹配到 "024" → 0.024 kWh，差约 42 倍
 *  - 法式 "1 024 Wh"（=1024 Wh，空格/窄不换行空格）：只匹配到 "024" → 0.024 kWh
 * 判据：分隔符（. / , / 空格 / NBSP）后恰好 3 位、前 1–3 位 → 视为千分位并去掉。
 * 便携储能容量以 Wh 计通常是数百到数千，真小数不会被写成 3 位小数。
 * 混合写法（1.024,5 / 1,024.5）以最后一个 . 或 , 为小数点。
 * 空格千分位仅在【单位前也有空格】时启用：法式 "1 024 Wh" 成立，
 * 而型号+容量连写 "RIVER 3 268Wh" 不会把型号数字吞进容量（判为 268Wh）。
 */
// 单位必须有右边界：否则 "E10 while..." 会把型号尾数 10 + 单词 while 的前两位 Wh
// 误读成 "10 Wh" → 0.01 kWh（本次爬取实测 4 条，其中 2 条储能机被塞进 1度电 桶）。
const WH_UNIT = '(?:wh\\b|watt.?hours?\\b)';
const WH_TOKEN_GROUPED = new RegExp(`(\\d{1,3}(?:[.,\\u00A0\\u202F ]\\d{3})+(?:[.,]\\d+)?)\\s+${WH_UNIT}`, 'i');
const WH_TOKEN_PLAIN = new RegExp(`(\\d{1,3}(?:[.,]\\d{3})+(?:[.,]\\d+)?|\\d+(?:[.,]\\d+)?)\\s*${WH_UNIT}`, 'i');

export function parseWhToKwh(text: string): number {
  const source = String(text ?? '');
  const match = source.match(WH_TOKEN_GROUPED) || source.match(WH_TOKEN_PLAIN);
  if (!match) return 0;

  // 空格类千分位先去掉（含 NBSP / 窄 NBSP）
  const token = match[1].replace(/[\u00A0\u202F ]/g, '');
  const dots = (token.match(/\./g) || []).length;
  const commas = (token.match(/,/g) || []).length;
  let normalized: string;

  if (dots > 0 && commas > 0) {
    // 混合记法：最后一个是小数点，其余是千分位
    const decimalAt = Math.max(token.lastIndexOf('.'), token.lastIndexOf(','));
    normalized =
      token.slice(0, decimalAt).replace(/[.,]/g, '') + '.' +
      token.slice(decimalAt + 1).replace(/[.,]/g, '');
  } else if (dots + commas > 0) {
    const sep = dots > 0 ? '.' : ',';
    const parts = token.split(sep);
    const grouped =
      (parts.length === 2 && /^\d{1,3}$/.test(parts[0]) && /^\d{3}$/.test(parts[1])) ||
      (parts.length > 2 && parts.slice(1).every((p) => /^\d{3}$/.test(p)));
    normalized = grouped ? parts.join('') : token.replace(sep, '.');
  } else {
    normalized = token;
  }

  const kwh = parseFloat(normalized) / 1000;
  return Number.isFinite(kwh) ? kwh : 0;
}

/**
 * 品类分类 - 基于名称、描述、Shopify product_type/tags 的关键词匹配。
 *
 * R4 修正：礼品卡/延保/服务等归入 OTHER；配件范围大幅扩展（包/盖/遥控/替换件/线缆/支架…）；
 * 储能主机（含组合装）在配件检查之前判定，避免"Power Station + Bag"被误判为配件。
 */
export function classifyCategory(raw: Record<string, any>): Category {
  const name = (raw.name || '').toLowerCase();
  const desc = (raw.description || '').toLowerCase();
  // Shopify 的 product_type / tags 是强分类信号（比名称更结构化）
  const ptype = (raw.specs?.product_type || '').toString().toLowerCase();
  const tagsRaw = raw.specs?.tags;
  const tags = Array.isArray(tagsRaw) ? tagsRaw.join(' ').toLowerCase() : (tagsRaw || '').toString().toLowerCase();
  // 分类信号优先级：name + product_type + tags（不含 description —— 描述太噪，
  // 常含 "includes 2-year warranty" / "compatible with solar panels" 等干扰词）
  const nameTags = `${name} ${ptype} ${tags}`;
  const text = `${name} ${desc} ${ptype} ${tags}`;

  // 1) 其他生态/服务产品：礼品卡、延保、服务计划、会员 —— 永远不是储能/太阳能/电池
  //    仅检查 name + product_type + tags（描述中 "includes warranty" 是特征不是品类）
  if (/gift\s*card|e-?gift|礼品卡|warranty|extended\s*protection|service\s*plan|protection\s*plan|membership|member\s*gift|订阅|subscription|care\s*plan/i.test(nameTags)) {
    return Category.OTHER;
  }

  // 2) 储能主机（含组合装）：名称含 power station / solar generator / portable power → 储能
  //    必须在配件检查之前，避免"Power Station + Bag"组合装被误判为配件
  if (/power\s*station|solar\s*generator|portable\s*power|储能电源|便携电源|poweroak|energycell/i.test(name)) {
    return Category.ENERGY_STORAGE;
  }

  // 3) 太阳能板：仅检查 name + product_type + tags（描述含 "compatible with solar panel" 会误判）
  if (/solar|panel|太阳能板|sunpower|photovoltaic|pv\s*panel/i.test(nameTags)) return Category.SOLAR_PANEL;

  // 4) 电池包/扩容电池
  if (/battery.*pack|电池包|expansion|扩容电池|extra\s*battery|b30[0-9]|p\d{3}[bB]|expansion\s*battery|backup\s*battery/i.test(nameTags)) {
    return Category.BATTERY_PACK;
  }

  // 5) 配件（大幅扩展）：转换器/线缆/支架/包/盖/遥控/替换件/保护套/轮子/拉杆 等
  if (/adapter|cable|case|mount|connector|充电器(?!.*电源)|dc.*converter|car\s*charger|bag|backpack|cover|protector|sleeve|pouch|skin|decal|sticker|stand|bracket|holder|strap|handle|wheel|cart|trolley|carrying|remote|replacement|spare|fuse|breaker|splitter|extension\s*cord|转换器|线缆|充电线|保护套|收纳包|遥控器|替换|轮子|拉杆|配件|转接|支架/i.test(text)) {
    return Category.ACCESSORY;
  }

  // 6) 默认储能（便携储能电源）
  return Category.ENERGY_STORAGE;
}

/**
 * 子品类分类 —— 根据主品类使用不同维度：
 * - 储能 → 按 kWh 容量段
 * - 太阳能板 → 按 W 功率段
 * - 其他 → UNSPECIFIED（不强行分配）
 */
export function classifySubCategory(raw: Record<string, any>, mainCategory?: Category): SubCategory {
  const cat = mainCategory || classifyCategory(raw);
  if (cat === Category.SOLAR_PANEL) {
    return classifySolarWattSubCategory(raw);
  }
  if (cat === Category.ENERGY_STORAGE) {
    return classifyKwhSubCategory(raw);
  }
  return SubCategory.UNSPECIFIED;
}

/** 太阳能板功率子分类（W） */
function classifySolarWattSubCategory(raw: Record<string, any>): SubCategory {
  const text = `${raw.name || ''} ${raw.description || ''} ${JSON.stringify(raw.specs || {})}`.toLowerCase();
  // 匹配常见瓦数模式
  const wMatch = text.match(/(\d+)\s*(w|watts?|瓦)[^p]/i);
  let watts = 0;
  if (wMatch) watts = parseInt(wMatch[1], 10);

  // 从 specs 中也尝试提取
  const specStr = JSON.stringify(raw.specs || {}).toLowerCase();
  const specWM = specStr.match(/(?:output|power|max)\s*[:\-]?\s*(\d+)\s*w/i);
  if (specWM && !watts) watts = parseInt(specWM[1], 10);

  // 名称中的数字常是型号标识，尝试更精准的提取
  const nameMatch = (raw.name || '').match(/(\d{2,4})\s*[wW](?!h)/);
  if (nameMatch && !watts) watts = parseInt(nameMatch[1], 10);

  if (watts <= 0 || isNaN(watts)) return SubCategory.UNSPECIFIED;
  if (watts < 100) return SubCategory.W_100;
  if (watts <= 200) return SubCategory.W_100_200;
  if (watts <= 400) return SubCategory.W_200_400;
  return SubCategory.W_400_PLUS;
}

/** 储能容量子分类（kWh）
 * 注意：许多产品容量写在【名称/描述】里（如 "AC200MAX 2048Wh Portable Power Station"），
 * 而非结构化 specs.capacity_kwh；故本方法合并 名称+描述+specs 统一检索，避免漏判导致 UNKNOWN。
 */
function classifyKwhSubCategory(raw: Record<string, any>): SubCategory {
  const text = `${raw.name || ''} ${raw.description || ''} ${JSON.stringify(raw.specs || {})}`.toLowerCase();
  let kwh = parseWhToKwh(text);
  if (!kwh && raw.specs && typeof raw.specs.capacity_kwh === 'number') kwh = raw.specs.capacity_kwh;

  // 兜底：名称里 "2000mAh/2kWh" 等，但主流是 Wh
  if (!kwh || isNaN(kwh)) return SubCategory.UNSPECIFIED;
  // 桶边界与标签一致：≤1度电 / 1–2度电(实际<3) / 3度电+(≥3kWh)
  if (kwh <= 1) return SubCategory.KWH_1;
  if (kwh < 3) return SubCategory.KWH_1_2;
  return SubCategory.KWH_3_PLUS;
}

/** 提取kWh数值 */
export function extractCapacityKwh(specs: Record<string, any>, description: string): number {
  // 先检查已有值
  if (typeof specs.capacity_kwh === 'number' && specs.capacity_kwh > 0) return specs.capacity_kwh;

  const allText = `${JSON.stringify(specs)} ${description}`;
  return parseWhToKwh(allText);
}

/** 检测是否组合品 — 多信号融合，逐层判定 */
export function detectBundleType(name: string, description: string, specs?: Record<string, any>): ProductType {
  const lowerName = name.toLowerCase();
  const allText = `${lowerName} ${description.toLowerCase()}`.toLowerCase();

  // L1：显式关键词（产品名称级别，避免描述中 ecosystem/system 等噪声词误触发）
  //    用 \b 词边界确保不子串误匹配（如 Ladekabel 不应命中 kit）
  const kwRegex = /\b(bundle|kit|combo|套装|组合)\b|(?:power\s*?system|solar\s*?system|energy\s*?system)/i;
  if (kwRegex.test(lowerName)) return ProductType.BUNDLE;

  // L2：命名模式 — 数量前缀（多件套/多包装）
  //    L2a: N*X + N*Y（加号连接多个组件，如 2*AC300+2*B300K+2*350W Solar）
  if (/\d+\s*\*[\s\w]+\s*[+＋]\s*\d+\s*/.test(lowerName) ||
      /\d+\s*\*[\w]+(?:\s*[+＋]\s*[\w\s]*){1,}/i.test(lowerName)) {
    return ProductType.BUNDLE;
  }

  // L2b: N×Model / N*Model 开头（N≥2 的多件套，如 2*B300K for AC200L、10× 440W Panel、3× Anker SOLIX C300）
  //     排除型号名内含数字（如 C300X、EP500P）— 它们不以数量空格开头
  const multiPackMatch = lowerName.match(/^(\d+)\s*[×x*]\s*(.+)/);
  if (multiPackMatch && parseInt(multiPackMatch[1], 10) >= 2) {
    const afterQty = multiPackMatch[2].trim();
    // 后面跟着像产品名的文本（非纯数字/单位）
    if (afterQty.length >= 2 && /[a-z]/i.test(afterQty)) return ProductType.BUNDLE;
  }

  // L3：命名模式 — 产品名 A + 产品名 B（加号连接两个及以上组件）
  //    覆盖：AC200L+B300K / Apex 300+2*200W / Elite 10+60W / RV5+B4810+Epanel 等
  //    排除：纯规格描述（"AC + DC"、"Input + Output"）、型号内加号（"C300X+"）
  if (/[+＋]/.test(lowerName)) {
    const parts = lowerName.split(/[+＋]/).map(s => s.trim()).filter(Boolean);
    if (parts.length >= 2) {
      // 判断单个部分是否像产品标识符（宽松匹配）
      const likeProductId = (p: string): boolean => {
        // 3a: 主流型号前缀（覆盖 Bluetti/EcoFlow/Jackery/Anker 全系列）
        if (/^(ac|ep|eb|b\d+|delta\s*\d*|river\s*\d*|explorer\s*\d*|elite\s*\d*|power\s*house|solix|pv[\dx]*|rv\d|at\d|hd\d|pioneer|charger|trolley|hub|d\d+|p\d+|energypro)\w*/i.test(p)) return true;
        // 3b: 品牌名
        if (/bluetti|jackery|ecoflow|anker/i.test(p)) return true;
        // 3c: 字母+数字混合（如 B300K, AC200, EP500）— 典型型号特征
        if (p.length >= 3 && /[a-z]/i.test(p) && /\d/.test(p)) return true;
        // 3d: 纯功率规格（如 200W, 100W, 350W）— 另一侧若为产品名则整体为组合品
        if (/^\d+\s*w$/.test(p)) return true;  // 标记为"弱信号"
        return false;
      };

      const strongProducts = parts.filter(p => !/^\d+\s*w$/.test(p) && likeProductId(p));
      const weakSpecs = parts.filter(p => /^\d+\s*w$/.test(p));

      // 两个及以上强信号部分 → 明确组合品
      if (strongProducts.length >= 2) return ProductType.BUNDLE;
      // 一个强信号 + 一个以上弱信号（产品+面板瓦数）→ 组合品
      if (strongProducts.length >= 1 && weakSpecs.length >= 1) return ProductType.BUNDLE;
      // 三个及以上部分（即使个别不识别，多组件组合的概率极高）
      if (parts.length >= 3 && strongProducts.length >= 1) return ProductType.BUNDLE;
    }
  }

  // L4：规格字段中的 product_type / type 字段（原始数据自带分类）
  if (specs) {
    const pt = String(specs.product_type || specs.type || '').toLowerCase();
    if (/bundle|kit|combo|套装|组合|system/i.test(pt)) return ProductType.BUNDLE;
  }

  return ProductType.STANDALONE;
}
