import { NextResponse } from 'next/server';
import { guardRequest } from '@/lib/api-guard';
import { huangguoCatalog, huangguoDetail } from '@/lib/huangguo-vod';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const denied = guardRequest(request);
  if (denied) return denied;
  const params = new URL(request.url).searchParams;
  const id = params.get('id');
  const cursor = params.get('cursor');
  const query = params.get('q')?.trim() ?? '';
  if ((id !== null && !/^[\w-]{1,128}$/.test(id)) || (cursor !== null && !/^[1-9]\d{0,3}$/.test(cursor)) || query.length > 100) {
    return NextResponse.json({ error: '无效的黄果请求' }, { status: 400 });
  }
  try {
    if (id) {
      const detail = await huangguoDetail(id, request.signal);
      return detail ? NextResponse.json(detail) : NextResponse.json({ error: '暂无可播放的分集' }, { status: 404 });
    }
    return NextResponse.json(await huangguoCatalog(cursor, query, request.signal));
  } catch {
    return NextResponse.json({ error: '黄果短剧暂时无法加载' }, { status: 502 });
  }
}
