import { createDecipheriv } from 'node:crypto';
import type { SourceConfig } from './types';

export function usesBuiltinVod(): boolean {
  return Boolean(process.env.BUILTIN_VOD_CIPHER || process.env.BUILTIN_VOD_KEY || process.env.BUILTIN_WEBOX_ADAPTER_URL || process.env.BUILTIN_EXTRA_VOD_CIPHER);
}

const cached = new Map<string, { cipher: string; key: string; sources: SourceConfig[] }>();
function readSources(prefix: 'BUILTIN_VOD' | 'BUILTIN_EXTRA_VOD'): SourceConfig[] {
  const cipher = process.env[prefix + '_CIPHER'] || '';
  const key = process.env[prefix + '_KEY'] || '';
  if (!cipher || !/^[a-f0-9]{64}$/i.test(key)) return [];
  const previous = cached.get(prefix);
  if (previous?.cipher === cipher && previous.key === key) return previous.sources;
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
    cached.set(prefix, { cipher, key, sources });
    return sources;
  } catch {
    console.error('[POPMOV] Unable to load encrypted VOD configuration');
    cached.set(prefix, { cipher, key, sources: [] });
    return [];
  }
}

const adapterProviders = [
  { id: '4k', name: '4K影视' },
  { id: 'duboku', name: '独播库' },
  { id: 'destiny', name: 'Destiny TV' },
  { id: 'guazi', name: '瓜子' },
] as const;

function readWeBoxAdapters(): SourceConfig[] {
  const value = process.env.BUILTIN_WEBOX_ADAPTER_URL?.trim();
  if (!value) return [];
  try {
    const endpoint = new URL(value);
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) return [];
    return adapterProviders.map(({ id, name }) => {
      const url = new URL(endpoint);
      url.searchParams.set('source', id);
      return { key: 'builtin_webox_' + id, name, url: url.href, isAdult: false };
    });
  } catch {
    return [];
  }
}

function allBuiltinSources() {
  const sources = [...readSources('BUILTIN_VOD'), ...readSources('BUILTIN_EXTRA_VOD'), ...readWeBoxAdapters()];
  const seen = new Set<string>();
  return sources.filter(source => {
    if (seen.has(source.key)) return false;
    seen.add(source.key);
    return true;
  });
}

export function builtinVodDescriptors(): SourceConfig[] {
  return allBuiltinSources().map(publicVodSource);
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
  const sources = allBuiltinSources();
  const upstream = sources.find(item => item.key === source.key) || sources.find(item => item.url === source.url);
  return upstream;
}
