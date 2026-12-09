'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useAuth } from './auth';
import { Cover } from './home-rows';
import { EmptyState, ErrorState, LoadingState } from './states';
import { Icon } from './icon';
import { HONGGUO_SOURCE_KEY, HUANGGUO_SOURCE_KEY, SHORT_DRAMA_CATEGORIES, type ShortDramaCatalog, type ShortDramaCategory } from '@/lib/short-drama';

export function ShortDramaView({ category }: { category: ShortDramaCategory }) {
  const { checked, verified, openLogin } = useAuth();
  const title = SHORT_DRAMA_CATEGORIES[category].title;
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const catalog = useInfiniteQuery({
    queryKey: ['short-drama', category, query],
    enabled: verified,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam, signal }): Promise<ShortDramaCatalog> => {
      const params = new URLSearchParams();
      if (pageParam) params.set('cursor', pageParam);
      if (query) params.set('q', query);
      const response = await fetch('/api/' + category + '?' + params, { signal });
      if (!response.ok) throw new Error(`${title}暂时无法加载`);
      return response.json();
    },
    getNextPageParam: page => page.nextCursor ?? undefined,
    staleTime: 3 * 60_000,
    retry: false,
  });

  if (!checked) return <LoadingState label="正在检查登录状态" />;
  if (!verified) return (
    <div className="space-y-3 py-8 text-center">
      <p className="text-muted">登录后可浏览短剧榜单和观看公开分集。</p>
      <button type="button" className="btn-primary" onClick={openLogin}>登录</button>
    </div>
  );

  const items = [...new Map(catalog.data?.pages.flatMap(page => page.items.map(item => [
    item.id, { ...item, sourceKey: page.sourceKey },
  ] as const))).values()];
  const clear = () => { setInput(''); setQuery(''); };
  const cardClass = 'group min-w-0 rounded-2xl text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent';

  return (
    <>
      <form role="search" aria-label={`${title}搜索`}
        onSubmit={event => { event.preventDefault(); setQuery(input.trim()); }}
        className="glass glass-clear mb-7 flex max-w-xl items-center gap-2 rounded-full py-1.5 pl-4 pr-1.5 focus-within:ring-2 focus-within:ring-content/20">
        <Icon name="search" className="h-5 w-5 shrink-0 text-muted" />
        <input type="search" maxLength={100} aria-label={`搜索${title}`} placeholder={`搜索${title}`}
          className="min-w-0 flex-1 bg-transparent py-2 text-content focus:outline-none"
          value={input} onChange={event => setInput(event.target.value)}
        />
        {(input || query) && <button type="button" className="btn-ghost btn-sm" onClick={clear}>清空</button>}
        <button type="submit" className="btn-ghost btn-sm">搜索</button>
      </form>
      {category === 'hongguo' && <p className="mb-4 text-sm text-muted">站内播放以红果官网公开的预览和分集为准。</p>}
      {!query && <h2 className="mb-4 text-xl font-semibold">{category === 'hongguo' ? '新剧榜' : '最新短剧'}</h2>}
      {catalog.isPending ? (
        <LoadingState label={query ? `正在搜索${title}` : `正在加载${title}`} />
      ) : !catalog.data ? (
        <ErrorState message={query ? `${title}搜索暂时不可用` : `${title}暂时无法加载`} onRetry={() => void catalog.refetch()} />
      ) : !items.length ? (
        <EmptyState icon={query ? 'search' : 'film'} title={query ? `${title}未找到「${query}」` : '暂无短剧'} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {items.map(item => {
              const content = <>
                <div className="aspect-[2/3] overflow-hidden rounded-2xl bg-chip">
                  <Cover url={item.poster} alt="" className="h-full w-full object-cover transition-transform group-hover:scale-105" />
                </div>
                <p className="mt-2 text-sm font-semibold sm:text-base">{item.title}</p>
                {item.subtitle && <p className="mt-0.5 text-xs text-muted">{item.subtitle}</p>}
              </>;
              const source = item.sourceKey ?? (category === 'hongguo' ? HONGGUO_SOURCE_KEY : HUANGGUO_SOURCE_KEY);
              return (
                <Link key={item.id} className={cardClass} prefetch={false}
                  href={'/watch?' + new URLSearchParams({ source, id: item.id, title: item.title })}>{content}</Link>
              );
            })}
          </div>
          {catalog.isFetchNextPageError ? (
            <ErrorState message="暂时无法加载更多短剧" onRetry={() => void catalog.fetchNextPage()} />
          ) : catalog.hasNextPage && (
            <div className="mt-8 text-center">
              <button type="button" className="btn-ghost" onClick={() => void catalog.fetchNextPage()} disabled={catalog.isFetchingNextPage}>
                {catalog.isFetchingNextPage ? '正在加载…' : '查看更多'}
              </button>
            </div>
          )}
        </>
      )}
    </>
  );
}

