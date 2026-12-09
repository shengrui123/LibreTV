import { guardRequest } from '@/lib/api-guard';
import { resolveHongguoPublicVideo, streamHongguoPublicVideo } from '@/lib/hongguo-public';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const denied = guardRequest(request);
  if (denied) return denied;
  const params = new URL(request.url).searchParams;
  const id = params.get('id') ?? '';
  const index = params.get('index') ?? '';
  if (!/^\d{1,30}$/.test(id) || !/^\d{1,5}$/.test(index)) return new Response(null, {status: 400});
  try {
    const media = await resolveHongguoPublicVideo(id, Number(index), request.signal);
    if (!media) return new Response(null, {status: 404});
    const {res} = await streamHongguoPublicVideo(media, request);
    if (!res.ok || res.headers.get('content-type')?.split(';')[0].toLowerCase() !== 'video/mp4') {
      await res.body?.cancel();
      return new Response(null, {status: res.status === 416 ? 416 : 502});
    }
    const headers = new Headers({'Content-Type': 'video/mp4', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff'});
    for (const name of ['content-length', 'content-range', 'accept-ranges']) {
      if (name === 'content-length' && res.headers.has('content-encoding')) continue;
      const value = res.headers.get(name);
      if (value) headers.set(name, value);
    }
    return new Response(res.body, {status:res.status, headers});
  } catch {
    return new Response(null, {status: 502});
  }
}
