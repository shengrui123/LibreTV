import { afterEach, describe, expect, it, vi } from 'vitest';
import { openHuangguo, sealHuangguo } from './huangguo-secrets';

afterEach(() => vi.unstubAllEnvs());

describe('Huangguo proxy envelopes', () => {
  it('authenticates and encrypts the requested target for the expected route', () => {
    vi.stubEnv('HUANGGUO_KEY', 'a1'.repeat(32));
    const value = { url: 'https://example.test/segment.ts' };
    const token = sealHuangguo('huangguo-media', value, Date.now() + 60_000);

    expect(Buffer.from(token, 'base64url').includes(value.url)).toBe(false);
    expect(openHuangguo('huangguo-media', token)?.value).toEqual(value);
    expect(openHuangguo('huangguo-cover', token)).toBeUndefined();

    const tampered = Buffer.from(token, 'base64url');
    tampered[tampered.length - 1] ^= 1;
    expect(openHuangguo('huangguo-media', tampered.toString('base64url'))).toBeUndefined();
  });

  it('rejects session tokens after expiration', () => {
    vi.stubEnv('HUANGGUO_KEY', 'a1'.repeat(32));
    const token = sealHuangguo('huangguo-media', { url: 'https://example.test/segment.ts' }, Date.now() - 1000);
    expect(openHuangguo('huangguo-media', token)).toBeUndefined();
  });
});
