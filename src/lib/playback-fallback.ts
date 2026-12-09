import type { MediaFormat } from './media-format';

export type HlsEngine = 'native' | 'js';

export function nextHlsConnection(url: string, engine: HlsEngine | null, supportsHlsJs: boolean) {
  if (engine === 'native' && supportsHlsJs) {
    return { url, preferHlsJs: true };
  }
  if (/^https?:\/\//i.test(url)) {
    return { url: '/api/proxy?url=' + encodeURIComponent(url), preferHlsJs: supportsHlsJs };
  }
  return null;
}

export function playbackPosition(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined;
}

export function matchingEpisodeIndex(index: number, currentName: string | undefined, names: string[] | undefined, count: number): number | undefined {
  const normalize = (name: string) => name.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
  const episodeNumber = (name: string) => /^(?:第)?0*(\d+)(?:集|话|期)?$/.exec(normalize(name))?.[1];
  if (currentName && names?.length) {
    const title = normalize(currentName);
    const exact = names.findIndex(name => normalize(name) === title);
    if (exact >= 0 && exact < count) return exact;
    const number = episodeNumber(currentName);
    if (number) {
      const match = names.findIndex(name => episodeNumber(name) === number);
      if (match >= 0 && match < count) return match;
      if (names.every(name => episodeNumber(name))) return;
    }
  }
  return index >= 0 && index < count ? index : undefined;
}

export type PlaybackCheck = {
  status: 'reachable' | 'blocked' | 'unknown';
  ms?: number;
  httpStatus?: number;
  format?: MediaFormat;
};
