'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { isShortDramaCategory, SHORT_DRAMA_CATEGORIES } from '@/lib/short-drama';
import { useRouter, useSearchParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import { MetadataSearchResults } from '@/components/metadata-search-results';
import { Header } from '@/components/header';
import { HomeHero } from '@/components/home-hero';
import { buildRecommendationDetailUrl } from '@/lib/detail-url';
import { BangumiTodayRow, CategoryRow, DoubanRow, HotListRow, MOVIE_CATEGORIES, TV_CATEGORIES, useDoubanList } from '@/components/home-rows';
import { useAppStore } from '@/lib/store';
import type { DoubanItem } from '@/lib/types';
import { SearchHistoryDropdown, useSearchHistory } from '@/components/search-history';
import { useToast } from '@/components/toast';
import { Icon } from '@/components/icon';

// 首页首屏不需要频道网格和搜索详情，将它们留到用户打开时再加载。
const DoubanView = dynamic(() => import('@/components/douban-section').then((mod) => mod.DoubanView));

export default function HomePage() {
  return (
    <Suspense>
      <HomeContent />
    </Suspense>
  );
}

const HuangguoView = dynamic(() => import('@/components/huangguo-view').then(mod => mod.HuangguoView));
const ShortDramaView = dynamic(() => import('@/components/short-drama-view').then(mod => mod.ShortDramaView));

function HomeContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { toast } = useToast();
  const urlQuery = (searchParams.get('s') || '').trim().slice(0, 100);
  const customAPIs = useAppStore((s) => s.customAPIs);
  const envSources = useAppStore((s) => s.envSources);
  const builtinVodOnly = useAppStore((s) => s.builtinVodOnly);
  const doubanEnabled = useAppStore((s) => s.doubanEnabled);
  const [input, setInput] = useState(urlQuery);
  const inputRef = useRef<HTMLInputElement>(null);

  // URL 驱动搜索：?s= 变化时回填输入框
  useEffect(() => {
    if (urlQuery) setInput(urlQuery);
  }, [urlQuery]);

  // 最近搜索改为搜索框下拉（聚焦展开、按输入过滤），不再常驻首屏
  const searchHistory = useSearchHistory(input);

  const runSearch = (q: string) => {
    const query = q.trim().slice(0, 100);
    if (!query) {
      toast('请输入搜索内容', 'info');
      inputRef.current?.focus();
      return;
    }
    router.push(`/?s=${encodeURIComponent(query)}`, { scroll: false });
    searchHistory.record(query);
  };

  const pickHistory = (text: string) => {
    setInput(text);
    searchHistory.close();
    runSearch(text);
  };

  const browse = searchParams.get('browse');
  const browseType = browse === 'movie' || browse === 'tv' ? browse : null;
  const browseTag = searchParams.get('tag') || '热门';
  const searchMode = Boolean(urlQuery) || searchParams.get('search') === '1' || !doubanEnabled;

  const openPreview = (item: DoubanItem) => router.push(buildRecommendationDetailUrl(item, window.location.pathname + window.location.search));
  const playItem = (item: DoubanItem) => {
    const params = new URLSearchParams({ auto: '1', title: item.title, index: '0' });
    router.push(`/watch?${params}`);
  };

  if (isShortDramaCategory(browse) && !urlQuery) {
    return (
      <div className="min-h-screen flex flex-col">
        <Header />
        <main className="flex-1 w-full max-w-[1680px] mx-auto px-4 sm:px-8 lg:px-12 pt-6 sm:pt-10 pb-10">
          <h1 className="text-[34px] sm:text-5xl font-extrabold tracking-tight text-content mb-5">{SHORT_DRAMA_CATEGORIES[browse].title}</h1>
          {browse === 'huangguo' ? <HuangguoView /> : <ShortDramaView key={browse} category={browse} />}
        </main>
      </div>
    );
  }

  // 首页：Apple TV / Netflix 式 Hero + 横向内容行
  if (!searchMode && !browseType) {
    return (
      <div className="min-h-screen flex flex-col bg-page">
        <Header transparent />
        <h1 className="sr-only">POPMOV</h1>
        <HomeHero onPlay={playItem} onMore={openPreview} />
        <main className="relative z-10 -mt-8 md:-mt-10 flex-1 space-y-3 sm:space-y-5 pb-10">
          {builtinVodOnly === false && customAPIs.length === 0 && envSources.length === 0 && <SetupBanner />}
          <DoubanRow title="今日热门电影" type="movie" tag="热门" ranked href="/?browse=movie" onOpen={openPreview} />
          <DoubanRow title="今日热门剧集" type="tv" tag="热门" ranked href="/?browse=tv" onOpen={openPreview} />
          <CategoryRow title="按分类浏览" categories={MOVIE_CATEGORIES} showShortDrama />
          <CategoryRow title="按地区浏览剧集" categories={TV_CATEGORIES} />
          <DoubanRow title="最新上映" type="movie" tag="最新" href="/?browse=movie&tag=%E6%9C%80%E6%96%B0" onOpen={openPreview} />
          <DoubanRow title="热门新剧" type="tv" tag="美剧" feature href="/?browse=tv&tag=%E7%BE%8E%E5%89%A7" onOpen={openPreview} />
          <DoubanRow title="高分动漫精选" type="tv" tag="日本动画" href="/?browse=tv&tag=%E6%97%A5%E6%9C%AC%E5%8A%A8%E7%94%BB" onOpen={openPreview} />
          <BangumiTodayRow onOpen={openPreview} />
          <DoubanRow title="豆瓣高分电影" type="movie" tag="豆瓣高分" href="/?browse=movie&tag=%E8%B1%86%E7%93%A3%E9%AB%98%E5%88%86" onOpen={openPreview} />
          <DoubanRow title="热播国产剧" type="tv" tag="国产剧" href="/?browse=tv&tag=%E5%9B%BD%E4%BA%A7%E5%89%A7" onOpen={openPreview} />
          <DoubanRow title="韩剧精选" type="tv" tag="韩剧" feature href="/?browse=tv&tag=%E9%9F%A9%E5%89%A7" onOpen={openPreview} />
          <HotListRow title="豆瓣一周口碑" id="douban_movie_weekly" ranked onOpen={openPreview} />
          <HotListRow title="国产剧周榜" id="douban_tv_chinese" ranked onOpen={openPreview} />
          <DoubanRow title="华语电影" type="movie" tag="华语" href="/?browse=movie&tag=%E5%8D%8E%E8%AF%AD" onOpen={openPreview} />
          <DoubanRow title="综艺" type="tv" tag="综艺" href="/?browse=tv&tag=%E7%BB%BC%E8%89%BA" onOpen={openPreview} />
          <DoubanRow title="冷门佳片" type="movie" tag="冷门佳片" href="/?browse=movie&tag=%E5%86%B7%E9%97%A8%E4%BD%B3%E7%89%87" onOpen={openPreview} />
          <DoubanRow title="纪录片" type="tv" tag="纪录片" href="/?browse=tv&tag=%E7%BA%AA%E5%BD%95%E7%89%87" onOpen={openPreview} />
        </main>
      </div>
    );
  }

  // 频道页：电影 / 剧集，标签筛选 + 无限滚动网格
  if (browseType && !searchMode) {
    return (
      <div className="min-h-screen flex flex-col">
        <Header />
        <main className="flex-1 w-full max-w-[1680px] mx-auto px-4 sm:px-8 lg:px-12 pt-6 sm:pt-10 pb-10">
          <h1 className="text-[34px] sm:text-5xl font-extrabold tracking-tight text-content mb-5">
            {browseType === 'movie' ? '电影' : '剧集'}
          </h1>
          <DoubanView key={browseType} fixedType={browseType} initialTag={browseTag} onPick={openPreview} />
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col">
      <Header searchPage />

      <main className="relative flex-1 max-w-[1680px] w-full mx-auto px-4 sm:px-8 lg:px-12 pt-6 sm:pt-10 pb-10">
        <section className="mb-6 sm:mb-8">
          <h1 className="text-[34px] sm:text-5xl font-extrabold tracking-tight text-content mb-5">搜索</h1>
          <div ref={searchHistory.containerRef} className="relative w-full max-w-3xl">
            <form
              className="w-full"
              onSubmit={(e) => {
                e.preventDefault();
                runSearch(input);
              }}
            >
              {/* 搜索输入与浮层使用同一套圆角玻璃材质。 */}
              <div className="glass glass-clear rounded-full flex items-center min-h-[56px] pl-5 pr-1.5 py-1.5 focus-within:ring-2 focus-within:ring-content/20 transition-[box-shadow] duration-200">
                <Icon name="search" className="w-5 h-5 self-center mr-2.5 text-faint shrink-0" />
                <input
                  ref={inputRef}
                  autoFocus={!urlQuery}
                  className="flex-1 min-w-0 pr-2 bg-transparent text-[16px] text-content placeholder:text-faint focus:outline-none"
                  placeholder="电影、剧集、动漫、综艺…"
                  value={input}
                  maxLength={100}
                  onChange={(e) => {
                    setInput(e.target.value);
                    searchHistory.resetActive();
                  }}
                  onFocus={searchHistory.onFocus}
                  onKeyDown={(e) => searchHistory.onKeyDown(e, pickHistory)}
                  role="combobox"
                  aria-label="搜索影片"
                  aria-expanded={searchHistory.visible}
                  aria-controls="home-search-history"
                  aria-autocomplete="list"
                  aria-activedescendant={
                    searchHistory.visible && searchHistory.activeIndex >= 0
                      ? `home-search-history-${searchHistory.activeIndex}`
                      : undefined
                  }
                />
                {input && (
                  <button
                    type="button"
                    className="shrink-0 self-center mr-1 p-1.5 rounded-full text-faint hover:text-content hover:bg-hover transition-colors"
                    onClick={() => {
                      setInput('');
                      searchHistory.resetActive();
                      inputRef.current?.focus();
                    }}
                    aria-label="清空"
                  >
                    <Icon name="close" className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="submit"
                  className="btn glass glass-clear shrink-0 self-stretch px-6 text-content font-semibold hover:brightness-110 active:scale-95"
                >
                  搜索
                </button>
              </div>
            </form>

            {/* 最近搜索浮层不占文档流。 */}
            {searchHistory.visible && (
              <SearchHistoryDropdown
                id="home-search-history"
                matches={searchHistory.matches}
                activeIndex={searchHistory.activeIndex}
                onPick={pickHistory}
                onRemove={searchHistory.remove}
                onClearAll={searchHistory.clearAll}
              />
            )}
          </div>
        </section>

        {!urlQuery && <SearchSuggestions onPick={(t) => { setInput(t); runSearch(t); }} />}

        {urlQuery && <MetadataSearchResults query={urlQuery} onOpen={openPreview} />}
      </main>

    </div>
  );
}
/** 首页玻璃横幅：尚未配置点播源时引导去设置（对应参考图中 Hero 下方的横幅） */
function SetupBanner() {
  return (
    <div className="px-4 sm:px-8 lg:px-12">
      <div className="glass flex items-center gap-3 sm:gap-4 rounded-[22px] px-3.5 py-3 sm:px-5">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icons/icon-192.png" alt="" className="w-10 h-10 rounded-[11px] shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-bold text-content">添加点播源，开始观看</div>
          <div className="text-[12px] text-muted truncate">POPMOV 不内置片源 · 在设置中添加 Apple CMS 采集接口即可搜索播放</div>
        </div>
        <button
          className="btn px-4 py-1.5 text-[13px] font-semibold bg-content text-page hover:opacity-90 shrink-0"
          onClick={() => window.dispatchEvent(new Event('libretv:open-settings'))}
        >
          去设置
        </button>
      </div>
    </div>
  );
}

/** 搜索页空态：热门电影 / 剧集作为「大家都在搜」 */
function SearchSuggestions({ onPick }: { onPick: (title: string) => void }) {
  const movies = useDoubanList('movie', '热门');
  const tv = useDoubanList('tv', '热门');
  const titles = [...(movies.data ?? []).slice(0, 10), ...(tv.data ?? []).slice(0, 10)];
  if (titles.length === 0) return null;
  return (
    <section aria-label="热门搜索" className="max-w-3xl">
      <h2 className="text-xl font-bold text-content mb-3">大家都在搜</h2>
      <ul className="glass rounded-[24px] px-4 sm:px-5 py-1 grid sm:grid-cols-2 gap-x-8">
        {titles.map((item, i) => (
          <li key={item.id + i}>
            <button
              type="button"
              onClick={() => onPick(item.title)}
              className="w-full flex items-center gap-3 py-3 border-b border-white/5 text-left group"
            >
              <Icon name="search" className="w-4 h-4 text-faint shrink-0" />
              <span className="flex-1 truncate text-[15px] text-accent group-hover:underline">{item.title}</span>
              {item.rating && <span className="text-xs text-faint">★ {item.rating}</span>}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
