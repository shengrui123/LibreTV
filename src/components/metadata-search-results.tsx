'use client';

import { useQuery } from '@tanstack/react-query';
import { useAuth } from './auth';
import { Cover } from '@/components/home-rows';
import { EmptyState, ErrorState } from '@/components/states';
import type { DoubanItem } from '@/lib/types';

export function MetadataSearchResults({ query, onOpen }: { query: string; onOpen: (item: DoubanItem) => void }) {
  const { verified } = useAuth();
  const result = useQuery({
    enabled: verified,
    queryKey: ['metadata-search', query],
    queryFn: async ({ signal }): Promise<DoubanItem[]> => {
      const params = new URLSearchParams({ title: query.slice(0, 100) });
      const tmdb = await fetch('/api/tmdb-search?' + params, { signal }).catch(() => undefined);
      signal.throwIfAborted();
      if (tmdb?.ok) {
        const data: { items: DoubanItem[] } = await tmdb.json();
        if (data.items.length) return data.items;
      }
      params.set('list', '1');
      const response = await fetch('/api/douban/resolve?' + params, { signal });
      if (!response.ok) throw new Error('暂时无法搜索影片');
      return (await response.json()).items;
    },
    staleTime: 60_000,
    retry: false,
  });

  if (!verified) return null;
  if (result.isPending) return <p role="status" className="mb-6 text-sm text-muted">正在搜索…</p>;
  if (result.isError) return <ErrorState message="暂时无法搜索影片，请稍后重试。" onRetry={() => void result.refetch()} />;
  if (!result.data.length) return <EmptyState icon="search" title="没有找到匹配的影片" description="请尝试其他关键词" />;

  return (
    <section aria-label="搜索结果" className="mb-8">
      <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
        {result.data.map(item => (
          <button key={item.id} type="button" onClick={() => onOpen(item)} className="group min-w-0 self-start rounded-2xl text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent">
            <span className="block aspect-[2/3] overflow-hidden rounded-2xl bg-chip">
              <Cover url={item.cover} alt="" className="h-full w-full object-cover transition-transform group-hover:scale-105" />
            </span>
            <span className="mt-2 block line-clamp-2 text-sm font-semibold sm:text-base">{item.title}</span>
            <span className="mt-0.5 block text-xs text-muted">
              {[item.isTv === undefined ? undefined : item.isTv ? '剧集' : '电影', item.year].filter(Boolean).join(' · ')}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
