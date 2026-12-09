import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { gunzipSync } from 'node:zlib';

type Purpose = 'huangguo-media' | 'huangguo-cover';

function secretKey() {
  const key = process.env.HUANGGUO_KEY ?? '';
  if (!/^[a-f0-9]{64}$/i.test(key)) throw new Error('黄果片源未配置');
  return Buffer.from(key, 'hex');
}

function openEnvelope(input: string, purpose: string) {
  const envelope = Buffer.from(input, 'base64url');
  const cipher = createDecipheriv('aes-256-gcm', secretKey(), envelope.subarray(0, 12));
  cipher.setAAD(Buffer.from('popmov:' + purpose));
  cipher.setAuthTag(envelope.subarray(12, 28));
  return Buffer.concat([cipher.update(envelope.subarray(28)), cipher.final()]);
}

let provider: { origin: string; content: string } | undefined;

export function huangguoProvider() {
  if (!provider) {
    const content = gunzipSync(openEnvelope(process.env.HUANGGUO_SCRIPT ?? '', 'huangguo-provider'), {
      maxOutputLength: 128_000,
    }).toString('utf8');
    provider = { origin: 'https://huangguoai.com', content };
  }
  return provider;
}

export function sealHuangguo<T>(purpose: Purpose, value: T, expires: number): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', secretKey(), iv);
  cipher.setAAD(Buffer.from('popmov:' + purpose));
  const payload = Buffer.concat([cipher.update(JSON.stringify({ expires, value })), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), payload]).toString('base64url');
}

export function openHuangguo<T>(purpose: Purpose, token: string): { expires: number; value: T } | undefined {
  if (!/^[\w-]{38,8000}$/.test(token)) return;
  try {
    const payload: { expires: number; value: T } = JSON.parse(openEnvelope(token, purpose).toString('utf8'));
    return Number.isFinite(payload.expires) && payload.expires > Date.now() ? payload : undefined;
  } catch {
    return;
  }
}
