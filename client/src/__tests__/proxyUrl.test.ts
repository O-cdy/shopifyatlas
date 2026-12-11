import { describe, it, expect } from 'vitest';
import { parseProxyUrl, stripCredentials, maskProxyUser } from '@cia/shared';

describe('parseProxyUrl (代理 URL 解析单源)', () => {
  it('正常解析并 decode 凭据', () => {
    const p = parseProxyUrl('http://user%40x:pass%23word@gate.example.com:7000');
    expect(p.protocol).toBe('http:');
    expect(p.host).toBe('gate.example.com:7000');
    expect(p.hostname).toBe('gate.example.com');
    expect(p.port).toBe('7000');
    expect(p.username).toBe('user@x');
    expect(p.password).toBe('pass#word');
  });

  it('无凭据亦可解析', () => {
    const p = parseProxyUrl('socks5://proxy.local:1080');
    expect(p.protocol).toBe('socks5:');
    expect(p.username).toBeUndefined();
    expect(p.password).toBeUndefined();
  });

  it('非法格式 / 协议 / 缺主机名 抛错', () => {
    expect(() => parseProxyUrl('not a url')).toThrow();
    expect(() => parseProxyUrl('ftp://x.com')).toThrow();
    expect(() => parseProxyUrl('http://')).toThrow();
  });
});

describe('stripCredentials', () => {
  it('剥离 user:pass 保留 host:port', () => {
    expect(stripCredentials('http://u:p@h.com:8001')).toBe('http://h.com:8001');
  });
  it('非法返回空串', () => {
    expect(stripCredentials('!!!')).toBe('');
  });
});

describe('maskProxyUser', () => {
  it('≤2 位全打星，否则前 2 位 + ***', () => {
    expect(maskProxyUser('a')).toBe('*');
    expect(maskProxyUser('ab')).toBe('**');
    expect(maskProxyUser('abcd')).toBe('ab***');
    expect(maskProxyUser('')).toBe('');
  });
});
