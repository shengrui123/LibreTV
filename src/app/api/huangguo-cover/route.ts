import { createDecipheriv } from 'node:crypto';
import { guardRequest } from '@/lib/api-guard';
import { fetchWithSafeRedirects } from '@/lib/fetch-utils';
import { openHuangguo } from '@/lib/huangguo-secrets';
import type { HuangguoCover } from '@/lib/huangguo-vod';

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

async function readCoverBytes(response: Response) {
  if (!response.body) throw new Error('片源未返回图片');
  if (!response.ok || Number(response.headers.get('content-length')) > MAX_IMAGE_BYTES) {
    await response.body.cancel();
    throw new Error('片源图片响应无效');
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) return Buffer.concat(chunks, length);
      length += value.byteLength;
      if (length > MAX_IMAGE_BYTES) throw new Error('片源图片过大');
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
  }
}

function imageType(bytes: Buffer) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6))) return 'image/gif';
}

async function readHuangguoCover(token: string, signal: AbortSignal) {
  const cover = openHuangguo<HuangguoCover>('huangguo-cover', token)?.value;
  if (!cover) return;
  const {res} = await fetchWithSafeRedirects(cover.url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
  }, {sameOriginOnly: true});
  const encrypted = await readCoverBytes(res);
  if (!encrypted.length || encrypted.length % 16 !== 0) throw new Error('片源图片格式无效');
  const decipher = createDecipheriv('aes-128-cbc', Buffer.from(cover.key, 'hex'), Buffer.from(cover.iv, 'hex'));
  decipher.setAutoPadding(false);
  const bytes = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  const type = imageType(bytes);
  if (!type) throw new Error('片源未返回有效的图片格式');
  return {bytes: Uint8Array.from(bytes), type};
}

export async function GET(request: Request) {
  const denied = guardRequest(request);
  if (denied) return denied;
  try {
    const image = await readHuangguoCover(new URL(request.url).searchParams.get('token') ?? '', request.signal);
    return image ? new Response(image.bytes, { headers: {
      'Content-Type': image.type, 'Cache-Control': 'private, max-age=300', 'X-Content-Type-Options': 'nosniff',
    } }) : new Response(null, { status: 404 });
  } catch {
    return new Response(null, { status: 502 });
  }
}
