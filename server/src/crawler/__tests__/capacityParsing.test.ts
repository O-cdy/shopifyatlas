import { describe, it, expect } from 'vitest';
import {
  parseWhToKwh,
  extractCapacityKwh,
  classifySubCategory,
} from '../classification.js';
import { Category, SubCategory } from '../types.js';

/**
 * 容量千分位回归。
 *
 * 历史 bug：旧正则 /(\d+(?:\.\d+)?)\s*(wh|watt.?hour)/ 只认小数点：
 *  - "1.024 Wh"（欧式千分位 = 1024 Wh）→ 0.001024 kWh，差 1000 倍
 *  - "1,024 Wh"（美式千分位 = 1024 Wh）→ 0.024 kWh，差约 42 倍
 *  - "1 024 Wh"（法式空格千分位）→ 0.024 kWh
 * 备份库实证：0.001024 × 10 条、0.024 × 41 条，真值均应为 1.024 kWh。
 */
describe('parseWhToKwh — 单位单词边界', () => {
  it('E10 while / 型号尾数 + while 不误判为 Wh', () => {
    expect(parseWhToKwh('the E10 while the E10 powers your home')).toBe(0);
    expect(parseWhToKwh('Anker SOLIX E10 AC Generator Adapter')).toBe(0);
    expect(parseWhToKwh('RIVER 3 268Wh')).toBe(0.268);
  });
});

describe('parseWhToKwh — 千分位与真小数的判定', () => {
  it('欧式千分位：点号后恰好 3 位视为千分位', () => {
    expect(parseWhToKwh('1.024 Wh')).toBeCloseTo(1.024, 6);
    expect(parseWhToKwh('Capacity: 2.048 Wh (LiFePO4)')).toBeCloseTo(2.048, 6);
    expect(parseWhToKwh('12.000 Wh')).toBeCloseTo(12, 6);
  });

  it('美式千分位：逗号后恰好 3 位视为千分位', () => {
    expect(parseWhToKwh('1,024Wh')).toBeCloseTo(1.024, 6);
    expect(parseWhToKwh('Capacity: 1,024Wh (20Ah)')).toBeCloseTo(1.024, 6);
    expect(parseWhToKwh('2,700 Wh output')).toBeCloseTo(2.7, 6);
  });

  it('法式空格 / 窄不换行空格千分位', () => {
    expect(parseWhToKwh('capacité de 1 024 Wh')).toBeCloseTo(1.024, 6);
    expect(parseWhToKwh('capacité de 1\u202F024 Wh')).toBeCloseTo(1.024, 6);
    expect(parseWhToKwh('capacité de 1\u00A0024 Wh')).toBeCloseTo(1.024, 6);
    expect(parseWhToKwh('puissance 3 000 W et capacité de 1 024 Wh')).toBeCloseTo(1.024, 6);
    expect(parseWhToKwh('Anker SOLIX F2000 - 2 048 Wh | 2 400 W')).toBeCloseTo(2.048, 6);
  });

  it('型号数字不被误吞：连写 268Wh 判为 0.268 kWh', () => {
    expect(parseWhToKwh('RIVER 3 268Wh')).toBeCloseTo(0.268, 6);
  });

  it('真小数（非 3 位小数）保持不变', () => {
    expect(parseWhToKwh('268.5 Wh')).toBeCloseTo(0.2685, 6);
    expect(parseWhToKwh('99.9Wh')).toBeCloseTo(0.0999, 6);
  });

  it('混合记法：最后一个分隔符是小数点', () => {
    expect(parseWhToKwh('1.024,5 Wh')).toBeCloseTo(1.0245, 6);
    expect(parseWhToKwh('1,024.5 Wh')).toBeCloseTo(1.0245, 6);
  });

  it('纯整数与 watt-hour 完整写法', () => {
    expect(parseWhToKwh('2048Wh')).toBeCloseTo(2.048, 6);
    expect(parseWhToKwh('1,024 watt-hours')).toBeCloseTo(1.024, 6);
    expect(parseWhToKwh('268 watt hour')).toBeCloseTo(0.268, 6);
  });

  it('不误匹配功率 W / 容量 mAh / 无单位数字', () => {
    expect(parseWhToKwh('2.000W Ausgangsleistung')).toBe(0);
    expect(parseWhToKwh('10000mAh')).toBe(0);
    expect(parseWhToKwh('input 120V / 15A')).toBe(0);
    expect(parseWhToKwh('')).toBe(0);
  });
});

describe('extractCapacityKwh — 修复后走同一解析单源', () => {
  it('从描述中的千分位 Wh 提取正确 kWh', () => {
    expect(extractCapacityKwh({}, 'Anker SOLIX C1000 Gen 2 — 1.024 Wh bla')).toBeCloseTo(1.024, 6);
    expect(extractCapacityKwh({}, 'BLUETTI Elite 100 V2 | 1,024Wh (20Ah)')).toBeCloseTo(1.024, 6);
    expect(extractCapacityKwh({}, 'capacité de 1 024 Wh, cette station')).toBeCloseTo(1.024, 6);
  });

  it('已有结构化 capacity_kwh 时优先返回，不被文本覆盖', () => {
    expect(extractCapacityKwh({ capacity_kwh: 2.048 }, '1.024 Wh')).toBe(2.048);
  });

  it('无 Wh 文本返回 0', () => {
    expect(extractCapacityKwh({}, 'no capacity here')).toBe(0);
  });
});

describe('classifySubCategory — 容量分桶不再因千分位误判', () => {
  it('1,024Wh / 1.024 Wh 都落 1-2 度电桶', () => {
    expect(classifySubCategory({ name: 'X 1,024Wh Power Station' }, Category.ENERGY_STORAGE))
      .toBe(SubCategory.KWH_1_2);
    expect(classifySubCategory({ name: 'X 1.024 Wh Power Station' }, Category.ENERGY_STORAGE))
      .toBe(SubCategory.KWH_1_2);
  });

  it('2048Wh 落 1-2 度电桶（既定边界 <3），3072Wh 落 3 度电+ 桶，268Wh 落 1 度电桶', () => {
    expect(classifySubCategory({ name: 'AC200MAX 2048Wh' }, Category.ENERGY_STORAGE))
      .toBe(SubCategory.KWH_1_2);
    expect(classifySubCategory({ name: 'DELTA 3 3072Wh' }, Category.ENERGY_STORAGE))
      .toBe(SubCategory.KWH_3_PLUS);
    expect(classifySubCategory({ name: 'RIVER 3 268Wh' }, Category.ENERGY_STORAGE))
      .toBe(SubCategory.KWH_1);
  });
});
