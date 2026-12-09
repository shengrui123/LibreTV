import { api } from './client-api';
import { normalizeTitle } from './cms-parser';
import { matchingEpisodeIndex, type PlaybackCheck } from './playback-fallback';
import { isInDisabledSubscription, isSourceDisabled, resolveSource, useAppStore } from './store';
import type { SearchResultItem, SourceConfig, VideoDetail } from './types';
import { isPlayableVodSource } from './utils';

export type PlaybackSource = {
  source: SourceConfig;
  id: string;
  title: string;
  detail?: VideoDetail;
  index?: number;
  check: PlaybackCheck | { status: 'checking' | 'no-episode' | 'no-match' | 'no-detail' };
};

type Lookup = {
  title: string;
  index: number;
  episodeName?: string;
  episodeNumber?: number;
  preferred?: { source: SourceConfig; id: string };
  signal: AbortSignal;
  onUpdate: (candidate: PlaybackSource) => void;
};

function matchTitle(title: string, results: SearchResultItem[]) {
  const wanted = normalizeTitle(title);
  const withoutFirstSeason = (value: string) => value.replace(/(?:第[1一]季|season1)$/, '');
  return results.find(item => normalizeTitle(item.name) === wanted)
    ?? results.find(item => withoutFirstSeason(normalizeTitle(item.name)) === withoutFirstSeason(wanted));
}

export async function scanPlaybackSources({ title, index, episodeName, episodeNumber, preferred, signal, onUpdate }: Lookup) {
  const state = useAppStore.getState();
  const sources = [...new Map([...state.selectedKeys.map(key => resolveSource(state, key)), preferred?.source]
    .filter((source): source is SourceConfig => Boolean(source && isPlayableVodSource(source)
      && !isSourceDisabled(state, source.key) && !isInDisabledSubscription(state, source.key)
      && (!state.yellowFilter || !source.isAdult)))
    .map(source => [source.key, source])).values()];
  if (!sources.length) return;

  const pending = new Map<string, Promise<void>>();
  const update = (candidate: PlaybackSource) => { if (!signal.aborted) onUpdate(candidate); };
  const inspect = (source: SourceConfig, id: string, name: string) => {
    if (pending.has(source.key)) return;
    const base = { source, id, title: name };
    update({ ...base, check: { status: 'checking' } });
    const work = (async () => {
      const detail = await api.detail(id, source, AbortSignal.any([signal, AbortSignal.timeout(4500)])).catch(() => undefined);
      if (signal.aborted) return;
      if (!detail) { update({ ...base, check: { status: 'no-detail' } }); return; }
      const numberMatch = episodeNumber
        ? detail.episodeNames?.findIndex(name => new RegExp(`^第0*${episodeNumber}[集期](?:上|$)`).test(name.trim()))
        : undefined;
      const selected = episodeNumber && detail.episodeNames?.length
        ? (numberMatch !== undefined && numberMatch >= 0 ? numberMatch : undefined)
        : matchingEpisodeIndex(index, episodeName, detail.episodeNames, detail.episodes.length);
      const url = selected === undefined ? '' : detail.episodes[selected];
      if (!url) {
        update({ ...base, detail, check: { status: 'no-episode' } });
        return;
      }
      const found = { ...base, detail, index: selected };
      update({ ...found, check: { status: 'checking' } });
      const check = await api.playbackCheck(url, AbortSignal.any([signal, AbortSignal.timeout(4800)]));
      update({ ...found, check });
    })();
    pending.set(source.key, work);
  };
  const process = (source: SourceConfig, results: SearchResultItem[], failed: boolean) => {
    if (signal.aborted || pending.has(source.key)) return;
    const result = matchTitle(title, results);
    if (result) inspect(source, result.vodId, result.name);
    else update({ source, id: '', title, check: { status: failed ? 'no-detail' : 'no-match' } });
  };

  if (preferred && sources.some(source => source.key === preferred.source.key)) {
    inspect(preferred.source, preferred.id, title);
  }
  const others = sources.filter(source => !pending.has(source.key));
  if (others.length) {
    const result = await api.search(title, others, state.yellowFilter, {
      signal,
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
