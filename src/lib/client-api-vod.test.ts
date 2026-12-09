import { afterEach, expect, it, vi } from 'vitest';
import { api } from './client-api';
import type { SourceConfig } from './types';

afterEach(() => vi.unstubAllGlobals());

it('queries all enabled sources across bounded batches', async () => {
  const sources = Array.from({ length: 53 }, (_, index) => ({
    key: String(index), name: `Source ${index}`, url: 'https://example.test/vod',
  }));
  const mock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body)) as { sources: SourceConfig[] };
    return Response.json({
      failures: [],
      list: request.sources.map(source => ({ sourceKey: source.key, vodId: '1', name: 'Fixture' })),
    });
  });
  vi.stubGlobal('fetch', mock);
  const result = await api.search('Fixture', sources, true);
  expect(mock).toHaveBeenCalledTimes(2);
  expect(result.list.map(item => item.sourceKey)).toEqual(sources.map(source => source.key));
});
