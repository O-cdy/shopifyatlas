import { describe, it, expect } from 'vitest';
import { inferLocale } from './locale.js';

describe('inferLocale (Phase A 单测补齐)', () => {
  it('复合市场码 ca-fr / fr-ca → fr-CA', () => {
    expect(inferLocale('https://example.com/ca-fr/products', 'CA')).toBe('fr-CA');
    expect(inferLocale('https://example.com/fr-ca', 'CA')).toBe('fr-CA');
  });

  it('路径 /fr → fr-<region>', () => {
    expect(inferLocale('https://example.com/fr', 'FR')).toBe('fr-FR');
  });

  it('en-ca 路径 → en-CA（覆盖 region）', () => {
    expect(inferLocale('https://example.com/en-ca/foo', 'CA')).toBe('en-CA');
  });

  it('zh-hk / zh-tw 路径 → zh-HK / zh-TW', () => {
    expect(inferLocale('https://example.com/zh-hk', 'HK')).toBe('zh-HK');
    expect(inferLocale('https://example.com/zh-tw', 'TW')).toBe('zh-TW');
  });

  it('普通语言路径 → <lang>-<region>', () => {
    expect(inferLocale('https://example.com/de', 'DE')).toBe('de-DE');
    expect(inferLocale('https://example.com/ja/foo', 'JP')).toBe('ja-JP');
    expect(inferLocale('https://example.com/en', 'US')).toBe('en-US');
  });

  it('无语言路径 → DEFAULT_LOCALE[region]', () => {
    expect(inferLocale('https://example.com/products/x', 'US')).toBe('en-US');
    expect(inferLocale('https://example.com/products/x', 'UK')).toBe('en-GB');
    expect(inferLocale('https://example.com/products/x', 'EU')).toBe('en-GB');
  });

  it('非法 URL / 空串 → DEFAULT_LOCALE[region]', () => {
    expect(inferLocale('not-a-url', 'US')).toBe('en-US');
    expect(inferLocale('', 'FR')).toBe('fr-FR');
  });

  it('未知 region 兜底 en-US', () => {
    expect(inferLocale('https://example.com/products', 'ZZ')).toBe('en-US');
  });
});
