import { NextResponse } from 'next/server';
import { guardRequest } from '@/lib/api-guard';
import { fetchWithSafeRedirects, getCache, setCache } from '@/lib/fetch-utils';
import { mediaFormat, type MediaFormat } from '@/lib/media-format';
import type { PlaybackCheck } from '@/lib/playback-fallback';

const LIMIT = 8192;
const BUDGET_MS = 3800;

async function readPrefix(url: string, length: number, signal: AbortSignal) {
  const { res, finalUrl } = await fetchWithSafeRedirects(url, {
    headers: { Range: `bytes=0-${length - 1}`, 'User-Agent': 'Mozilla/5.0', Accept: '*/*' },
    signal,
  });
  const contentType = res.headers.get('content-type') ?? '';
  const bytes = new Uint8Array(length);
  let offset = 0;
  if (res.ok && res.body) {
    const reader = res.body.getReader();
    try {
      while (offset < length) {
        const chunk = await reader.read();
        if (chunk.done) break;
        const part = chunk.value.subarray(0, length - offset);
        bytes.set(part, offset);
        offset += part.length;
      }
    } finally {
      void reader.cancel().catch(() => {});
    }
  } else {
    void res.body?.cancel().catch(() => {});
  }
  return { status: res.status, ok: res.ok, url: finalUrl, contentType, bytes: bytes.subarray(0, offset) };
}

function webPage(contentType: string, bytes: Uint8Array) {
  const mime = contentType.split(';')[0];
  return /^(?:text\/html|application\/(?:json|xhtml\+xml))$/i.test(mime)
    || /^\s*<(?:!doctype html|html)\b/i.test(new TextDecoder().decode(bytes.subarray(0, 128)));
}

async function check(url: string, signal: AbortSignal): Promise<PlaybackCheck> {
  const start = performance.now();
  const blocked = (httpStatus?: number): PlaybackCheck => ({ status: 'blocked', httpStatus });
  const reachable = (format: MediaFormat): PlaybackCheck => ({ status: 'reachable', format, ms: Math.round(performance.now() - start) });
  let file = await readPrefix(url, LIMIT, signal);
  for (let level = 0; level < 2; level++) {
    if (!file.ok) return blocked(file.status);
    if (webPage(file.contentType, file.bytes)) return blocked();
    const format = mediaFormat(file.url, file.contentType, file.bytes);
    if (format === 'unknown') return { status: 'unknown' };
    if (format !== 'hls') return file.bytes.length ? reachable(format) : { status: 'unknown' };

    const playlist = new TextDecoder().decode(file.bytes).trimStart();
    if (!playlist.startsWith('#EXTM3U')) return { status: 'unknown' };
    const match = /^(?!#)(\S[^\r\n]*)/m.exec(playlist.split(/\r?\n/).slice(1).join('\n'));
    if (!match) return { status: 'unknown' };
    const next = new URL(match[1].trim(), file.url);
    if (/#EXT-X-STREAM-INF:/i.test(playlist)) {
      file = await readPrefix(next.href, LIMIT, signal);
    } else {
      const segment = await readPrefix(next.href, 64, signal);
      if (!segment.ok) return blocked(segment.status);
      if (webPage(segment.contentType, segment.bytes)) return blocked();
      return segment.bytes.length ? reachable('hls') : { status: 'unknown' };
    }
  }
  return { status: 'unknown' };
}

export async function GET(request: Request) {
  const guarded = guardRequest(request);
  if (guarded) return guarded;
  const url = new URL(request.url).searchParams.get('url') ?? '';
  if (!/^https?:\/\//i.test(url) || url.length > LIMIT) {
    return NextResponse.json({ status: 'unknown' } satisfies PlaybackCheck, { status: 400 });
  }
  const key = 'playback-check:' + url;
  const recent = getCache<PlaybackCheck>(key);
  if (recent) return NextResponse.json(recent);
  try {
    const result = await check(url, AbortSignal.any([request.signal, AbortSignal.timeout(BUDGET_MS)]));
    if (result.status !== 'unknown') setCache(key, result, result.status === 'reachable' ? 60_000 : 10_000);
    return NextResponse.json(result);
  } catch {
    return NextResponse.json({ status: 'unknown' } satisfies PlaybackCheck);
  }
}
