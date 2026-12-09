'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/icon';

export default function LocalPlaybackPage() {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!file) return;
    const objectUrl = URL.createObjectURL(file);
    setUrl(objectUrl);
    setFailed(false);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);

  const chooseFile = (label: string, buttonStyle: string) => (
    <label className={`relative cursor-pointer overflow-hidden focus-within:ring-2 focus-within:ring-white ${buttonStyle}`}>
      {label}
      <input type="file" aria-label={label} className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        accept="video/*,.mkv,.avi,.wmv,.flv,.ts,.m4v"
        onChange={event => {
          const selected = event.currentTarget.files?.[0];
          if (selected) { setFile(selected); setFailed(false); }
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
        {file && chooseFile('更换文件', 'btn-ghost btn-sm pointer-events-auto shrink-0')}
      </div>
      {url && !failed ? (
        <video key={url} className="h-full w-full object-contain" src={url} controls autoPlay playsInline
          aria-label={file?.name || '本地视频'} onError={() => setFailed(true)} />
      ) : (
        <div className="max-w-md space-y-3 p-6 text-center">
          {failed ? <p role="alert">浏览器无法播放此文件。请尝试 H.264 / AAC 编码的 MP4。</p>
            : <p className="text-sm text-white/65">视频在当前浏览器播放，文件不上传。</p>}
          {!file && chooseFile('选择本地视频', 'btn-primary')}
        </div>
      )}
    </main>
  );
}
