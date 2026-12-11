/**
 * specExtract.ts — DOM 无关的规格表解析（供主 JSON 路径启发式识别参数 title）
 *
 * 设计动机（G1）：原系统只在 DOM 回退路径调用 extractSpecsFromPage（依赖浏览器 Page），
 * 而绝大多数 Shopify 站走 /products.json 主路径，body_html 被剥成纯文本丢掉了规格表。
 * 本模块用正则/字符串解析，在 Node 主路径即可从 body_html 抽取 label:value 候选键，
 * 作为 G2 SchemaInference 引擎的语料（不追求完美解析，只需拿到「参数名」）。
 */

export type ParsedSpecTable = Record<string, string>;

const stripHtml = (s: string): string => s.replace(/<[^>]+>/g, ' ').trim();

/**
 * 从 Shopify 产品 body_html 抽取规格键值对。
 * 依次尝试：<table> 行 → <dl> dt/dd → 纯文本 "Key: Value" 行。
 */
export function parseSpecTableFromHtml(html: string | undefined | null): ParsedSpecTable {
  const result: ParsedSpecTable = {};
  if (!html || typeof html !== 'string') return result;

  const push = (k: string, v: string) => {
    const key = stripHtml(k).replace(/[:：]+$/, '').trim();
    const val = stripHtml(v).trim();
    if (key && val && !result[key]) result[key] = val;
  };

  // 1) <table> 行：取每行前两个 <td>/<th> 单元格
  const tableRegex = /<table[\s\S]*?<\/table>/gi;
  let tm: RegExpExecArray | null;
  while ((tm = tableRegex.exec(html))) {
    const tbl = tm[0];
    const rowRegex = /<tr[\s\S]*?<\/tr>/gi;
    let rm: RegExpExecArray | null;
    while ((rm = rowRegex.exec(tbl))) {
      const row = rm[0];
      const cellRegex = /<t[dh][\s\S]*?>([\s\S]*?)<\/t[dh]>/gi;
      const cells: string[] = [];
      let cm: RegExpExecArray | null;
      while ((cm = cellRegex.exec(row))) cells.push(cm[1]);
      if (cells.length >= 2) push(cells[0], cells[1]);
    }
  }

  // 2) <dl><dt>..<dd>..
  if (Object.keys(result).length === 0) {
    const dlRegex = /<dl[\s\S]*?<\/dl>/gi;
    let dm: RegExpExecArray | null;
    while ((dm = dlRegex.exec(html))) {
      const dl = dm[0];
      const dtRegex = /<dt[\s\S]*?>([\s\S]*?)<\/dt>\s*<dd[\s\S]*?>([\s\S]*?)<\/dd>/gi;
      let km: RegExpExecArray | null;
      while ((km = dtRegex.exec(dl))) push(km[1], km[2]);
    }
  }

  // 3) 纯文本 "Key: Value" / "Key - Value" 行（从剩余 HTML 抽文本行）
  if (Object.keys(result).length === 0) {
    const text = html
      .replace(/<[^>]+>/g, '\n')
      .replace(/&[a-z]+;/gi, ' ')
      .replace(/&#\d+;/g, ' ');
    text.split('\n').forEach((line) => {
      const mm = line.trim().match(/^(.+?)[:：\-\u2013\u2014\s]{1,3}(.+)$/);
      if (mm) push(mm[1], mm[2]);
    });
  }

  return result;
}

/**
 * 规范化 Shopify metafields 为扁平键值对。
 * 兼容两种形态：
 *  - 对象式：{ namespace: { key: { value } } }
 *  - 数组式：[{ key, value, namespace }]
 */
export function normalizeMetafields(mf: any): ParsedSpecTable {
  const out: ParsedSpecTable = {};
  if (!mf) return out;
  try {
    if (Array.isArray(mf)) {
      for (const item of mf) {
        const k = item?.key ?? item?.name;
        const v = item?.value ?? item?.val;
        if (k != null && v != null) out[String(k)] = String(v);
      }
    } else if (typeof mf === 'object') {
      for (const ns of Object.values(mf)) {
        if (ns && typeof ns === 'object') {
          for (const [k, v] of Object.entries(ns as Record<string, any>)) {
            const val = (v as any)?.value ?? v;
            if (k && val != null) out[String(k)] = String(val);
          }
        }
      }
    }
  } catch {
    /* 防御：metafields 形态异常不阻断主流程 */
  }
  return out;
}

/**
 * 聚合变体选项值为「选项名 → 去重值数组」。
 * 若产品级 options[] 存在则用其命名（如 "Color"），否则回退 option1/2/3。
 */
export function aggregateVariantOptions(
  variants: any[] | undefined,
  optionNames: string[] | undefined,
): Record<string, string[]> {
  const byPos: Record<number, Set<string>> = {};
  const posKeys = ['option1', 'option2', 'option3'];
  (variants || []).forEach((v) => {
    posKeys.forEach((nk, i) => {
      const val = v?.[nk];
      if (val != null && String(val).trim()) {
        (byPos[i] ??= new Set()).add(String(val).trim());
      }
    });
  });
  const out: Record<string, string[]> = {};
  Object.keys(byPos).forEach((posStr) => {
    const pos = Number(posStr);
    const name = Array.isArray(optionNames) && optionNames[pos] ? optionNames[pos] : `option${pos + 1}`;
    out[name] = [...byPos[pos]];
  });
  return out;
}
