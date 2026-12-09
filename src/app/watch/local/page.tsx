'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/icon';
import { convertLocalVideo, MAX_COMPAT_FILE_SIZE } from '@/lib/browser-compat-player';

export default function LocalPlaybackPage() {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  const [converted, setConverted] = useState<Blob | null>(null);
  const [converting, setConverting] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [conversionError, setConversionError] = useState('');
  const conversionRef = useRef<AbortController | null>(null);

  useEffect(() => () => conversionRef.current?.abort(), []);

  const cancelConversion = () => {
    conversionRef.current?.abort();
    conversionRef.current = null;
    setConverting(false);
  };

  const playCompatible = async () => {
    if (!file || conversionRef.current) return;
    const controller = new AbortController();
    conversionRef.current = controller;
    setConverting(true);
    setProgress(null);
    setConversionError('');
    try {
      const video = await convertLocalVideo(file, controller.signal, setProgress);
      if (!controller.signal.aborted) setConverted(video);
    } catch (error) {
      if (!controller.signal.aborted) setConversionError(error instanceof Error ? error.message : '相容播放無法啟動。');
    } finally {
      if (conversionRef.current === controller) cancelConversion();
    }
  };

  useEffect(() => {
    if (!file) return;
    const objectUrl = URL.createObjectURL(converted ?? file);
    setUrl(objectUrl);
    setFailed(false);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file, converted]);

  const chooseFile = (label: string, buttonStyle: string) => (
    <label className={`relative cursor-pointer overflow-hidden focus-within:ring-2 focus-within:ring-white ${buttonStyle}`}>
      {label}
      <input type="file" aria-label={label} className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        accept="video/*,.mkv,.avi,.wmv,.flv,.ts,.m4v"
        onChange={event => {
          const selected = event.currentTarget.files?.[0];
          if (selected) {
            cancelConversion();
            setConverted(null);
            setConversionError('');
            setFile(selected);
            setFailed(false);
          }
          event.currentTarget.value = '';
        }}
      />
    </label>
  );


  return (
    <main className="dark fixed inset-0 grid place-items-center overflow-hidden bg-black text-white">
      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-3 bg-gradient-to-b from-black/75 to-transparent p-3">
        <button type="button" aria-label="关闭并返回" className="btn-icon-glass pointer-events-auto shrink-0"
          onClick={() => window.history.length > 1 ? router.back() : router.replace('/')}>
          <Icon name="close" className="size-5" />
        </button>
        <h1 className="truncate text-sm font-medium">{file?.name || '本地视频'}</h1>
        <div className="pointer-events-auto flex shrink-0 flex-wrap items-center gap-2">
          {file && !failed && !converted && !converting && (
            <button type="button" className="btn-ghost btn-sm" onClick={() => void playCompatible()}>兼容播放</button>
          )}
          {file && chooseFile('更换文件', 'btn-ghost btn-sm shrink-0')}
        </div>
      </div>
      {url && !failed && !converting ? (
        <video key={url} className="h-full w-full object-contain" src={url} controls autoPlay playsInline
          aria-label={file?.name || '本地视频'} onError={() => setFailed(true)} />
      ) : (
        <div className="max-w-md space-y-3 p-6 text-center">
          {converting ? (
            <>
              <p role="status">{progress === null ? '正在加载兼容播放器…' : `正在本机转码 ${progress}%`}</p>
              <progress className="w-full" max={100} value={progress ?? undefined} aria-label="转码进度" />
              <button type="button" className="btn-ghost" onClick={cancelConversion}>取消</button>
            </>
          ) : failed ? (
            <>
              <p role="alert">浏览器无法直接播放此文件。</p>
              {file && !converted && file.size <= MAX_COMPAT_FILE_SIZE && (
                <button type="button" className="btn-primary" onClick={() => void playCompatible()}>兼容播放</button>
              )}
              <p className="text-sm text-white/65">兼容播放在浏览器转码，支持 256 MB 以内的影片。</p>
            </>
          ) : (
            <>
              <p className="text-sm text-white/65">视频在当前浏览器播放，文件不上传。</p>
              {!file && chooseFile('选择本地视频', 'btn-primary')}
            </>
          )}
        </div>
      )}
      {conversionError && <p role="alert" className="absolute inset-x-4 bottom-8 z-10 text-center text-sm">{conversionError}</p>}
    </main>
  );
}
