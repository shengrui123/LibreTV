import { getCache, setCache } from './fetch-utils';
import { huangguoProvider, sealHuangguo } from './huangguo-secrets';
import { HUANGGUO_SOURCE_KEY, type ShortDramaCatalog } from './short-drama';
import type { VideoDetail } from './types';
import { runWeBox } from './webox-runtime';

const idPattern = /^\/video\/[1-9]\d{0,18}\/$/;

interface Episode { id: string; name: string }
interface Line { id: string; name?: string; episodes: Episode[] }
interface Detail { id: string; title: string; poster?: unknown; groups: Line[] }
export interface HuangguoStream {
  url: string;
  mime?: string;
  headers?: Record<string, string>;
  processor?: { context?: object };
}
export interface HuangguoCover { url: string; key: string; iv: string }

export function mediaUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2500) return;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port) return url.href;
  } catch { /* Invalid media URL. */ }
}

function coverFor(value: unknown) {
  const direct = mediaUrl(value);
  if (direct || !value || typeof value !== 'object') return direct;
  const { url, decode } = value as { url?: unknown; decode?: Record<string, unknown> };
  const target = mediaUrl(url);
  if (!target || decode?.algorithm !== 'aes-cbc' || decode.padding !== 'none') return;
  const { key, iv } = decode;
  if (typeof key !== 'string' || typeof iv !== 'string' || !/^[a-f0-9]{32}$/i.test(key) || !/^[a-f0-9]{32}$/i.test(iv)) return;
  return '/api/huangguo-cover?token=' + sealHuangguo('huangguo-cover', { url: target, key, iv }, Date.now() + 60 * 60_000);
}

export async function huangguoCatalog(cursor: string | null, query: string, signal: AbortSignal): Promise<ShortDramaCatalog> {
  const key = `huangguo-catalog:${cursor ?? '1'}:${query}`;
  const cached = getCache<ShortDramaCatalog>(key);
  if (cached) return cached;
  const result = await runWeBox<{ items: { id: string; title: string; poster?: unknown; subtitle?: string }[]; nextCursor?: string }>(
    huangguoProvider(), query ? 'search' : 'list', { filters: { category: 'drama' }, query, cursor }, signal,
  );
  if (!Array.isArray(result?.items)) throw new Error('黄果短剧列表格式异常');
  const seen = new Set<string>();
  const items: ShortDramaCatalog['items'] = [];
  for (const card of result.items.slice(0, 60)) {
    if (!card || typeof card.id !== 'string' || !idPattern.test(card.id) || seen.has(card.id)
      || typeof card.title !== 'string' || !card.title.trim()) continue;
    seen.add(card.id);
    items.push({ id: Buffer.from(card.id).toString('base64url'), title: card.title,
      poster: coverFor(card.poster), subtitle: typeof card.subtitle === 'string' ? card.subtitle : undefined });
  }
  const nextCursor = typeof result.nextCursor === 'string' && /^[1-9]\d{0,3}$/.test(result.nextCursor)
    && Number(result.nextCursor) > Number(cursor ?? '1') && items.length ? result.nextCursor : null;
  const catalog = { sourceKey: HUANGGUO_SOURCE_KEY, items, nextCursor };
  setCache(key, catalog, 2 * 60_000);
  return catalog;
}

async function getDetail(id: string, signal: AbortSignal) {
  if (!/^[\w-]{1,128}$/.test(id)) return null;
  const original = Buffer.from(id, 'base64url').toString('utf8');
  if (!idPattern.test(original) || Buffer.from(original).toString('base64url') !== id) return null;
  const key = 'huangguo-detail:' + id;
  const cached = getCache<Detail>(key);
  if (cached) return cached;
  const result = await runWeBox<Detail>(huangguoProvider(), 'detail', { id: original }, signal);
  if (!result || result.id !== original || !Array.isArray(result.groups)) return null;
  setCache(key, result, 60_000);
  return result;
}

export async function huangguoDetail(id: string, signal: AbortSignal): Promise<VideoDetail | null> {
  const detail = await getDetail(id, signal);
  if (!detail) return null;
  const lines = detail.groups.flatMap((group, line) => Array.isArray(group.episodes) && group.episodes.length
    ? [{
        id: String(line),
        name: group.name || `线路 ${line + 1}`,
        episodes: group.episodes.map((_, index) => '/api/huangguo-media?' + new URLSearchParams({ id, line: String(line), index: String(index) })),
        episodeNames: group.episodes.map(episode => episode.name),
      }]
    : []);
  const first = lines[0];
  if (!first) return null;
  return {
    lines,
    lineId: first.id,
    episodes: first.episodes,
    episodeNames: first.episodeNames,
    videoInfo: { title: detail.title, cover: coverFor(detail.poster), sourceKey: HUANGGUO_SOURCE_KEY, sourceName: '黄果短剧' },
  };
}

export async function huangguoStream(id: string, line: number, index: number, signal: AbortSignal): Promise<HuangguoStream | undefined> {
  const detail = await getDetail(id, signal);
  const group = detail?.groups[line];
  const episode = group?.episodes[index];
  if (!detail || !group || !episode) return;
  const result = await runWeBox<{ sources: HuangguoStream[] }>(huangguoProvider(), 'play', {
    contentId: detail.id, groupId: group.id, episodeId: episode.id, purpose: 'play',
  }, signal);
  if (!Array.isArray(result?.sources)) return;
  for (const stream of result.sources) {
    const url = mediaUrl(stream?.url);
    if (url && (/mpegurl/i.test(stream.mime ?? '') || /\.m3u8?(?:[?#]|$)/i.test(url))) {
      return { ...stream, url };
    }
  }
}
