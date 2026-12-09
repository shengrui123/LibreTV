import { createCipheriv, randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { builtinVodDescriptors, resolveVodUpstream, usesBuiltinVod } from './builtin-vod';

const trusted = { key: 'builtin_sample', name: '示例片源', url: 'https://private.example/vod' };
const supplied = { ...trusted, url: 'https://elsewhere.example/vod' };

function configure(sources: unknown) {
  const key = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(sources)), cipher.final()]);
  vi.stubEnv('BUILTIN_VOD_KEY', key.toString('hex'));
  vi.stubEnv('BUILTIN_VOD_CIPHER', Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64'));
}

afterEach(() => vi.unstubAllEnvs());

describe('built-in VOD inventory', () => {
  it('publishes only identifiers and resolves requests against the decrypted inventory', () => {
    configure([trusted]);
    expect(builtinVodDescriptors()).toEqual([{ ...trusted, url: '', isAdult: false }]);
    expect(resolveVodUpstream(supplied)?.url).toBe(trusted.url);
    expect(resolveVodUpstream({ ...supplied, key: 'custom_1' })).toBeUndefined();
    expect(resolveVodUpstream({ ...trusted, key: 'custom_1' })?.key).toBe(trusted.key);
  });

  it('keeps configured WeBox adapters private and pins their source parameters', () => {
    configure([trusted]);
    vi.stubEnv('BUILTIN_WEBOX_ADAPTER_URL', 'https://adapter.example/api/vod');
    expect(builtinVodDescriptors().map(source => source.key)).toEqual([
      'builtin_sample', 'builtin_webox_4k', 'builtin_webox_duboku', 'builtin_webox_destiny', 'builtin_webox_guazi',
    ]);
    expect(builtinVodDescriptors().every(source => source.url === '')).toBe(true);
    expect(resolveVodUpstream({ ...supplied, key: 'builtin_webox_4k' })?.url)
      .toBe('https://adapter.example/api/vod?source=4k');
  });

  it('rejects client addresses when one half of the managed configuration is missing', () => {
    vi.stubEnv('BUILTIN_VOD_CIPHER', 'configured');
    vi.stubEnv('BUILTIN_VOD_KEY', '');
    expect(usesBuiltinVod()).toBe(true);
    expect(builtinVodDescriptors()).toEqual([]);
    expect(resolveVodUpstream(supplied)).toBeUndefined();
  });
});
