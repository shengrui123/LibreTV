import { NextResponse } from 'next/server';
import { guardRequest } from '@/lib/api-guard';
import { searchTmdb } from '@/lib/tmdb-trending';

export async function GET(req: Request) {
  const denied = guardRequest(req);
  if (denied) return denied;
  const title = new URL(req.url).searchParams.get('title')?.trim();
  if (!title || title.length > 100) return NextResponse.json({ error: '无效片名' }, { status: 400 });
  try {
    return NextResponse.json({ items: await searchTmdb(title) });
  } catch {
    return NextResponse.json({ error: 'TMDB 暂时无法访问' }, { status: 502 });
  }
}
