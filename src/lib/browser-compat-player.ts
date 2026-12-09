import type { FFmpeg } from '@ffmpeg/ffmpeg';

export const MAX_COMPAT_FILE_SIZE = 256 * 1024 * 1024;

export async function convertLocalVideo(
  file: File,
  signal: AbortSignal,
  onProgress: (percent: number | null) => void,
): Promise<Blob> {
  signal.throwIfAborted();
  if (file.size > MAX_COMPAT_FILE_SIZE) throw new Error('相容播放支援 256 MB 以內的本機影片。');
  const { FFmpeg, FFFSType } = await import('@ffmpeg/ffmpeg');
  signal.throwIfAborted();

  const ffmpeg: FFmpeg = new FFmpeg();
  const stop = () => ffmpeg.terminate();
  const asset = (name: string) => new URL('/compat-player/' + name, location.origin).href;
  signal.addEventListener('abort', stop, { once: true });
  try {
    await ffmpeg.load({
      classWorkerURL: asset('worker.js'),
      coreURL: asset('ffmpeg-core.js'),
      wasmURL: asset('ffmpeg-core.wasm'),
    });
    onProgress(0);
    ffmpeg.on('progress', ({ progress }) => onProgress(Math.max(0, Math.min(99, Math.round(100 * progress)))));
    await ffmpeg.createDir('/input');
    await ffmpeg.mount(FFFSType.WORKERFS, { blobs: [{ name: 'video', data: file }] }, '/input');
    const result = await ffmpeg.exec([
      '-protocol_whitelist', 'file,pipe', '-i', '/input/video', '-map', '0:v:0', '-map', '0:a:0?',
      '-vf', "scale=w='trunc(min(iw,1280)/2)*2':h=-2",
      '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '25', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', '/compatible.mp4',
    ], 180_000);
    if (result !== 0) throw new Error('影片轉碼未完成。請試用較短的片段或其他檔案。');
    const data = await ffmpeg.readFile('/compatible.mp4');
    if (typeof data === 'string' || !data.byteLength) throw new Error('影片轉碼沒有產生可播放的內容。');
    return new Blob([new Uint8Array(data)], { type: 'video/mp4' });
  } finally {
    signal.removeEventListener('abort', stop);
    ffmpeg.terminate();
  }
}
