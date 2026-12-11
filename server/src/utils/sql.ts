/**
 * SQL 构造工具
 * ----------------
 * 根治 R15：INSERT/UPDATE 的 `?` 占位符数 ≡ 列数 ≡ run() 参数数，三者必须对齐。
 *
 * 手写 `?, ?, ?` 极易漏写/多写，且 TypeScript 编译器无法捕获运行时
 * better-sqlite3 抛出的 "X values expected, Y provided" 错误。本工具让占位符
 * 数量由列数组长度**物理决定**，从根本上消除这类不一致。
 *
 * 同时做 SQL 标识符白名单校验（列名/表名只能是 [A-Za-z_][A-Za-z0-9_]*），
 * 避免把外部/动态字符串直接拼进 SQL 造成注入。
 */

const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function assertIdent(kind: string, value: string): void {
  if (typeof value !== 'string' || !IDENT_RE.test(value)) {
    throw new Error(`[sql] 非法${kind} "${value}"（仅允许 [A-Za-z0-9_]，且不能以数字开头）`);
  }
}

function assertCols(cols: string[], ctx: string): void {
  if (!cols || cols.length === 0) {
    throw new Error(`[sql] ${ctx}: 至少需要一列`);
  }
  const seen = new Set<string>();
  for (const c of cols) {
    assertIdent('列名', c);
    if (seen.has(c)) {
      throw new Error(`[sql] ${ctx}: 重复列名 "${c}"`);
    }
    seen.add(c);
  }
}

/**
 * 将逗号分隔列串转为等长的 `?, ?, ...` 占位符。
 * 用于已持有 cols 字符串的场景（如 VariantRepository 的动态列），替换手写的
 * `cols.split(',').map(() => '?').join(', ')` 写法。
 */
export function buildPlaceholders(cols: string): string {
  const arr = cols.split(',').map((s) => s.trim()).filter(Boolean);
  assertCols(arr, 'buildPlaceholders');
  return arr.map(() => '?').join(', ');
}

/**
 * 生成 INSERT SQL。占位符数量恒等于 cols.length，物理上不可能与列数不一致。
 */
export function buildInsert(table: string, cols: string[]): string {
  assertIdent('表名', table);
  assertCols(cols, `INSERT ${table}`);
  const colList = cols.join(', ');
  const placeholders = cols.map(() => '?').join(', ');
  return `INSERT INTO ${table} (${colList}) VALUES (${placeholders})`;
}

/**
 * 生成 UPDATE SQL。SET 子句与 WHERE 子句均用 `?` 占位符，数量分别等于
 * setCols / whereCols 长度。
 */
export function buildUpdate(table: string, setCols: string[], whereCols: string[] = []): string {
  assertIdent('表名', table);
  assertCols(setCols, `UPDATE ${table} SET`);
  if (whereCols.length) assertCols(whereCols, `UPDATE ${table} WHERE`);
  const setClause = setCols.map((c) => `${c} = ?`).join(', ');
  const whereClause = whereCols.length
    ? ' WHERE ' + whereCols.map((c) => `${c} = ?`).join(' AND ')
    : '';
  return `UPDATE ${table} SET ${setClause}${whereClause}`;
}
