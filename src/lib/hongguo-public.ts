import { fetchWithSafeRedirects, getCache, setCache } from './fetch-utils';
import { HONGGUO_SOURCE_KEY, type ShortDramaCatalog, type ShortDramaItem } from './short-drama';
import type { VideoDetail } from './types';

async function readPublicResponse(response: Response) {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) return text + decoder.decode();
      size += value.length;
      if (size > 6 * 1024 * 1024) throw new Error('片源响应过大');
      text += decoder.decode(value, {stream:true});
    }
  } finally {
    await reader.cancel();
  }
}

const ORIGIN = 'https://hongguoduanju.com';
const publicEpisodeId = /^(?:\d{1,30}|v1_[A-Za-z0-9_-]{16,80})$/;
const UA = 'Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 Chrome/122.0.0.0 Mobile Safari/537.36';
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';

function image(value: unknown) {
  try {
    const url = new URL(text(value));
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch { /* Optional artwork. */ }
}

async function publicPage(path: string, signal: AbortSignal) {
  const { res } = await fetchWithSafeRedirects(ORIGIN + path, {
    headers: { 'User-Agent': UA, Referer: ORIGIN + '/' },
    signal: AbortSignal.any([signal, AbortSignal.timeout(8500)]),
  }, { sameOriginOnly: true });
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error('红果短剧暂时无法加载');
  }
  return readPublicResponse(res);
}

function routerData<T>(html: string): T {
  const start = /(?:window\.)?_ROUTER_DATA\s*=\s*\{/.exec(html);
  if (!start) throw new Error('红果页面缺少公开数据');
  const first = start.index + start[0].length - 1;
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (let i = first; i < html.length; i++) {
    const char = html[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === '{') depth++;
    else if (char === '}' && --depth === 0) return JSON.parse(html.slice(first, i + 1)) as T;
  }
  throw new Error('红果页面的公开数据不完整');
}

interface PublicCard {
  series_id?: unknown;
  series_title?: unknown;
  series_name?: unknown;
  series_cover?: unknown;
  series_intro?: unknown;
  episode_cnt?: number;
  accessible_episode_cnt?: number;
  vid_list?: unknown[];
}
interface RankCard {
  seriesId?: unknown;
  title?: unknown;
  cover?: unknown;
  description?: unknown;
  episodeCount?: number;
}
interface RankContent {
  isSuccess?: boolean;
  rankList?: RankCard[];
  pagination?: { pageNum?: number; totalPages?: number };
}
interface SearchContent {
  searchList?: { video_data?: PublicCard }[];
  hasMore?: boolean;
}
interface DetailContent {
  isSuccess?: boolean;
  seriesDetail?: PublicCard;
  series_id?: unknown;
  vid?: unknown;
  publicVideoSeo?: { available?: boolean; seriesId?: unknown; itemId?: unknown };
}

function makeCard(idValue: unknown, titleValue: unknown, cover: unknown, intro: unknown, episodes?: number): ShortDramaItem | undefined {
  const id = text(idValue);
  const title = text(titleValue);
  if (!/^\d{1,30}$/.test(id) || !title) return;
  return { id, title, poster: image(cover), description: text(intro) || undefined,
    subtitle: Number.isSafeInteger(episodes) && episodes! > 0 ? `共 ${episodes} 集` : undefined };
}

export async function readHongguoCatalog(page: number, query: string, signal: AbortSignal): Promise<ShortDramaCatalog> {
  const key = `hongguo-web:${page}:${query}`;
  const cached = getCache<ShortDramaCatalog>(key);
  if (cached) return cached;

  let entries: (ShortDramaItem | undefined)[];
  let hasMore: boolean;
  if (query) {
    const params = new URLSearchParams({ aid: '8662', query, page: String(page) });
    const data = JSON.parse(await publicPage('/api/search/result?' + params, signal)) as SearchContent;
    if (!Array.isArray(data.searchList)) throw new Error('红果搜索响应无效');
    entries = data.searchList.map(({video_data: card}) => card && makeCard(
      card.series_id, card.series_title || card.series_name, card.series_cover, card.series_intro, card.episode_cnt,
    ));
    hasMore = data.hasMore === true;
  } else {
    const data = routerData<{ loaderData?: Record<string, { content?: RankContent }> }>(
      await publicPage(page === 1 ? '/rank/new-drama' : '/rank/new-drama?page=' + page, signal),
    ).loaderData?.['rank_new-drama/page']?.content;
    if (data?.isSuccess === false || !Array.isArray(data?.rankList)) throw new Error('红果新剧榜响应无效');
    entries = data.rankList.map(card => makeCard(card.seriesId, card.title, card.cover, card.description, card.episodeCount));
    hasMore = data.pagination?.pageNum === page && (data.pagination.totalPages ?? 0) > page;
  }

  const items = [...new Map(entries.flatMap(entry => entry ? [[entry.id, entry] as const] : [])).values()];
  const result = { sourceKey: HONGGUO_SOURCE_KEY, items, nextCursor: hasMore && items.length ? String(page + 1) : null };
  setCache(key, result, 3 * 60_000);
  return result;
}

async function playerPage(id: string, episodeId: string | undefined, signal: AbortSignal) {
  const html = await publicPage('/player/' + id + (episodeId ? '/' + episodeId : ''), signal);
  const loader = routerData<{ loaderData?: Record<string, DetailContent | null> }>(html).loaderData;
  const page = episodeId
    ? loader?.['player_(series_id)/(vid)/page'] ?? loader?.['player_(series_id)/page']
    : loader?.['player_(series_id)/page'];
  if (!page || page.isSuccess === false || page.seriesDetail?.series_id !== id || page.series_id !== id
    || (episodeId && page.vid !== episodeId)) return null;
  const video = page.publicVideoSeo;
  const candidates = new Set(Array.from(html.matchAll(/<video\b[^>]*?\ssrc=["'](\/video\/public\/[A-Za-z0-9_-]+\/\d{2,4}p\.mp4)["']/gi), match => match[1]));
  const firstListedVideo = publicEpisodeIds(page.seriesDetail)[0];
  const isExpectedVideo = episodeId ? video?.itemId === episodeId
    : !firstListedVideo || video?.itemId === firstListedVideo;
  const publicPath = video?.available === true && video.seriesId === id && isExpectedVideo && candidates.size === 1
    ? candidates.values().next().value : undefined;
  return { detail: page.seriesDetail, publicPath };
}

async function publicSeries(id: string, signal: AbortSignal) {
  if (!/^\d{1,30}$/.test(id)) return null;
  const key = 'hongguo-series:' + id;
  const cached = getCache<Awaited<ReturnType<typeof playerPage>>>(key);
  if (cached) return cached;
  const series = await playerPage(id, undefined, signal);
  if (series) setCache(key, series, 60_000);
  return series;
}

function publicEpisodeIds(detail: PublicCard) {
  const ids = Array.isArray(detail.vid_list)
    ? [...new Set(detail.vid_list.filter((vid): vid is string => typeof vid === 'string' && publicEpisodeId.test(vid)))] : [];
  const count = detail.accessible_episode_cnt;
  return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? ids.slice(0, Math.min(count, 100)) : [];
}

export async function readHongguoPlaybackDetail(id: string, signal: AbortSignal): Promise<VideoDetail | null> {
  const page = await publicSeries(id, signal);
  if (!page) return null;
  const {detail} = page;
  const listed = publicEpisodeIds(detail);
  const count = Math.max(listed.length, page.publicPath ? 1 : 0);
  const indices = Array.from({ length: count }, (_, index) => index);
  const checkable = indices.slice(0, 6);
  const publicPaths = await Promise.all(checkable.map(index => resolveHongguoPublicVideo(id, index, signal).catch(() => undefined)));
  return {
    totalEpisodes: Math.max(count, typeof detail.episode_cnt === 'number' ? detail.episode_cnt : 0),
    episodes: indices.map(index => publicPaths[index] ? '/api/hongguo-play?' + new URLSearchParams({ id, index: String(index) }) : ''),
    episodeNames: indices.map(index => `第 ${index + 1} 集`),
    episodeSiteLinks: indices.map(index => ORIGIN + '/player/' + id + (listed[index] ? '/' + listed[index] : '')),
    videoInfo: { title: text(detail.series_name), desc: text(detail.series_intro), cover: image(detail.series_cover), sourceKey: HONGGUO_SOURCE_KEY, sourceName: '红果短剧' },
  };
}

export async function resolveHongguoPublicVideo(id: string, index: number, signal: AbortSignal) {
  const series = await publicSeries(id, signal);
  if (!series) return;
  if (index === 0 && series.publicPath) return series.publicPath;
  const episode = publicEpisodeIds(series.detail)[index];
  if (!episode) return;
  const key = 'hongguo-public-video:' + id + ':' + episode;
  const cached = getCache<string>(key);
  if (cached) return cached;
  const page = await playerPage(id, episode, signal);
  if (page?.publicPath) setCache(key, page.publicPath, 30_000);
  return page?.publicPath;
}

export async function streamHongguoPublicVideo(path: string, request: Request) {
  const headers = new Headers({ 'User-Agent': UA, Referer: ORIGIN + '/', 'Accept-Encoding': 'identity' });
  const range = request.headers.get('range');
  if (range) headers.set('Range', range);
  return fetchWithSafeRedirects(ORIGIN + path, { headers, signal: request.signal }, {
    headerTimeoutMs: 8500, sameOriginOnly: true,
  });
}
