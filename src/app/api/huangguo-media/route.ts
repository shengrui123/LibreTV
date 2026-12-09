import { guardRequest } from '@/lib/api-guard';
import { fetchWithSafeRedirects } from '@/lib/fetch-utils';
import { huangguoProvider, openHuangguo, sealHuangguo } from '@/lib/huangguo-secrets';
import { huangguoStream, mediaUrl, type HuangguoStream } from '@/lib/huangguo-vod';
import { rewriteM3u8 } from '@/lib/m3u8';
import { readWeBoxResponse, runWeBox } from '@/lib/webox-runtime';

export const runtime = 'nodejs';

type Target = { url: string; stream: HuangguoStream };
const TTL = 2 * 60 * 60_000;
const ALLOWED_PLUGIN_HEADERS = /^(?:accept|authorization|origin|referer|user-agent|x-[\w-]+)$/i;

async function streamTarget(request: Request, params: URLSearchParams) {
  const token = params.get('token');
  if (token !== null) return openHuangguo<Target>('huangguo-media', token);

  const id = params.get('id') ?? '';
  const line = params.get('line') ?? '';
  const index = params.get('index') ?? '';
  if (!/^[\w-]{1,128}$/.test(id) || !/^\d{1,4}$/.test(line) || !/^\d{1,4}$/.test(index)) return;
  const stream = await huangguoStream(id, Number(line), Number(index), request.signal);
  return stream ? { expires: Date.now() + TTL, value: { url: stream.url, stream } } : undefined;
}

export async function GET(request: Request) {
  const denied = guardRequest(request);
  if (denied) return denied;

  try {
    const target = await streamTarget(request, new URL(request.url).searchParams);
    if (!target) return new Response('播放链接已失效或分集不可用', { status: 404 });
    const { url, stream } = target.value;
    const sameOrigin = new URL(url).origin === new URL(stream.url).origin;
    const playlist = /\.m3u8?(?:[?#]|$)/i.test(url) || (url === stream.url && /mpegurl/i.test(stream.mime ?? ''));
    const headers = new Headers();
    if (sameOrigin) {
      const providerHeaders = stream.processor
        ? (await runWeBox<{ headers?: Record<string, string> }>(huangguoProvider(), 'media', {
          context: stream.processor.context, url, headers: stream.headers, kind: playlist ? 'playlist' : 'segment',
        }, request.signal)).headers
        : stream.headers;
      for (const [key, value] of Object.entries(providerHeaders ?? {})) {
        if (ALLOWED_PLUGIN_HEADERS.test(key) && typeof value === 'string' && !/[\r\n]/.test(value)) headers.set(key, value);
      }
    }
    const range = request.headers.get('range');
    if (range && !playlist) headers.set('Range', range);
    const { res, finalUrl } = await fetchWithSafeRedirects(url, {
      headers, signal: request.signal,
    }, { headerTimeoutMs: 10_000, sameOriginOnly: sameOrigin });
    if (!res.ok) {
      void res.body?.cancel().catch(() => {});
      return new Response('黄果媒体暂时无法读取', { status: res.status === 416 ? 416 : 502 });
    }
    const type = res.headers.get('content-type')?.split(';')[0].toLowerCase() ?? '';
    const output = new Headers({
      'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "sandbox; default-src 'none'",
    });
    if (playlist || type.includes('mpegurl')) {
      const manifest = await readWeBoxResponse(res);
      if (!manifest.trimStart().startsWith('#EXTM3U')) return new Response('无效播放清单', { status: 502 });
      const rewritten = rewriteM3u8(manifest, finalUrl, 0, '/api/huangguo-uri?url=')
        .replace(/\/api\/huangguo-uri\?url=([^"\s]+)/g, (_, encoded: string) => {
          const child = mediaUrl(decodeURIComponent(encoded));
          if (!child) throw new Error('无效媒体链接');
          return '/api/huangguo-media?token=' + sealHuangguo<Target>('huangguo-media', { url: child, stream }, target.expires);
        });
      output.set('Content-Type', 'application/vnd.apple.mpegurl');
      return new Response(rewritten, { headers: output });
    }
    if (/^(text\/|application\/(?:json|xml|xhtml\+xml))/i.test(type)) {
      void res.body?.cancel().catch(() => {});
      return new Response('无效媒体响应', { status: 502 });
    }
    output.set('Content-Type', /^(video|audio)\//.test(type) ? type : 'application/octet-stream');
    for (const key of ['content-range', 'accept-ranges', 'content-length']) {
      const value = res.headers.get(key);
      if (value && !(key === 'content-length' && res.headers.has('content-encoding'))) output.set(key, value);
    }
    return new Response(res.body, { status: res.status, headers: output });
  } catch {
    return new Response('黄果线路暂时无法播放', { status: 502 });
  }
}
