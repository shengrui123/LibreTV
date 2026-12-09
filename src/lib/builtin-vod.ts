import { createDecipheriv } from 'node:crypto';
import type { SourceConfig } from './types';

export function usesBuiltinVod(): boolean {
  return Boolean(process.env.BUILTIN_VOD_CIPHER || process.env.BUILTIN_VOD_KEY);
}

let cached: { cipher: string; key: string; sources: SourceConfig[] } | undefined;
function readSources(): SourceConfig[] {
  const cipher = process.env.BUILTIN_VOD_CIPHER || '';
  const key = process.env.BUILTIN_VOD_KEY || '';
  if (!cipher || !/^[a-f0-9]{64}$/i.test(key)) return [];
  if (cached?.cipher === cipher && cached.key === key) return cached.sources;
  try {
    const payload = Buffer.from(cipher, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', Buffer.from(key, 'hex'), payload.subarray(0, 12));
    decipher.setAuthTag(payload.subarray(12, 28));
    const data: unknown = JSON.parse(Buffer.concat([decipher.update(payload.subarray(28)), decipher.final()]).toString('utf8'));
    if (!Array.isArray(data) || data.length > 40) throw new Error('Invalid source inventory');
    const sources: SourceConfig[] = [];
    const ids = new Set<string>();
    for (const entry of data) {
      if (typeof entry?.key !== 'string' || !/^builtin_[a-z0-9_]{1,48}$/.test(entry.key) || ids.has(entry.key) ||
          typeof entry.name !== 'string' || !entry.name.trim() || typeof entry.url !== 'string') {
        throw new Error('Invalid source entry');
      }
      const url = new URL(entry.url);
      if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
        throw new Error('Invalid upstream URL');
      }
      ids.add(entry.key);
      sources.push({ key: entry.key, name: entry.name.trim(), url: url.href.replace(/\/+$/, ''), isAdult: entry.isAdult === true });
    }
    cached = { cipher, key, sources };
    return sources;
  } catch {
    console.error('[POPMOV] Unable to load encrypted VOD configuration');
    cached = { cipher, key, sources: [] };
    return [];
  }
}

export function builtinVodDescriptors(): SourceConfig[] {
  return readSources().map(publicVodSource);
}

export function publicVodSource(source: SourceConfig): SourceConfig {
  return usesBuiltinVod()
    ? { key: source.key, name: source.name, isAdult: source.isAdult, url: '' }
    : source;
}

export function resolveVodUpstream(source: SourceConfig | null | undefined): SourceConfig | undefined {
  if (!source || typeof source.key !== 'string') return;
  if (!usesBuiltinVod()) return typeof source.url === 'string' ? source : undefined;
  // Match existing history links only if they name the exact address of a configured source.
  const upstream = readSources().find(item => item.key === source.key) ||
    readSources().find(item => item.url === source.url);
  return upstream;
}
