import { describe, expect, it } from 'vitest';
import { safeLogUrl } from '../utils/url.js';

describe('safeLogUrl — 日志 URL 脱敏', () => {
  it('剥离 userinfo（凭据不进日志）', () => {
    expect(safeLogUrl('https://user:pass@example.com/products.json')).toBe(
      'https://example.com/products.json',
    );
  });

  it('敏感 query 值替换为 ***，非敏感参数保留', () => {
    const out = decodeURIComponent(
      safeLogUrl('https://example.com/products.json?token=abc&api_key=xyz&limit=1'),
    );
    expect(out).toContain('token=***');
    expect(out).toContain('api_key=***');
    expect(out).toContain('limit=1');
    expect(out).not.toContain('abc');
    expect(out).not.toContain('xyz');
  });

  it('覆盖 password / secret / signature / auth 等键名', () => {
    const out = decodeURIComponent(
      safeLogUrl('https://x.test/?password=p&secret=s&signature=g&auth=a'),
    );
    for (const v of ['=p', '=s', '=g', '=a']) expect(out).not.toContain(v);
  });

  it('非法 URL 返回占位符且不抛错', () => {
    expect(safeLogUrl('not a url')).toBe('(invalid-url)');
  });
});
