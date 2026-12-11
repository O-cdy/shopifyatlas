/**
 * 原始数据落盘（A5-a 从 BaseCrawler.saveRawData 迁出）。
 * 每个被爬取的产品落地一份原始 JSON，供前端「数据来源查看」跳转复核。
 * 单例纯函数，无 crawler 状态依赖。
 */
import { writeJsonFile, getDataDir } from '../utils/fileUtils.js';
import { Brand, CrawledProduct } from './types.js';

export function saveRawData(brand: Brand, product: CrawledProduct): string {
  const dir = getDataDir(brand);
  // 文件名安全化：保留字母(含中文)/数字/点/减号/下划线，其余(含换行/制表符)替换为 _
  const safeName = (product.name || 'product').replace(/[^\p{L}\p{N}.\-_]+/gu, '_').slice(0, 60);
  const fileName = `${safeName}_${Date.now()}.json`;
  const filePath = `${dir}/${fileName}`;
  writeJsonFile(filePath, product);
  return filePath;
}
