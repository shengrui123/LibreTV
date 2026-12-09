'use client';

import Link from 'next/link';
import { shortDramaCategoryUrl, SHORT_DRAMA_CATEGORIES } from '@/lib/short-drama';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/client-api';
import { useAppStore } from '@/lib/store';
import { cn } from '@/lib/utils';
import type { DoubanAbstract, DoubanItem } from '@/lib/types';
import { SmartImage } from './smart-image';
import { Icon } from './icon';
import { useInView } from './use-in-view';

/* ------------------------------------------------------------------ */
/* 数据 hooks                                                          */
/* ------------------------------------------------------------------ */

const ROW_SIZE = 24;

/** 豆瓣分类数据；Hero 与「今日热门电影」共用同一个缓存键 */
export function useDoubanList(type: 'movie' | 'tv', tag: string, enabled = true) {
  return useQuery({
    queryKey: ['douban-row', type, tag, ROW_SIZE],
    queryFn: async ({ signal }) => (await api.douban(type, tag, 0, ROW_SIZE, signal)).items,
    enabled,
    staleTime: 10 * 60_000,
    retry: 1,
  });
}

export function useHotList(id: string, enabled = true) {
  return useQuery({
    queryKey: ['hot-list', id],
    queryFn: async ({ signal }) => (await api.hotList(id, signal)).items,
    enabled,
    staleTime: 10 * 60_000,
    retry: 1,
  });
}

/** 豆瓣封面放大：s_ratio_poster → l_ratio_poster（失败时由调用方回退原图） */
export function largeCover(url?: string) {
  if (!url) return url;
  return url.replace('/s_ratio_poster/', '/l_ratio_poster/').replace('/m_ratio_poster/', '/l_ratio_poster/');
}

/** 封面图：先试大图，失败回退原图，再失败显示占位 */
export function Cover({
  url,
  alt,
  className,
  large = false,
  eager = false,
}: {
  url?: string;
  alt: string;
  className?: string;
  large?: boolean;
  eager?: boolean;
}) {
  const mode = useAppStore((s) => s.imageProxyMode);
  const customProxy = useAppStore((s) => s.customImageProxy);
  const big = large ? largeCover(url) : url;
  const [stage, setStage] = useState(0);
  useEffect(() => setStage(0), [url]);
  const src = stage === 0 ? big : stage === 1 && big !== url ? url : undefined;
  const onExhausted = useCallback(() => setStage((s) => (s === 0 && big !== url ? 1 : 2)), [big, url]);

  if (!src) {
    return (
      <div className={cn('flex items-center justify-center bg-chip text-faint', className)}>
        <Icon name="film" className="w-8 h-8 opacity-60" />
      </div>
    );
  }
  return (
    <SmartImage
      key={src}
      url={src}
      mode={mode}
      customProxy={customProxy}
      alt={alt}
      className={className}
      loading={eager ? 'eager' : 'lazy'}
      onExhausted={onExhausted}
    />
  );
}

/* ------------------------------------------------------------------ */
/* 卡片                                                                */
/* ------------------------------------------------------------------ */

export function PosterCard({
  item,
  rank,
  onOpen,
  className,
  showTitle = false,
}: {
  item: DoubanItem;
  rank?: number;
  onOpen: (item: DoubanItem) => void;
  className?: string;
  showTitle?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={() => onOpen(item)}
      className={cn('group/card relative block text-left snap-start focus-visible:outline-none', className)}
      aria-label={item.title}
    >
      <div className="poster-lift relative aspect-[2/3] rounded-[10px] overflow-hidden bg-chip group-focus-visible/card:ring-[3px] group-focus-visible/card:ring-content">
        <Cover url={item.cover} alt={item.title} className="absolute inset-0 w-full h-full object-cover" />
        <div className="glass-rim absolute inset-0 rounded-[inherit] pointer-events-none" />
        <div className="poster-sheen absolute inset-0 pointer-events-none" />
        {rank !== undefined && (
          <span className="absolute top-1 left-1.5 text-[14px] font-bold text-white [text-shadow:0_1px_6px_rgba(0,0,0,.9)]">
            {rank}
          </span>
        )}
        {item.rating && (
          <span className="glass glass-clear absolute bottom-1.5 right-1.5 rounded-full px-1.5 py-0.5 text-[10px] font-semibold text-white opacity-0 group-hover/card:opacity-100 transition-opacity">
            <span className="text-rating">★</span> {item.rating}
          </span>
        )}
      </div>
      {showTitle && (
        <div className="mt-2 px-0.5 text-[13px] text-muted group-hover/card:text-content truncate transition-colors">
          {item.title}
        </div>
      )}
    </button>
  );
}

/** 大卡（Apple TV「精选」样式）：竖版大图 + 底部标题叠层 */
function FeatureCard({ item, label, onOpen }: { item: DoubanItem; label: string; onOpen: (item: DoubanItem) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(item)}
      className="group/card relative block shrink-0 snap-start text-left w-[56%] sm:w-[34%] md:w-[29%] lg:w-[23%] xl:w-[19%] 2xl:w-[16%] focus-visible:outline-none"
    >
      <div className="poster-lift relative aspect-[5/6] rounded-[18px] overflow-hidden bg-chip group-focus-visible/card:ring-[3px] group-focus-visible/card:ring-content">
        <div className="glass-rim absolute inset-0 z-10 rounded-[inherit] pointer-events-none" />
        <Cover url={item.cover} alt={item.title} large className="absolute inset-0 w-full h-full object-cover" />
        <div className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/90 via-black/40 to-transparent" />
        <div className="poster-sheen absolute inset-0 pointer-events-none" />
        <div className="absolute inset-x-0 bottom-0 p-4">
          <div className="text-white text-2xl sm:text-[28px] font-black leading-tight line-clamp-2 [text-shadow:0_2px_12px_rgba(0,0,0,.6)]">
            {item.title}
          </div>
          <div className="mt-1 text-[12px] text-white/70">
            {label}
            {item.rating && <> · 豆瓣 {item.rating}</>}
          </div>
        </div>
      </div>
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* 行容器                                                              */
/* ------------------------------------------------------------------ */

export const POSTER_W = 'shrink-0 w-[29%] sm:w-[19%] md:w-[15.6%] lg:w-[13.2%] xl:w-[11.4%] 2xl:w-[9.9%]';

export function Row({
  title,
  href,
  children,
  className,
}: {
  title: string;
  href?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('relative', className)}>
      <h2 className="px-4 sm:px-8 lg:px-12 text-[16px] sm:text-[19px] font-bold text-content tracking-tight">
        {href ? (
          <Link href={href} className="inline-flex items-center gap-0.5 hover:opacity-80 transition-opacity">
            {title}
            <Icon name="chevronRight" className="w-4 h-4 text-faint" />
          </Link>
        ) : title}
      </h2>
      <CardScroller>{children}</CardScroller>
    </section>
  );
}

export function CardScroller({children, className, showArrows = false}: {
  children: ReactNode;
  className?: string;
  showArrows?: boolean;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: true, end: true });

  const update = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    setEdges({ start: el.scrollLeft < 8, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 8 });
  }, []);

  useEffect(() => {
    update();
    const el = scroller.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [update, children]);

  const scrollBy = (dir: 1 | -1) => {
    const el = scroller.current;
    if (!el) return;
    el.scrollBy({ left: dir * el.clientWidth * 0.85, behavior: 'smooth' });
  };

  return (
      <div className="group/row relative">
        <div
          ref={scroller}
          onScroll={update}
          className={cn('flex overflow-x-auto no-scrollbar snap-x snap-mandatory', className ?? 'gap-2 sm:gap-2.5 scroll-px-4 sm:scroll-px-8 lg:scroll-px-12 px-4 sm:px-8 lg:px-12 py-3')}
        >
          {children}
        </div>
        {!edges.start && (
          <RowArrow side="left" visible={showArrows} onClick={() => scrollBy(-1)} />
        )}
        {!edges.end && <RowArrow side="right" visible={showArrows} onClick={() => scrollBy(1)} />}
      </div>
  );
}

function RowArrow({ side, onClick, visible }: { side: 'left' | 'right'; onClick: () => void; visible: boolean }) {
  return (
    <button
      type="button"
      aria-label={side === 'left' ? '向左滚动' : '向右滚动'}
      onClick={onClick}
      className={cn(
        'absolute top-1/2 -translate-y-1/2 w-10 lg:w-12 items-center justify-center z-10',
        visible ? 'flex' : 'hidden sm:flex opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 transition-opacity',
        'text-white',
        side === 'left' ? 'left-1' : 'right-1'
      )}
    >
      <span className="glass glass-clear grid place-items-center w-10 h-10 rounded-full hover:scale-110 transition-transform">
        <Icon name={side === 'left' ? 'chevronLeft' : 'chevronRight'} className="w-5 h-5" />
      </span>
    </button>
  );
}

function RowSkeleton({ feature = false }: { feature?: boolean }) {
  return (
    <>
      {Array.from({ length: feature ? 5 : 9 }).map((_, i) => (
        <div
          key={i}
          className={cn(
            'rounded-[10px] bg-chip animate-pulse',
            feature ? 'shrink-0 w-[56%] sm:w-[34%] md:w-[29%] lg:w-[23%] xl:w-[19%] 2xl:w-[16%] aspect-[5/6] rounded-[18px]' : cn(POSTER_W, 'aspect-[2/3]')
          )}
        />
      ))}
    </>
  );
}

/** 懒加载行：进入视口才请求，失败或为空时整行隐藏 */
function LazyRow({ minHeight = 260, children }: { minHeight?: number; children: (visible: boolean) => ReactNode }) {
  const { ref, inView } = useInView<HTMLDivElement>(true, 0);
  return (
    <div ref={ref} style={inView ? undefined : { minHeight }}>
      {children(inView)}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 具体行                                                              */
/* ------------------------------------------------------------------ */

export function DoubanRow({
  title,
  type,
  tag,
  ranked,
  feature,
  href,
  onOpen,
}: {
  title: string;
  type: 'movie' | 'tv';
  tag: string;
  ranked?: boolean;
  feature?: boolean;
  href?: string;
  onOpen: (item: DoubanItem) => void;
}) {
  return (
    <LazyRow minHeight={feature ? 420 : 260}>
      {(visible) => (
        <DoubanRowBody
          visible={visible}
          title={title}
          type={type}
          tag={tag}
          ranked={ranked}
          feature={feature}
          href={href}
          onOpen={onOpen}
        />
      )}
    </LazyRow>
  );
}

function DoubanRowBody({
  visible,
  title,
  type,
  tag,
  ranked,
  feature,
  href,
  onOpen,
}: {
  visible: boolean;
  title: string;
  type: 'movie' | 'tv';
  tag: string;
  ranked?: boolean;
  feature?: boolean;
  href?: string;
  onOpen: (item: DoubanItem) => void;
}) {
  const q = useDoubanList(type, tag, visible);
  return <ItemsRow title={title} href={href} query={q} ranked={ranked} feature={feature} featureLabel={type === 'tv' ? '剧集' : '电影'} onOpen={onOpen} />;
}

export function HotListRow({
  title,
  id,
  ranked,
  onOpen,
}: {
  title: string;
  id: string;
  ranked?: boolean;
  onOpen: (item: DoubanItem) => void;
}) {
  return (
    <LazyRow>
      {(visible) => <HotListRowBody visible={visible} title={title} id={id} ranked={ranked} onOpen={onOpen} />}
    </LazyRow>
  );
}

function HotListRowBody({
  visible,
  title,
  id,
  ranked,
  onOpen,
}: {
  visible: boolean;
  title: string;
  id: string;
  ranked?: boolean;
  onOpen: (item: DoubanItem) => void;
}) {
  const q = useHotList(id, visible);
  return <ItemsRow title={title} query={q} ranked={ranked} onOpen={onOpen} />;
}

export function BangumiTodayRow({ onOpen }: { onOpen: (item: DoubanItem) => void }) {
  return <LazyRow>{(visible) => <BangumiBody visible={visible} onOpen={onOpen} />}</LazyRow>;
}

function BangumiBody({ visible, onOpen }: { visible: boolean; onOpen: (item: DoubanItem) => void }) {
  const q = useQuery({
    queryKey: ['bangumi-calendar'],
    queryFn: ({ signal }) => api.bangumiCalendar(signal),
    enabled: visible,
    staleTime: 30 * 60_000,
  });
  const today = ((new Date().getDay() + 6) % 7) + 1;
  const items = q.data?.days.find((d) => d.weekday === today)?.items;
  return (
    <ItemsRow
      title="今日新番放送"
      query={{ data: items, isLoading: q.isLoading || (!q.data && !q.isError), isError: q.isError }}
      onOpen={onOpen}
    />
  );
}

function ItemsRow({
  title,
  href,
  query,
  ranked,
  feature,
  featureLabel = '',
  onOpen,
}: {
  title: string;
  href?: string;
  query: { data?: DoubanItem[]; isLoading: boolean; isError: boolean };
  ranked?: boolean;
  feature?: boolean;
  featureLabel?: string;
  onOpen: (item: DoubanItem) => void;
}) {
  if (query.isError) return null;
  if (!query.isLoading && (!query.data || query.data.length === 0)) return null;
  return (
    <Row title={title} href={href}>
      {query.isLoading || !query.data ? (
        <RowSkeleton feature={feature} />
      ) : feature ? (
        query.data.map((item) => <FeatureCard key={item.id} item={item} label={featureLabel} onOpen={onOpen} />)
      ) : (
        query.data.map((item, i) => (
          <PosterCard key={item.id} item={item} rank={ranked ? i + 1 : undefined} onOpen={onOpen} className={POSTER_W} />
        ))
      )}
    </Row>
  );
}

/* ------------------------------------------------------------------ */
/* 分类磁贴：用该分类第一部作品的剧照做封面                              */
/* ------------------------------------------------------------------ */

type Category = { label: string; sub: string; type: 'movie' | 'tv'; tag: string; tint: string };

export const MOVIE_CATEGORIES: Category[] = [
  { label: '豆瓣高分', sub: 'Top Rated', type: 'movie', tag: '豆瓣高分', tint: 'from-amber-500/40' },
  { label: '经典', sub: 'Classics', type: 'movie', tag: '经典', tint: 'from-yellow-700/40' },
  { label: '冷门佳片', sub: 'Hidden Gems', type: 'movie', tag: '冷门佳片', tint: 'from-indigo-500/40' },
  { label: '动画', sub: 'Animation', type: 'movie', tag: '动画', tint: 'from-emerald-500/40' },
  { label: '华语', sub: 'Chinese', type: 'movie', tag: '华语', tint: 'from-red-600/40' },
  { label: '欧美', sub: 'Hollywood', type: 'movie', tag: '欧美', tint: 'from-blue-600/40' },
  { label: '韩国', sub: 'Korean', type: 'movie', tag: '韩国', tint: 'from-pink-500/40' },
  { label: '日本', sub: 'Japanese', type: 'movie', tag: '日本', tint: 'from-rose-500/40' },
];

export const TV_CATEGORIES: Category[] = [
  { label: '美剧', sub: 'US', type: 'tv', tag: '美剧', tint: 'from-violet-600/40' },
  { label: '英剧', sub: 'UK', type: 'tv', tag: '英剧', tint: 'from-sky-600/40' },
  { label: '韩剧', sub: 'K-Drama', type: 'tv', tag: '韩剧', tint: 'from-pink-500/40' },
  { label: '日剧', sub: 'J-Drama', type: 'tv', tag: '日剧', tint: 'from-red-500/40' },
  { label: '国产剧', sub: 'C-Drama', type: 'tv', tag: '国产剧', tint: 'from-orange-500/40' },
  { label: '港剧', sub: 'HK', type: 'tv', tag: '港剧', tint: 'from-teal-500/40' },
  { label: '日本动画', sub: 'Anime', type: 'tv', tag: '日本动画', tint: 'from-cyan-500/40' },
  { label: '综艺', sub: 'Variety', type: 'tv', tag: '综艺', tint: 'from-fuchsia-500/40' },
  { label: '纪录片', sub: 'Docs', type: 'tv', tag: '纪录片', tint: 'from-lime-600/40' },
];

export function CategoryRow({ title, categories, showShortDrama = false }: { title: string; categories: Category[]; showShortDrama?: boolean }) {
  return (
    <LazyRow minHeight={170}>
      {(visible) => (
        <Row title={title}>
          {showShortDrama && (
            <Link href={shortDramaCategoryUrl('hongguo')} className="poster-lift relative aspect-[16/10] w-[46%] shrink-0 snap-start overflow-hidden rounded-[14px] bg-gradient-to-br from-amber-600 via-orange-900 to-zinc-950 text-white focus-visible:ring-[3px] focus-visible:ring-content sm:w-[30%] md:w-[23%] lg:w-[19%] xl:w-[16%]">
              <Icon name="play" className="absolute right-3 top-3 size-7 text-white/85" />
              <span className="absolute bottom-2.5 left-3 font-bold">{SHORT_DRAMA_CATEGORIES.hongguo.title}</span>
              <div className="glass-rim absolute inset-0 rounded-[inherit]" />
            </Link>
          )}
          {categories.map((c) => (
            <CategoryTile key={c.label} c={c} visible={visible} />
          ))}
        </Row>
      )}
    </LazyRow>
  );
}

function CategoryTile({ c, visible }: { c: Category; visible: boolean }) {
  const list = useDoubanList(c.type, c.tag, visible && c.type !== 'movie');
  const first = list.data?.[0];
  // 只读缓存里已有的剧照（Hero / 预览拉过的），不为磁贴单独请求，避免触发豆瓣限流
  const cached = useQueryClient().getQueryData<DoubanAbstract>(['douban-abstract', first?.id ?? '']);
  const still = cached?.stills?.[0];
  const movieIndex = c.type === 'movie' ? MOVIE_CATEGORIES.findIndex((category) => category.tag === c.tag) : -1;
  return (
    <Link
      href={`/?browse=${c.type}&tag=${encodeURIComponent(c.tag)}`}
      className="group/card shrink-0 snap-start w-[46%] sm:w-[30%] md:w-[23%] lg:w-[19%] xl:w-[16%] 2xl:w-[14%] focus-visible:outline-none"
    >
      <div className="poster-lift relative aspect-[16/10] rounded-[14px] overflow-hidden bg-chip group-focus-visible/card:ring-[3px] group-focus-visible/card:ring-content">
        {movieIndex >= 0 ? (
          <div aria-hidden className="absolute inset-0 overflow-hidden transition-transform duration-500 group-hover/card:scale-105"><div className="absolute left-0 top-1/2 w-full aspect-square -translate-y-1/2" style={{ backgroundImage: "url('/images/movie-category-art.png')", backgroundSize: '400% 200%', backgroundPosition: `${(movieIndex % 4) * 100 / 3}% ${Math.floor(movieIndex / 4) * 100}%` }} /></div>
        ) : still ? (
          <Cover url={still} alt="" className="absolute inset-0 w-full h-full object-cover" />
        ) : first ? (
          <Cover url={first.cover} alt="" large className="absolute inset-0 w-full h-full object-cover object-[center_30%]" />
        ) : null}
        <div className={cn('absolute inset-0 bg-gradient-to-tr via-transparent to-transparent', c.tint)} />
        <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/10 to-transparent" />
        <div className="glass-rim absolute inset-0 rounded-[inherit]" />
        <span className="absolute right-2.5 top-2 text-[10px] font-bold uppercase tracking-widest text-white/60">{c.sub}</span>
        <span className="absolute left-3 bottom-2.5 text-white text-[16px] font-bold [text-shadow:0_1px_8px_rgba(0,0,0,.5)]">
          {c.label}
        </span>
        <div className="poster-sheen absolute inset-0" />
      </div>
    </Link>
  );
}
