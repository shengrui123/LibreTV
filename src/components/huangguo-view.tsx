'use client';

import { useAppStore } from '@/lib/store';
import { useAuth } from './auth';
import { LoadingState } from './states';

const official = 'https://huangguoai.com';

export function HuangguoView() {
  const { checked, verified, openLogin } = useAuth();
  const filterAdult = useAppStore(state => state.yellowFilter);

  if (!checked) return <LoadingState label="正在检查登录状态" />;
  if (!verified) return <button type="button" className="btn-primary" onClick={openLogin}>登录</button>;
  if (filterAdult) return <p className="text-muted">黄果短剧含成人内容。关闭设置中的「成人内容过滤」后可打开官网。</p>;

  return (
    <section className="max-w-xl space-y-5">
      <p className="text-muted">你可以在黄果官网浏览和播放短剧。</p>
      <form action={official + '/search/'} method="get" role="search" className="flex flex-wrap gap-2" aria-label="搜索黄果短剧">
        <input type="search" name="keyword" aria-label="短剧名称" placeholder="输入短剧名称" required maxLength={100}
          className="min-w-0 flex-1 rounded-xl bg-chip px-3 py-2 focus-visible:outline focus-visible:outline-accent" />
        <button type="submit" className="btn-primary">在官网搜索</button>
      </form>
      <div className="flex flex-wrap gap-2">
        <a className="btn-ghost" href={official} rel="noreferrer">黄果官网</a>
        <a className="btn-ghost" href={official + '/ranks/hot/'} rel="noreferrer">官网热播榜</a>
      </div>
    </section>
  );
}
