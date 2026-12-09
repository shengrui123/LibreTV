import { api } from './client-api';
import { pickVodCandidate, vodAlternateQueries } from './vod-title';
import { matchingEpisodeIndex, type PlaybackCheck } from './playback-fallback';
import { isInDisabledSubscription, isSourceDisabled, resolveSource, useAppStore } from './store';
import type { SearchResultItem, SourceConfig, VideoDetail, VideoLine } from './types';
import { isPlayableVodSource } from './utils';
import { HONGGUO_SOURCE_KEY, HUANGGUO_SOURCE_KEY, shortDramaSourceCategory } from './short-drama';

export type PlaybackSource = {
  source: SourceConfig;
  id: string;
  title: string;
  detail?: VideoDetail;
  index?: number;
  lineId?: string;
  lineName?: string;
  url?: string;
  check: PlaybackCheck | { status: 'checking' | 'no-episode' | 'no-match' | 'no-detail' | 'not-configured' | 'filtered' };
};

type Lookup = {
  title: string;
  index: number;
  year?: string;
  aliases?: string[];
  episodeName?: string;
  episodeNumber?: number;
  preferred?: { source: SourceConfig; id: string };
  signal: AbortSignal;
  onUpdate: (candidate: PlaybackSource) => void;
  showUnavailable?: boolean;
};

export async function scanPlaybackSources({ title, index, year, aliases, episodeName, episodeNumber, preferred, signal, onUpdate, showUnavailable }: Lookup) {
  const state = useAppStore.getState();
  const sources = [...new Map([...state.selectedKeys.map(key => resolveSource(state, key)), preferred?.source]
    .filter((source): source is SourceConfig => Boolean(source && isPlayableVodSource(source)
      && !isSourceDisabled(state, source.key) && !isInDisabledSubscription(state, source.key)
      && (!state.yellowFilter || !source.isAdult)))
    .map(source => [source.key, source])).values()];
  const shortDramaSources: SourceConfig[] = [
    { key: HONGGUO_SOURCE_KEY, name: '红果短剧', url: '' },
    ...(!state.yellowFilter ? [{ key: HUANGGUO_SOURCE_KEY, name: '黄果短剧', url: '' }] : []),
  ];
  if (showUnavailable && state.yellowFilter) {
    onUpdate({
      source: { key: HUANGGUO_SOURCE_KEY, name: '黄果短剧', url: '' },
      id: '', title, check: { status: 'filtered' },
    });
  }
  if (showUnavailable && state.builtinVodOnly) {
    const inventory = [{ key: 'builtin_lowkey', name: '低调影视' }];
    for (const source of inventory) {
      if (!state.envSources.some(item => item.key === source.key)) {
        onUpdate({ source: { ...source, url: '' }, id: '', title, check: { status: 'not-configured' } });
      }
    }
  }

  const pending = new Map<string, Promise<void>>();
  const update = (candidate: PlaybackSource) => { if (!signal.aborted) onUpdate(candidate); };
  const inspect = (source: SourceConfig, id: string, name: string) => {
    if (pending.has(source.key)) return;
    const base = { source, id, title: name };
    update({ ...base, check: { status: 'checking' } });
    const work = (async () => {
      const category = shortDramaSourceCategory(source.key);
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(category ? 7500 : 4500)]);
      const detail = await (category ? api.shortDramaDetail(category, id, deadline) : api.detail(id, source, deadline)).catch(() => undefined);
      if (signal.aborted) return;
      if (!detail) { update({ ...base, check: { status: 'no-detail' } }); return; }
      const lines: VideoLine[] = detail.lines?.length
        ? detail.lines
        : [{ id: detail.lineId ?? '', name: source.key === HONGGUO_SOURCE_KEY ? '公开线路' : '默认线路', episodes: detail.episodes, episodeNames: detail.episodeNames }];
      const options = lines.flatMap(line => {
        const numberMatch = episodeNumber
          ? line.episodeNames?.findIndex(name => new RegExp(`^第0*${episodeNumber}[集期](?:上|$)`).test(name.trim()))
          : undefined;
        const selected = episodeNumber && line.episodeNames?.length
          ? (numberMatch !== undefined && numberMatch >= 0 ? numberMatch : undefined)
          : matchingEpisodeIndex(index, episodeName, line.episodeNames, line.episodes.length);
        const url = selected === undefined ? '' : line.episodes[selected];
        return url ? [{ ...base, detail, index: selected, url, lineId: line.id, lineName: line.name }] : [];
      });
      if (!options.length) { update({ ...base, detail, check: { status: 'no-episode' } }); return; }
      // Avoid probing every line of large catalogs, but keep the remaining lines selectable.
      const probeOptions = [...options].sort((a, b) =>
        Number(b.lineId === detail.lineId) - Number(a.lineId === detail.lineId)
      ).slice(0, 3);
      for (const option of showUnavailable ? options : probeOptions) {
        update({ ...option, check: { status: probeOptions.includes(option) ? 'checking' : 'unknown' } });
      }
      await Promise.all(probeOptions.map(async option => {
        const check = await api.playbackCheck(option.url, AbortSignal.any([signal, AbortSignal.timeout(4800)]));
        update({ ...option, check });
      }));
    })();
    pending.set(source.key, work);
  };
  const process = (source: SourceConfig, results: SearchResultItem[], failed: boolean) => {
    if (signal.aborted || pending.has(source.key)) return;
    const result = pickVodCandidate(title, results, year, aliases);
    if (result) inspect(source, result.vodId, result.name);
    else update({ source, id: '', title, check: { status: failed ? 'no-detail' : 'no-match' } });
  };

  if (preferred && sources.some(source => source.key === preferred.source.key)) {
    inspect(preferred.source, preferred.id, title);
  }
  const shortSearches = shortDramaSources.map(async source => {
    if (preferred?.source.key === source.key && preferred.id) { inspect(source, preferred.id, title); return; }
    const category = shortDramaSourceCategory(source.key);
    if (!category) return;
    update({ source, id: '', title, check: { status: 'checking' } });
    try {
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(7500)]);
      const find = (items: { title: string; id: string }[]) =>
        pickVodCandidate(title, items.map(item => ({ ...item, name: item.title })), year, aliases);
      const response = await api.shortDramaSearch(category, title, deadline);
      let match = find(response.items);
      if (!match) {
        const fallback = await Promise.all(vodAlternateQueries(title, aliases).map(keyword =>
          api.shortDramaSearch(category, keyword, deadline).then(value => value.items).catch(() => [])));
        match = find(fallback.flat());
      }
      if (match) inspect(source, match.id, match.title);
      else update({ source, id: '', title, check: { status: 'no-match' } });
    } catch {
      update({ source, id: '', title, check: { status: 'no-detail' } });
    }
  });
  const others = sources.filter(source => !pending.has(source.key));
  if (others.length) {
    const result = await api.search(title, others, state.yellowFilter, {
      signal, year, aliases,
      onSource: outcome => {
        const source = others.find(item => item.key === outcome.sourceKey);
        if (source) process(source, outcome.list, !outcome.ok);
      },
    }).catch(() => undefined);
    for (const source of others) {
      process(source, result?.list.filter(item => item.sourceKey === source.key) ?? [],
        !result || result.failures.some(item => item.sourceKey === source.key));
    }
  }
  await Promise.all(shortSearches);
  await Promise.all(pending.values());
}

export async function firstPlaybackSource(request: Omit<Lookup, 'onUpdate'>) {
  const controller = new AbortController();
  const signal = AbortSignal.any([request.signal, controller.signal, AbortSignal.timeout(8200)]);
  if (signal.aborted) return;
  let fallback: PlaybackSource | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function cleanup() {
    if (timer) clearTimeout(timer);
    controller.abort();
  }
  try {
    return await new Promise<PlaybackSource | undefined>((resolve, reject) => {
      signal.addEventListener('abort', () => resolve(request.signal.aborted ? undefined : fallback), { once: true });
      void scanPlaybackSources({
        ...request, signal,
        onUpdate: candidate => {
          if (candidate.check.status === 'reachable') {
            resolve(candidate);
          } else if (candidate.check.status === 'unknown' && !fallback) {
            fallback = candidate;
            timer = setTimeout(() => resolve(fallback), 650);
          }
        },
      }).then(() => resolve(fallback), reject);
    });
  } finally {
    cleanup();
  }
}
