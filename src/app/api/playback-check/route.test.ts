import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), guard: vi.fn() }));
vi.mock('@/lib/api-guard', () => ({ guardRequest: mocks.guard }));
vi.mock('@/lib/fetch-utils', () => ({
  fetchWithSafeRedirects: mocks.fetch, getCache: () => undefined, setCache: vi.fn(),
}));
const origin = 'https://media.example';
const request = () => new Request('https://local/api/playback-check?' + new URLSearchParams({ url: origin + '/master.m3u8' }));

beforeEach(() => {
  mocks.fetch.mockReset();
  mocks.guard.mockReturnValue(null);
});

describe('VOD media reachability', () => {
  it('requires authentication before checking upstream media', async () => {
    mocks.guard.mockReturnValue(new Response(null, { status: 401 }));
    expect((await GET(request())).status).toBe(401);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('checks the first segment after following a master playlist', async () => {
    mocks.fetch.mockResolvedValueOnce({
      res: new Response('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=250000\nlow/playlist.m3u8'),
      finalUrl: origin + '/master.m3u8',
    }).mockResolvedValueOnce({
      res: new Response('#EXTM3U\n#EXTINF:4.0,\nfirst.ts\n#EXT-X-ENDLIST'),
      finalUrl: origin + '/low/playlist.m3u8',
    }).mockResolvedValueOnce({
      res: new Response(new Uint8Array([71, 0, 0]), { status: 206 }),
      finalUrl: origin + '/low/first.ts',
    });

    expect(await (await GET(request())).json()).toMatchObject({ status: 'reachable' });
    expect(mocks.fetch.mock.calls[2][0]).toBe(origin + '/low/first.ts');
    expect(mocks.fetch.mock.calls[2][1].headers.Range).toBe('bytes=0-63');
  });

  it('does not mark a source reachable when its segment is denied', async () => {
    mocks.fetch.mockResolvedValueOnce({
      res: new Response('#EXTM3U\n#EXTINF:4.0,\nfirst.ts\n#EXT-X-ENDLIST'),
      finalUrl: origin + '/master.m3u8',
    }).mockResolvedValueOnce({ res: new Response(null, { status: 403 }) });

    expect(await (await GET(request())).json()).toEqual({ status: 'blocked', httpStatus: 403 });
  });
});
