import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const core = dirname(require.resolve('@ffmpeg/core')).replace(/umd$/, 'esm');
const worker = dirname(require.resolve('@ffmpeg/ffmpeg/worker'));
const output = new URL('../public/compat-player/', import.meta.url);
await mkdir(output, { recursive: true });
await Promise.all([
  ...['ffmpeg-core.js', 'ffmpeg-core.wasm'].map(name => copyFile(join(core, name), new URL(name, output))),
  ...['worker.js', 'const.js', 'errors.js'].map(name => copyFile(join(worker, name), new URL(name, output))),
]);
