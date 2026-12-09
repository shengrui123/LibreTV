import { NextResponse } from 'next/server';
import { guardRequest } from '@/lib/api-guard';
import { readHongguoCatalog, readHongguoPlaybackDetail } from '@/lib/hongguo-public';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const denied = guardRequest(request);
  if (denied) return denied;
  const params = new URL(request.url).searchParams;
  const id = params.get('id');
  const cursor = params.get('cursor');
  const query = params.get('q')?.trim() || '';
  if ((id !== null && !/^\d{1,30}$/.test(id)) || (cursor !== null && !/^[1-9]\d{0,3}$/.test(cursor)) || query.length > 100) {
    return NextResponse.json({ error: '无效的红果短剧请求' }, { status: 400 });
  }

  try {
    if (id) {
      const detail = await readHongguoPlaybackDetail(id, request.signal);
      return detail ? NextResponse.json(detail) : NextResponse.json({ error: '暂无红果短剧详情' }, { status: 404 });
    }
    return NextResponse.json(await readHongguoCatalog(Number(cursor ?? '1'), query, request.signal));
  } catch {
    return NextResponse.json({ error: '红果短剧暂时无法加载' }, { status: 502 });
  }
}
