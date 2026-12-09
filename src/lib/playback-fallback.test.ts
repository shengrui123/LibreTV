import { describe, expect, it } from 'vitest';
import { matchingEpisodeIndex, nextHlsConnection, playbackPosition } from './playback-fallback';
import { buildWatchUrl } from './utils';

describe('HLS fallback order', () => {
  const url = 'https://example.com/vod/index.m3u8?k=1';
  it('tries hls.js after native playback, then the proxy, without looping', () => {
    expect(nextHlsConnection(url, 'native', true)).toEqual({ url, preferHlsJs: true });
    const next = nextHlsConnection(url, 'js', true);
    expect(next).toEqual({ url: '/api/proxy?url=' + encodeURIComponent(url), preferHlsJs: true });
    expect(nextHlsConnection(next!.url, 'js', true)).toBeNull();
  });
  it('can retry through the proxy where the browser supports only native HLS', () => {
    const next = nextHlsConnection(url, 'native', false);
    expect(next?.preferHlsJs).toBe(false);
    expect(nextHlsConnection(next!.url, 'native', false)).toBeNull();
  });
});

describe('switching playback sources', () => {
  it('keeps the current episode when episode numbers are padded or reordered', () => {
    expect(matchingEpisodeIndex(0, '第2集', ['01', '03', '02'], 3)).toBe(2);
    expect(matchingEpisodeIndex(1, '第2集', ['第1集', '第3集'], 2)).toBeUndefined();
    expect(matchingEpisodeIndex(6, undefined, undefined, 2)).toBeUndefined();
  });
  it('carries the current time without copying invalid time values to the URL', () => {
    const href = buildWatchUrl({ sourceKey: 'source2', index: 2, position: playbackPosition(125.8) });
    expect(new URL(href, 'https://example.com').searchParams.get('position')).toBe('125');
    expect(playbackPosition(Infinity)).toBeUndefined();
  });
});
