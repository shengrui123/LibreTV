'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { buildWatchUrl, cn } from '@/lib/utils';
import { playbackPosition } from '@/lib/playback-fallback';
import { scanPlaybackSources, type PlaybackSource } from '@/lib/playback-sources';
import { Icon } from './icon';
import { useFocusTrap } from './use-focus-trap';

const statuses = {
  reachable: '媒体可连接',
  blocked: '媒体读取失败',
  unknown: '可尝试',
  checking: '检测中',
  'no-episode': '缺少这一集',
  'no-match': '未找到同名影片',
  'no-detail': '片源暂无响应',
} as const;

function priority(candidate: PlaybackSource) {
  if (candidate.check.status === 'reachable') return 0;
  if (candidate.index !== undefined && candidate.check.status !== 'blocked') return 1;
  if (candidate.check.status === 'checking') return 2;
  return 3;
}

export function SwitchSourceModal({
  currentTitle, currentSourceKey, currentVodId, currentIndex, currentEpisodeName,
  getCurrentPosition, failureReason, failedSources, onClose,
}: {
  currentTitle: string;
  currentSourceKey: string;
  currentVodId: string;
  currentIndex: number;
  currentEpisodeName?: string;
  getCurrentPosition?: () => number | undefined;
  failureReason?: string;
  failedSources?: ReadonlySet<string>;
  onClose: () => void;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [rows, setRows] = useState<Record<string, PlaybackSource>>({});
  const [searching, setSearching] = useState(true);
  const [retry, setRetry] = useState(0);
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(true, panelRef);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
    }
    window.addEventListener('keydown', escape);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener('keydown', escape);
    };
  }, [onClose]);

  useEffect(() => {
    const controller = new AbortController();
    setRows({});
    setSearching(true);
    void scanPlaybackSources({
      title: currentTitle,
      index: currentIndex,
      episodeName: currentEpisodeName,
      signal: controller.signal,
      onUpdate: candidate => setRows(previous => ({ ...previous, [candidate.source.key]: candidate })),
    }).catch(() => {}).finally(() => {
      if (!controller.signal.aborted) setSearching(false);
    });
    return () => controller.abort();
  }, [currentTitle, currentIndex, currentEpisodeName, retry]);

  const sorted = useMemo(() => Object.values(rows).sort((a, b) =>
    Number(failedSources?.has(a.source.key) ?? false) - Number(failedSources?.has(b.source.key) ?? false)
    || priority(a) - priority(b)
    || a.source.name.localeCompare(b.source.name, 'zh-Hans-CN')
  ), [rows, failedSources]);

  function play(candidate: PlaybackSource) {
    if (!candidate.detail || candidate.index === undefined) return;
    const { source, id, detail, index } = candidate;
    queryClient.setQueryData(['detail', source.key, id, source.url], detail);
    if (candidate.check.status === 'reachable' && candidate.check.format) {
      queryClient.setQueryData(['playback-format', detail.episodes[index]], candidate.check.format);
    }
    const position = playbackPosition(getCurrentPosition?.());
    onClose();
    router.replace(buildWatchUrl({ sourceKey: source.key, vodId: id, index, position, title: currentTitle,
      sourceUrl: source.url, detail: source.detail }), { scroll: false });
  }

  return (
    <div className="fixed inset-0 z-[130] flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center sm:p-5"
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={panelRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={`换源：${currentTitle}`}
        className="flex max-h-[85dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-white/10 bg-[#191a1e] text-white shadow-2xl outline-none sm:max-w-[480px] sm:rounded-[26px]">
        <header className="flex shrink-0 items-start justify-between gap-4 border-b border-white/10 px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold">切换播放源</h2>
            <p className="mt-0.5 truncate text-sm text-white/55">{currentTitle}</p>
          </div>
          <button type="button" aria-label="关闭" onClick={onClose}
            className="grid size-9 shrink-0 place-items-center rounded-full bg-white/5 text-white/65 hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-white">
            <Icon name="close" className="size-4" />
          </button>
        </header>
        {failureReason && (
          <p role="alert" className="shrink-0 px-5 pt-3 text-sm text-amber-200/90 sm:px-6">当前线路播放失败，请选另一条线路。</p>
        )}
        <div className="min-h-0 overflow-y-auto px-3 py-3 sm:px-4">
          {sorted.map(candidate => {
            const current = candidate.source.key === currentSourceKey && candidate.id === currentVodId;
            const failed = (current && !!failureReason) || failedSources?.has(candidate.source.key);
            const canSwitch = !current && candidate.index !== undefined;
            const status = failed ? '本集播放失败' : statuses[candidate.check.status];
            return (
              <div className="flex min-h-[55px] items-center gap-3 rounded-xl px-2.5 py-2" key={candidate.source.key}>
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-white/[.07] text-white/55">
                  <Icon name="server" className="size-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{candidate.source.name}
                    {current && <span className="ml-2 text-xs font-normal text-white/45">当前</span>}
                  </p>
                  <p className={cn('truncate text-xs', failed ? 'text-amber-200/80' : 'text-white/50')}>
                    {status}{candidate.check.status === 'blocked' && !failed && candidate.check.httpStatus ? ` · ${candidate.check.httpStatus}` : ''}
                    {candidate.check.status === 'reachable' && !failed && candidate.check.ms !== undefined && ` · ${candidate.check.ms} ms`}
                  </p>
                </div>
                {canSwitch && (
                  <button type="button" aria-label={`播放 ${candidate.source.name}`} onClick={() => play(candidate)}
                    className="min-h-9 shrink-0 rounded-full bg-white/10 px-3.5 text-xs font-medium hover:bg-white/20 focus-visible:ring-2 focus-visible:ring-white">
                    {failed || candidate.check.status === 'blocked' ? '重试' : candidate.check.status === 'checking' ? '尝试' : '播放'}
                  </button>
                )}
              </div>
            );
          })}
          {searching ? <p role="status" className="px-3 py-2 text-sm text-white/55">正在查找本集线路…</p>
            : sorted.length === 0 && <p className="px-3 py-2 text-sm text-white/55">没有找到本集的其他线路。</p>}
        </div>
        {!searching && (
          <footer className="shrink-0 border-t border-white/10 px-5 py-3 sm:px-6">
            <button type="button" onClick={() => setRetry(value => value + 1)} className="min-h-8 text-xs text-white/60 hover:text-white">重新检测</button>
          </footer>
        )}
      </div>
    </div>
  );
}
