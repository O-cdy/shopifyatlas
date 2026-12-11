/**
 * 行业专属领域数据：便携储能型号 → 规格表
 * ============================================================================
 * 【边界】本表仅适用于「便携储能」行业（Bluetti / Jackery / EcoFlow / Anker），
 * 属行业特有知识，**不应**放在跨行业中立的 `domain-constants.ts`（单一真相源仅承载
 * 区域、规格类型等 presentation-neutral 数据）。故于 P-ARCH-4（阶段6/T4）收口时，
 * 从 domain-constants 物理移出至 `industries/portable-power/` 按行业分桶。
 *
 * 【透明消费】`domain-constants.ts` 仍 re-export 本模块的 `KNOWN_MODEL_SPECS` /
 * `KNOWN_MODEL_WATT` / `ModelSpec`，因此 `@cia/shared` 入口与既有 import 路径
 * 完全不变 —— 仅物理位置更合理，零破坏性变更。
 * ============================================================================
 */

/** 单个型号的额定规格：watt = 额定输出功率(W)，wh = 电池容量(Wh)。 */
export interface ModelSpec {
  watt: number;
  wh: number;
}

/**
 * 已知型号 → 规格（覆盖主流储能型号）。
 * 前端旧名 KNOWN_MODEL_SPECS（{watt, wh}），后端旧名 KNOWN_MODEL_WATT（仅 watt，
 * 为本表的投影）。此处统一为完整表，后端按需取 .watt。
 */
export const KNOWN_MODEL_SPECS: Readonly<Record<string, ModelSpec>> = {
  // Bluetti
  'EB3A': { watt: 600, wh: 268 },
  'EB55': { watt: 700, wh: 537 },
  'EB70': { watt: 1000, wh: 716 },
  'EB70S': { watt: 800, wh: 716 },
  'AC180': { watt: 1800, wh: 1152 },
  'AC180T': { watt: 1800, wh: 1433 },
  'AC200L': { watt: 2048, wh: 2048 },
  'AC200MAX': { watt: 2200, wh: 2048 },
  'AC300': { watt: 3000, wh: 3072 },
  'AC500': { watt: 5000, wh: 4608 },
  'EP500': { watt: 3000, wh: 5120 },
  'EP500P': { watt: 3000, wh: 5120 },
  'EP500Pro': { watt: 3000, wh: 5096 },
  'EP600': { watt: 6000, wh: 6144 },
  'EP760': { watt: 7600, wh: 7168 },
  'EP900': { watt: 9000, wh: 9216 },
  // Jackery
  'Explorer 100': { watt: 99, wh: 99 },
  'Explorer 160': { watt: 167, wh: 167 },
  'Explorer 240': { watt: 200, wh: 240 },
  'Explorer 300': { watt: 296, wh: 296 },
  'Explorer 500': { watt: 518, wh: 518 },
  'Explorer 880': { watt: 880, wh: 880 },
  'Explorer 1000': { watt: 1000, wh: 1002 },
  'Explorer 1500': { watt: 1534, wh: 1534 },
  'Explorer 2000': { watt: 2200, wh: 2160 },
  'Explorer 2000 Plus': { watt: 2200, wh: 2042 },
  'Explorer 3000': { watt: 3000, wh: 3032 },
  // EcoFlow
  'RIVER 2': { watt: 288, wh: 256 },
  'RIVER 2 Max': { watt: 400, wh: 512 },
  'RIVER Pro': { watt: 600, wh: 720 },
  'DELTA 2': { watt: 1020, wh: 1024 },
  'DELTA 2 Max': { watt: 2400, wh: 2048 },
  'DELTA Max': { watt: 2016, wh: 2016 },
  'DELTA Pro': { watt: 3600, wh: 3600 },
  // Anker
  'PowerHouse 256': { watt: 200, wh: 256 },
  'PowerHouse 512': { watt: 500, wh: 512 },
  'PowerHouse 767': { watt: 767, wh: 767 },
  'PowerHouse 1227': { watt: 1227, wh: 1227 },
  'SOLIX F1200': { watt: 1500, wh: 1229 },
  'SOLIX F2600': { watt: 2600, wh: 2567 },
  // 扩展电池（watt=0 表示无输出，仅储能）
  'B230': { watt: 0, wh: 2048 },     // Bluetti
  'B300': { watt: 0, wh: 3072 },
  'B300S': { watt: 0, wh: 3072 },
  'P500': { watt: 0, wh: 5120 },      // Bluetti EP500 配套
  'B500K': { watt: 0, wh: 5120 },     // Bluetti
  'E1600': { watt: 0, wh: 1638 },     // EcoFlow DELTA Pro 扩展
};

/** 后端便捷投影：型号 → 额定功率(W)（等价旧 KNOWN_MODEL_WATT）。 */
export const KNOWN_MODEL_WATT: Readonly<Record<string, number>> = Object.fromEntries(
  Object.entries(KNOWN_MODEL_SPECS).map(([model, spec]) => [model, spec.watt])
);
