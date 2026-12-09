'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/client-api';
// 播放器（artplayer + hls.js）按需加载：拆出独立 chunk，不占首屏 First Load JS
const PlayerShell = dynamic(() => import('@/components/player-shell').then((m) => m.PlayerShell), {
  ssr: false,
  loading: () => (
    <div className="w-full h-full flex items-center justify-center">
      <Spinner size="lg" />
    </div>
  ),
});
import { EmptyState, LoadingState, Spinner } from '@/components/states';
import { HONGGUO_SOURCE_KEY } from '@/lib/short-drama';
import { SwitchSourceModal } from '@/components/switch-source';
import { SkipMarkPanel } from '@/components/skip-mark-panel';
import { skipMarkKey, validateSegment, type SkipSegment } from '@/lib/skip-marks';
import type { PlayerSkipApi } from '@/components/player-shell';
import { useToast } from '@/components/toast';
import { enqueueDownload } from '@/components/download-manager';
import { Icon } from '@/components/icon';
import { useAuth } from '@/components/auth';
import { resolveSource, useAppStore, isSourceDisabled, isInDisabledSubscription, readQuality } from '@/lib/store';
import type { SourceConfig, VideoDetail } from '@/lib/types';
import { qualityKey } from '@/lib/quality';
import {
  clearProgress,
  progressKeyOf,
  saveProgress,
  updateHistoryProgress,
  addSearchHistory,
  upsertHistory,
  db,
} from '@/lib/db';
import { buildWatchUrl, cn, isPlayableVodSource } from '@/lib/utils';

/**
 * 播放页（唯一入口，替代旧版 watch.html → player.html 跳转链）。
 * 状态全部由 URL 驱动：/watch?source=xx&id=..&index=..&title=..
 * 集数列表由服务端详情接口获取；进度与历史走 IndexedDB。
 */
export default function WatchPage() {
  return (
    <Suspense>
      <WatchEntry />
    </Suspense>
  );
}

function WatchEntry() {
  const params = useSearchParams();
  return params.get('auto') === '1' ? <AutoResolve /> : <WatchContent />;
}

function AutoResolve() {
  const params = useSearchParams();
  const router = useRouter();
  const { verified } = useAuth();
  const selectedKeys = useAppStore((state) => state.selectedKeys);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const manualSourceRef = useRef(false);
  const [hydrated, setHydrated] = useState(useAppStore.persist.hasHydrated());
  useEffect(() => {
    const unsubscribe = useAppStore.persist.onFinishHydration(() => setHydrated(true));
    if (useAppStore.persist.hasHydrated()) setHydrated(true);
    return unsubscribe;
  }, []);
  const title = params.get('title') || '';
  const episodeName = params.get('episodeName') || '';
  const episodeNumber = Number(params.get('episodeNumber')) || 0;
  const index = Math.max(0, parseInt(params.get('index') || '0', 10) || 0);
  const sourceKey = params.get('source') || '';
  const vodId = params.get('id') || '';
  const sourceUrl = params.get('sourceUrl') || '';
  const detailUrl = params.get('detail') || '';
  const normalize = (value: string) => value.normalize('NFKC').replace(/\s+/g, '').toLocaleLowerCase().replace(/第([一二三四五六七八九十]+)季/g, (_, n: string) => { const d: Record<string, number> = {一:1,二:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9}; const p=n.split('十'); return `第${p.length===2?(d[p[0]]||1)*10+(d[p[1]]||0):d[n]}季`; });
  const query = useQuery({
    queryKey: ['auto-play', title, episodeName, episodeNumber, index, sourceKey, vodId, sourceUrl, detailUrl, selectedKeys],
    enabled: !!verified && hydrated,
    retry: false, staleTime: 0,
    queryFn: async ({ signal }) => {
      if (!title) throw new Error('缺少影片名称');
      const state = useAppStore.getState();
      const sources = [...new Set(state.selectedKeys)].map((key) => resolveSource(state, key)).filter((source): source is SourceConfig => !!source && isPlayableVodSource(source) && !isSourceDisabled(state, source.key) && !isInDisabledSubscription(state, source.key));
      const hinted = sourceKey && vodId ? resolveSource(state, sourceKey, { url: sourceUrl || undefined, detail: detailUrl || undefined }) : undefined;
      if (hinted && isPlayableVodSource(hinted) && !isSourceDisabled(state, hinted.key) && !isInDisabledSubscription(state, hinted.key) && !sources.some((source) => source.key === hinted.key)) sources.push(hinted);
      if (!sources.length) throw new Error(state.builtinVodOnly ? '内置片源暂不可用，请稍后重试' : '请先在设置中添加并启用点播源');
      const result = await api.search(title, sources, state.yellowFilter, { signal }).catch((error) => { if (signal.aborted || !hinted) throw error; return { list: [] }; });
      const candidates: { source: SourceConfig; id: string }[] = result.list.filter((item) => normalize(item.name) === normalize(title) || (/第1季$/.test(normalize(title)) && normalize(item.name) === normalize(title).replace(/第1季$/, ''))).flatMap((item) => { const source = sources.find((entry) => entry.key === item.sourceKey); return source ? [{ source, id: item.vodId }] : []; });
      if (hinted && vodId && sources.some((source) => source.key === hinted.key)) candidates.push({ source: hinted, id: vodId });
      const unique = candidates.filter((candidate, i) => candidates.findIndex((other) => other.source.key === candidate.source.key && other.id === candidate.id) === i);
      const probes = await Promise.all(unique.map(async (candidate) => {
        const probe = await api.detailSpeed(candidate.id, candidate.source, signal);
        if (!probe.ok || !probe.detail) return null;
        const numberedIndex = episodeNumber ? probe.detail.episodeNames?.findIndex((name) => new RegExp(`^第0*${episodeNumber}[集期](?:上|$)`).test(name.trim())) ?? -1 : -1;
        const namedIndex = episodeNumber ? numberedIndex : episodeName ? probe.detail.episodeNames?.findIndex((name) => normalize(name) === normalize(episodeName)) ?? -1 : index;
        return namedIndex >= 0 && probe.detail.episodes[namedIndex] ? { ...candidate, index: namedIndex, ms: probe.ms } : null;
      }));
      const available = probes.filter((entry): entry is NonNullable<typeof entry> => entry !== null);
      if (!available.length) throw new Error('没有找到这一集的播放资源');
      const heights = new Map<string, number>();
      for (const entry of available) { const height = readQuality(entry.source.key, entry.id)?.height; if (height) heights.set(`${entry.source.key}:${entry.id}`, height); }
      const missing = available.filter((entry) => !heights.has(`${entry.source.key}:${entry.id}`));
      try {
        for (let i = 0; i < missing.length; i += 50) {
          await api.qualityProbeStream(missing.slice(i, i + 50).map((entry) => ({ source: entry.source, id: entry.id })), (result) => { if (result.height) heights.set(`${result.sourceKey}:${result.vodId}`, result.height); }, signal);
        }
      } catch (error) { if (signal.aborted) throw error; }
      const best = available.sort((a, b) => (heights.get(`${b.source.key}:${b.id}`) ?? 0) - (heights.get(`${a.source.key}:${a.id}`) ?? 0) || a.ms - b.ms)[0];
      return buildWatchUrl({ sourceKey: best.source.key, vodId: best.id, index: best.index, title, sourceUrl: best.source.url, detail: best.source.detail });
    },
  });
  useEffect(() => {
    if (!query.data || manualSourceRef.current) return;
    void addSearchHistory(title).catch(() => {});
    router.replace(query.data);
  }, [query.data, router, title]);
  return <main className="min-h-screen bg-black text-white flex flex-col items-center justify-center px-6"><button className="btn-icon-glass absolute left-4 top-4" aria-label="返回" onClick={() => { if (window.history.length > 1) router.back(); else router.push('/'); }}><Icon name="chevronLeft" className="w-5 h-5" /></button>{query.isError ? <><p role="alert" className="text-center">{query.error instanceof Error ? query.error.message : '查找播放资源失败'}</p><button className="btn-ghost mt-4" onClick={() => void query.refetch()}>重试</button></> : <><Spinner size="lg" /><p role="status" className="mt-4 text-white/70">正在查找播放资源…</p></>}
    {title && verified && <button type="button" className="btn-ghost mt-4" onClick={() => { manualSourceRef.current = true; setSourcesOpen(true); }}>选择播放源</button>}
    {sourcesOpen && <SwitchSourceModal currentTitle={title} currentSourceKey={sourceKey} currentVodId={vodId}
      currentIndex={episodeNumber ? episodeNumber - 1 : index} currentEpisodeName={episodeName || undefined}
      onClose={() => { setSourcesOpen(false); manualSourceRef.current = false; }} />}
  </main>;
}

function WatchContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const store = useAppStore();
  const { verified } = useAuth();
  const { toast } = useToast();

  const sourceKey = searchParams.get('source') || '';
  const vodId = searchParams.get('id') || '';
  const directUrl = searchParams.get('url') || '';
  const titleParam = searchParams.get('title') || '';
  const indexParam = parseInt(searchParams.get('index') || '0', 10) || 0;

  const [reversed, setReversed] = useState(false);
  const [episodeHost, setEpisodeHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!episodeHost) return;
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setEpisodeHost(null); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [episodeHost]);
  const [optionsHost, setOptionsHost] = useState<HTMLElement | null>(null);
  const [switchReason, setSwitchReason] = useState<string | null>(null);
  const openSwitchSource = useCallback((reason = '') => {
    setEpisodeHost(null);
    setOptionsHost(null);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    setSwitchReason(reason);
  }, []);
  const [skipPanelOpen, setSkipPanelOpen] = useState(false);
  // 播放器对外暴露的精确时间读取接口（「记录当前」用），随播放器卸载置空
  const playerApiRef = useRef<PlayerSkipApi | null>(null);
  useEffect(() => {
    if (!optionsHost) return;
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setOptionsHost(null); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [optionsHost]);

  const source = resolveSource(store, sourceKey, {
    url: searchParams.get('sourceUrl') || undefined,
    detail: searchParams.get('detail') || undefined,
  });

  // 详情查询：无 id（纯直连链接分享）时跳过
  const isHongguo = sourceKey === HONGGUO_SOURCE_KEY;
  const detailQuery = useQuery({
    queryKey: ['detail', sourceKey, vodId, source?.url],
    queryFn: async ({ signal }): Promise<VideoDetail> => {
      if (!isHongguo) return api.detail(vodId, source!, signal);
      const response = await fetch('/api/hongguo?' + new URLSearchParams({ id: vodId }), { signal });
      if (!response.ok) throw new Error('红果短剧详情暂时无法加载');
      return response.json();
    },
    enabled: Boolean((source || isHongguo) && vodId && verified),
    staleTime: 5 * 60_000,
  });

  const episodes = useMemo(() => detailQuery.data?.episodes ?? [], [detailQuery.data]);
  const totalEpisodes = detailQuery.data?.totalEpisodes;
  const videoTitle = titleParam || detailQuery.data?.videoInfo?.title || '未知视频';

  // 当前播放地址：优先取剧集列表中的当前集，其次直连 URL 参数
  const currentUrl = useMemo(() => {
    if (episodes.length > 0) {
      const idx = Math.min(Math.max(indexParam, 0), episodes.length - 1);
      return episodes[idx] || (isHongguo ? '' : directUrl);
    }
    return directUrl;
  }, [episodes, indexParam, directUrl, isHongguo]);

  const missingPlaybackReason = !currentUrl && (detailQuery.isError || detailQuery.isSuccess)
    ? (detailQuery.isError ? '当前资源加载失败' : isHongguo ? '红果官网暂无可播放的公开分集' : '当前资源没有可用播放地址')
    : '';
  useEffect(() => {
    if (verified && missingPlaybackReason && !isHongguo) openSwitchSource(missingPlaybackReason);
  }, [verified, sourceKey, vodId, missingPlaybackReason, isHongguo, openSwitchSource]);

  const currentIndex = useMemo(() => {
    if (episodes.length > 0) return Math.min(Math.max(indexParam, 0), episodes.length - 1);
    return indexParam;
  }, [episodes, indexParam]);

  // 跳过片段按剧名记忆：换集不变，换源到同名资源也能命中。
  // 标题缺失（直连链接）时退回 source:vodId，至少保证本源本片可用。
  const skipMarkFallback = `${sourceKey}:${vodId || currentUrl}`;
  const markKey = useMemo(
    () => skipMarkKey(videoTitle, skipMarkFallback),
    [videoTitle, skipMarkFallback]
  );
  const skipMark = store.skipMarks[markKey];
  const markedCount = skipMark?.segments.length ?? 0;

  // 中段两步态的起点：页面层持有，面板按钮与 Shift+S/E 共用同一份状态
  const [pendingStart, setPendingStart] = useState<number | null>(null);
  // 换集清空中段两步态：起点属于上一集，不能和新集的位置拼成区间
  useEffect(() => setPendingStart(null), [sourceKey, vodId, currentIndex]);

  const goEpisode = useCallback(
    (index: number) => {
      if (index < 0 || index >= episodes.length) return;
      setEpisodeHost(null);
      setOptionsHost(null);
      const sp = new URLSearchParams(searchParams.toString());
      sp.set('index', String(index));
      sp.set('url', episodes[index] || directUrl);
      sp.delete('position');
      router.replace(`/watch?${sp.toString()}`, { scroll: false });
    },
    [router, searchParams, episodes, directUrl]
  );

  // 进度恢复优先级：URL position 参数 > IndexedDB 记录
  const getRestorePosition = useCallback(async () => {
    const urlPos = searchParams.get('position');
    if (urlPos !== null && /^\d{1,7}$/.test(urlPos)) return Number(urlPos);
    if (!vodId) return 0;
    const entry = await db.progress.get(progressKeyOf(sourceKey, vodId, currentIndex));
    return entry?.position ?? 0;
  }, [searchParams, sourceKey, vodId, currentIndex]);

  // 写入观看历史（进入页面即记录，进度后续增量更新）
  useEffect(() => {
    if (!verified || !sourceKey || !currentUrl) return;
    const timer = setTimeout(() => {
      upsertHistory({
        sourceKey,
        sourceUrl: source?.url,
        vodId: vodId || currentUrl,
        title: videoTitle,
        pic: detailQuery.data?.videoInfo?.cover,
        episodeIndex: currentIndex,
        totalEpisodes: episodes.length,
        playbackPosition: 0,
        duration: 0,
        timestamp: Date.now(),
      }).catch(() => {});
    }, 2000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [verified, sourceKey, vodId, currentIndex, videoTitle, currentUrl]);

  // 播放中与暂停时的进度落盘逻辑一致，共用同一回调
  const handleProgress = useCallback(
    (position: number, duration: number) => {
      if (vodId) {
        saveProgress(sourceKey, vodId, currentIndex, position, duration).catch(() => {});
        updateHistoryProgress(sourceKey, vodId || currentUrl, position, duration).catch(() => {});
      }
    },
    [sourceKey, vodId, currentIndex, currentUrl]
  );

  // 自动连播的 800ms 延迟切集要在卸载时取消，避免离开页面后跳转
  const autoNextTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (autoNextTimer.current) clearTimeout(autoNextTimer.current);
  }, []);

  const handleEnded = useCallback(() => {
    if (vodId) clearProgress(sourceKey, vodId, currentIndex).catch(() => {});
    if (store.autoplayNext && episodes[currentIndex + 1]) {
      autoNextTimer.current = setTimeout(() => goEpisode(currentIndex + 1), 800);
    }
  }, [store.autoplayNext, currentIndex, episodes, goEpisode, sourceKey, vodId]);

  // 快捷键（Shift+I/O/S/E）记录片段：校验后写入
  const handleRecordSegment = useCallback(
    (segment: SkipSegment) => {
      const duration = playerApiRef.current?.getDuration() ?? 0;
      const existing = useAppStore.getState().skipMarks[markKey]?.segments ?? [];
      const error = validateSegment(segment, duration, existing);
      if (error) {
        toast(error, 'error');
        return;
      }
      useAppStore.getState().setSkipMark(markKey, [...existing, segment]);
      const label =
        segment.type === 'opening' ? '片头结束' : segment.type === 'ending' ? '片尾开始' : '中段片段';
      // 中段命中时的表现取决于全局「自动跳过片段」，记完就说清楚，避免"标了却没反应"
      const hint =
        segment.type === 'middle'
          ? useAppStore.getState().autoSkipSegments
            ? '，命中时将自动跳过'
            : '，命中时显示跳过按钮'
          : '';
      toast(`已记录${label}${hint}`, 'success');
    },
    [markKey, toast]
  );

  // Alt+←/→ 集数切换快捷键
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!e.altKey) return;
      if (e.key === 'ArrowLeft' && currentIndex > 0 && episodes[currentIndex - 1]) {
        e.preventDefault();
        goEpisode(currentIndex - 1);
      } else if (e.key === 'ArrowRight' && Boolean(episodes[currentIndex + 1])) {
        e.preventDefault();
        goEpisode(currentIndex + 1);
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [currentIndex, episodes, goEpisode]);

  const redOfficialLink = isHongguo && /^\d{1,30}$/.test(vodId) ? `https://hongguoduanju.com/player/${vodId}` : undefined;
  const orderedEpisodes = reversed ? [...episodes].map((_, i) => episodes.length - 1 - i) : episodes.map((_, i) => i);

  if (!verified) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <p className="text-faint text-sm">等待访问验证...</p>
      </div>
    );
  }

  if (!source && !isHongguo) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4">
        <div className="text-center max-w-md">
          <h1 className="text-content font-medium mb-2">点播源不存在</h1>
          <p className="text-sm text-muted mb-4">
            {store.builtinVodOnly ? '此播放记录关联的片源已变更，请返回首页重新搜索影片。' : `该视频来自点播源「${sourceKey}」，请在设置中重新添加后重试。`}
          </p>
          <Link href="/" className="btn-primary">返回首页</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="watch-cinema dark fixed inset-0 overflow-hidden bg-black text-white">
      <header className="pointer-events-none absolute inset-x-0 top-0 z-[105] h-16">
        <h1 className="sr-only">{videoTitle}</h1>
        <div className="pointer-events-auto absolute left-3 top-3"><BackButton /></div>
        <button type="button" aria-label="切换播放源" title="切换播放源"
          className="watch-source-switch pointer-events-auto glass glass-clear glass-dark absolute top-3 grid size-11 place-items-center rounded-full text-white hover:brightness-125"
          onClick={() => openSwitchSource()}>
          <Icon name="server" className="size-5" />
        </button>
      </header>
      <main className="relative h-full w-full">
              {redOfficialLink && (
                <a className="btn-ghost btn-sm absolute bottom-24 right-4 z-10" href={redOfficialLink} target="_blank" rel="noopener noreferrer">{totalEpisodes && totalEpisodes > episodes.length ? `红果官网 · 共 ${totalEpisodes} 集` : '红果官网'}</a>
              )}
              {currentUrl ? (
                <PlayerShell
                  url={currentUrl}
                  title={videoTitle}
                  adFilter={store.adFilter}
                  autoplayNext={store.autoplayNext}
                  skipMark={skipMark}
                  autoSkipSegments={store.autoSkipSegments}
                  volumeBoost={store.volumeBoost}
                  miniProgressBar={store.miniProgressBar}
                  pendingStart={pendingStart}
                  onPendingStart={setPendingStart}
                  onOpenEpisodes={setEpisodeHost}
                  onOpenOptions={setOptionsHost}
                  onPlayerApi={(api) => { playerApiRef.current = api; }}
                  onRecordSegment={handleRecordSegment}
                  episodeKey={`${sourceKey}:${vodId}:${currentIndex}`}
                  nextUrl={currentIndex + 1 < episodes.length ? episodes[currentIndex + 1] : undefined}
                  nextEpisodeKey={currentIndex + 1 < episodes.length ? `${sourceKey}:${vodId}:${currentIndex + 1}` : undefined}
                  getRestorePosition={getRestorePosition}
                  onTimeUpdate={handleProgress}
                  onPause={handleProgress}
                  onEnded={handleEnded}
                  onRequestSwitchSource={openSwitchSource}
                  hasPrevEpisode={currentIndex > 0 && Boolean(episodes[currentIndex - 1])}
                  hasNextEpisode={Boolean(episodes[currentIndex + 1])}
                  onPrevEpisode={() => goEpisode(currentIndex - 1)}
                  onNextEpisode={() => goEpisode(currentIndex + 1)}
                  onQuality={(height) => {
                    // 播放实测是最权威的画质来源，回写后搜索列表里该「源 + 影片」直接显示
                    if (!sourceKey || !vodId) return;
                    useAppStore.getState().setQuality({
                      [qualityKey(sourceKey, vodId)]: { height, from: 'play', timestamp: Date.now() },
                    });
                  }}
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center">
                  {detailQuery.isLoading ? (
                    <Spinner size="lg" />
                  ) : (
                    <div className="flex flex-col items-center gap-3">
                      <p className="text-faint text-sm">{missingPlaybackReason || '无可用播放地址'}</p>
                      <button type="button" className="btn-primary btn-sm" onClick={() => openSwitchSource(missingPlaybackReason)}>
                        切换资源
                      </button>
                    </div>
                  )}
                </div>
              )}
      </main>
      {optionsHost && createPortal(
        <div className="absolute inset-0 z-[103] flex items-end justify-center bg-black/45 px-4 pb-24 sm:pb-32" onClick={() => setOptionsHost(null)}>
          <section role="dialog" aria-modal="true" aria-label="播放选项" className="glass glass-dark max-h-[70vh] w-full max-w-lg space-y-4 overflow-auto rounded-3xl p-5" onClick={event => event.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">播放选项</h2>
              <button autoFocus type="button" className="btn-ghost btn-sm" onClick={() => setOptionsHost(null)}>关闭</button>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-ghost btn-sm" onClick={() => enqueueDownload({
                url: currentUrl, title: episodes.length > 1 ? `${videoTitle} 第${currentIndex + 1}集` : videoTitle, format: 'MP4',
              })}>下载本集</button>
              <button type="button" className="btn-ghost btn-sm" onClick={() => {
                setOptionsHost(null);
                if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
                setSkipPanelOpen(true);
              }}>跳过标记{markedCount > 0 ? ` (${markedCount})` : ''}</button>
            </div>
            <label className="flex items-center gap-2 text-sm text-white/80">
              <input type="checkbox" checked={store.autoplayNext} onChange={event => store.updateSettings({ autoplayNext: event.target.checked })} />
              自动连播
            </label>
          </section>
        </div>, optionsHost,
      )}
            <SkipMarkPanel
              open={skipPanelOpen}
              onClose={() => setSkipPanelOpen(false)}
              markKey={markKey}
              pendingStart={pendingStart}
              onPendingStart={setPendingStart}
              getPlayerClock={() => {
                const api = playerApiRef.current;
                if (!api) return null;
                return {
                  currentTime: api.getCurrentTime(),
                  duration: api.getDuration(),
                  seek: (s) => api.seek(s),
                  pause: () => api.pause(),
                  isPaused: () => api.isPaused(),
                };
              }}
            />
      {episodeHost && createPortal(<div className="absolute inset-0 z-[103] bg-black/30" role="dialog" aria-modal="true" aria-label="选集" onClick={() => setEpisodeHost(null)}><aside className="watch-episode-panel glass glass-thick glass-dark absolute flex flex-col overflow-hidden p-4" onClick={event => event.stopPropagation()}>
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <h2 className="text-sm font-semibold text-content">
                剧集列表{episodes.length > 0 && `（${episodes.length}）`}
              </h2>
              {/* 排列开关紧贴它所作用的列表：放在这里才看得出它管的是这一栏的顺序 */}
              {episodes.length > 1 && (
                <button
                  className="btn-ghost btn-sm shrink-0"
                  onClick={() => setReversed((v) => !v)}
                  aria-label={reversed ? '切换为正序排列' : '切换为倒序排列'}
                  title="调整剧集列表的排列顺序"
                >
                  <Icon
                    name="arrowDown"
                    className={cn('w-3.5 h-3.5 transition-transform', reversed && 'rotate-180')}
                  />
                  {reversed ? '正序排列' : '倒序排列'}
                </button>
              )}
            </div>
            <button autoFocus type="button" className="btn-ghost btn-sm mb-3" onClick={() => setEpisodeHost(null)}>关闭选集</button>
            {episodes.length === 0 ? (
              detailQuery.isLoading ? (
                <LoadingState />
              ) : (
                <EmptyState variant="plain" title={detailQuery.isError ? '获取剧集失败' : '暂无剧集信息'} />
              )
            ) : (
              <div className="min-h-0 space-y-1 overflow-y-auto overscroll-contain scrollbar-thin p-0.5">
                {orderedEpisodes.map((realIndex) => {
                  const official = isHongguo && !episodes[realIndex] ? detailQuery.data?.episodeSiteLinks?.[realIndex] : undefined;
                  return official ? (
                    <a key={realIndex} className="flex items-center justify-between rounded-xl px-3 py-2.5 text-sm hover:bg-white/10"
                      href={official} target="_blank" rel="noopener noreferrer">
                      <span>{detailQuery.data?.episodeNames?.[realIndex]}</span>
                      <span className="text-faint">在官网观看</span>
                    </a>
                  ) : <EpisodeButton
                    key={realIndex}
                    index={realIndex}
                    name={detailQuery.data?.episodeNames?.[realIndex]}
                    active={realIndex === currentIndex}
                    onClick={() => { goEpisode(realIndex); setEpisodeHost(null); }}
                  />;
                })}
              </div>
            )}
            <p className="hidden md:block text-[10px] text-faint mt-3 leading-relaxed">
              快捷键：空格 播放/暂停 · ←/→ 快退/快进 5s · ↑/↓ 音量 · F 全屏 · Alt+←/→ 切换集数
            </p>
          </aside></div>, episodeHost)}

      {switchReason !== null && (
        <SwitchSourceModal
          currentTitle={videoTitle}
          currentSourceKey={sourceKey}
          currentVodId={vodId}
          currentIndex={currentIndex}
          currentEpisodeName={detailQuery.data?.episodeNames?.[currentIndex]}
          getCurrentPosition={() => playerApiRef.current?.getCurrentTime()}
          failureReason={switchReason}
          onClose={() => setSwitchReason(null)}
        />
      )}
    </div>
  );
}

/** 集数按钮：激活时自动滚动进可视区（长剧列表） */
function EpisodeButton({ index, name, active, onClick }: { index: number; name?: string; active: boolean; onClick: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const label = name?.trim() || `第 ${index + 1} 集`;

  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  return (
    <button ref={ref} type="button" aria-current={active ? 'true' : undefined}
      className={cn('flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm hover:bg-white/10', active && 'bg-white/15')}
      onClick={onClick}>
      <span aria-hidden="true" className="grid size-4 shrink-0 place-items-center">{active && <Icon name="check" className="size-4" />}</span>
      <span className="truncate" title={label}>{label}</span>
    </button>
  );
}

function BackButton() {
  const router = useRouter();
  return (
    <button
      className="glass glass-clear glass-dark grid place-items-center w-10 h-10 rounded-full text-white hover:brightness-125 transition-all"
      onClick={() => {
        if (window.history.length > 1) router.back();
        else router.push('/');
      }}
      aria-label="关闭播放器并返回"
    >
      <Icon name="close" className="w-5 h-5" />
    </button>
  );
}
