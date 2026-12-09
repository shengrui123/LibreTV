'use client';

import { useAppStore } from '@/lib/store';
import { ShortDramaView } from './short-drama-view';

export function HuangguoView() {
  const filterAdult = useAppStore(state => state.yellowFilter);
  if (filterAdult) return <p className="text-muted">黄果短剧含成人内容。关闭设置中的「成人内容过滤」后可浏览。</p>;
  return <ShortDramaView category="huangguo" />;
}
