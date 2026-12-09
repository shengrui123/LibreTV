'use client';

import { useQuery } from '@tanstack/react-query';
import { useAuth } from './auth';
import { Cover } from '@/components/home-rows';
import type { DoubanItem } from '@/lib/types';

export function MetadataSearchResults({ query, onOpen }: { query: string; onOpen: (item: DoubanItem) => void }) {
  const { verified } = useAuth();
  const result = useQuery({
    enabled: verified,
    queryKey: ['metadata-search', query],
    queryFn: async ({ signal }): Promise<DoubanItem[]> => {
      const params = new URLSearchParams({ title: query });
      const tmdb = await fetch('/api/tmdb-search?' + params, { signal }).catch(() => undefined);
      signal.throwIfAborted();
      if (tmdb?.ok) {
        const data: { items: DoubanItem[] } = await tmdb.json();
        if (data.items.length) return data.items;
      }
      params.set('list', '1');
      const response = await fetch('/api/douban/resolve?' + params, { signal });
      if (!response.ok) throw new Error('影片资料暂不可用');
      return (await response.json()).items;
    },
    staleTime: 60_000,
    retry: false,
  });

  if (!verified) return null;
  if (result.isPending) return <p role="status" className="mb-6 text-sm text-muted">正在查找影片资料…</p>;
  if (!result.data?.length) return null;

  return (
    <section aria-label="影片资料" className="mb-8">
      <h2 className="mb-3 text-xl font-bold">影片资料</h2>
      <div className="flex gap-4 overflow-x-auto pb-3">
        {result.data.map(item => (
          <button key={item.id} type="button" onClick={() => onOpen(item)} className="group w-32 shrink-0 rounded-2xl text-left">
            <span className="block aspect-[2/3] overflow-hidden rounded-2xl bg-chip">
              <Cover url={item.cover} alt="" className="h-full w-full object-cover transition-transform group-hover:scale-105" />
            </span>
            <span className="mt-2 block truncate font-semibold">{item.title}</span>
            <span className="block text-xs text-muted">
              {[item.isTv === undefined ? undefined : item.isTv ? '剧集' : '电影', item.year].filter(Boolean).join(' · ')}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
