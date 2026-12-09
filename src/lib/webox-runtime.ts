import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { getQuickJS, type QuickJSDeferredPromise } from 'quickjs-emscripten';
import { load, type CheerioAPI } from 'cheerio';
import { fetchWithSafeRedirects } from './fetch-utils';

const guest = `
const invoke = (operation, ...args) => JSON.parse(__call(JSON.stringify([operation, ...args])));
const atob = value => invoke('base64', value, 'latin1');
const btoa = value => invoke('encode', value, 'latin1');
const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
globalThis.TextEncoder = class {
  encode(value = '') {
    const encoded = invoke('utf8-encode', String(value));
    return Uint8Array.from(encoded.match(/../g) || [], byte => parseInt(byte, 16));
  }
};
globalThis.TextDecoder = class {
  constructor(label = 'utf-8', options = {}) { this.label = label; this.options = options; }
  decode(value = new Uint8Array()) {
    const bytes = ArrayBuffer.isView(value) ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength) : new Uint8Array(value);
    return invoke('utf8-decode', hex(bytes), this.label, this.options);
  }
};
globalThis.crypto = Object.freeze({ getRandomValues(bytes) {
  bytes.set(invoke('random', bytes.length)); return bytes;
} });
let plugin;
const WeBox = Object.freeze({ define(value) { plugin = value; } });
const ctx = {
  fail(code, message) { throw new Error(code + ': ' + message); },
  signal: { throwIfAborted() { invoke('abort'); } },
  cache: { generation: 0, seconds: value => Number(value) },
  url: {
    resolve: (url, base) => invoke('url', url, base),
    origin: value => invoke('origin', value)
  },
  crypto: {
    aesEncrypt: (...args) => invoke('encrypt', ...args),
    aesDecrypt: (...args) => invoke('decrypt', ...args),
    hmac: (...args) => invoke('hmac', ...args),
    base64Encode: value => invoke('encode', value, 'utf8'),
    base64Decode: value => invoke('base64', value, 'utf8')
  },
  http: Object.fromEntries(['get', 'post'].map(method => [method, async (url, options) => {
    const result = JSON.parse(await __http(JSON.stringify([method, url, options])));
    if (result.error) throw new Error(result.error);
    return result;
  }])),
  html: { load(html) {
    const doc = invoke('html', html);
    const wrap = (nodes) => ({
      length: nodes.length,
      each(fn) { nodes.forEach((node, index) => fn(index, node)); },
      toArray: () => nodes.slice(),
      first: () => wrap(nodes.slice(0, 1)),
      find: selector => wrap(invoke('html-method', doc, nodes, 'find', selector)),
      closest: selector => wrap(invoke('html-method', doc, nodes, 'closest', selector)),
      attr: name => invoke('html-method', doc, nodes, 'attr', name) ?? undefined,
      html: () => invoke('html-method', doc, nodes, 'html'),
      text: () => invoke('html-method', doc, nodes, 'text'),
      remove: () => invoke('html-method', doc, nodes, 'remove')
    });
    const select = input => wrap(typeof input === 'number' ? [input] : invoke('select', doc, input));
    select.root = () => wrap(invoke('root', doc));
    return select;
  } }
};
`;

function encoding(value: unknown): 'utf8' | 'hex' | 'base64' | 'latin1' {
  return value === 'hex' || value === 'base64' || value === 'latin1' ? value : 'utf8';
}

function aes(encrypt: boolean, input: string, secret: string, ivText: string, options: Record<string, unknown>) {
  const key = Buffer.from(secret, encoding(options.keyEncoding));
  const iv = options.mode === 'ECB' ? null : Buffer.from(ivText, encoding(options.ivEncoding));
  const mode = String(options.mode);
  if (!['ECB','CTR','GCM','CBC'].includes(mode)) throw new Error('unsupported AES mode');
  const algorithm = `aes-${key.length * 8}-${mode.toLowerCase()}`;
  let data = Buffer.from(input, encoding(options.inputEncoding));
  const codec = encrypt ? createCipheriv(algorithm, key, iv) : createDecipheriv(algorithm, key, iv);
  if (!encrypt && mode === 'GCM') {
    (codec as ReturnType<typeof createDecipheriv> & { setAuthTag(tag: Buffer): void }).setAuthTag(data.subarray(-16));
    data = data.subarray(0, -16);
  }
  codec.setAutoPadding(options.padding !== 'NoPadding');
  const output = [codec.update(data), codec.final()];
  if (encrypt && mode === 'GCM') {
    output.push(Buffer.from((codec as ReturnType<typeof createCipheriv> & { getAuthTag(): Buffer }).getAuthTag()));
  }
  return Buffer.concat(output).toString(encoding(options.outputEncoding));
}

interface HtmlDocument {
  $: CheerioAPI;
  nodes: ReturnType<CheerioAPI>[number][];
}

export async function readWeBoxResponse(response: Response) {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) return text + decoder.decode();
      size += value.length;
      if (size > 6 * 1024 * 1024) throw new Error('片源响应过大');
      text += decoder.decode(value, {stream:true});
    }
  } finally {
    await reader.cancel();
  }
}

async function scriptHttp(origin: string, signal: AbortSignal, raw: string) {
  const [action, input, options = {}] = JSON.parse(raw);
  const url = new URL(input);
  if (url.origin !== origin || url.username || url.password) throw new Error('片源请求地址无效');
  for (const [key, value] of Object.entries(options.query || {})) url.searchParams.set(key, String(value));
  const headers = new Headers();
  for (const [name, value] of Object.entries(options.headers || {})) {
    if (/^(accept|referer|origin|user-agent|content-type|cookie|x-hg-public-json)$/i.test(name)) headers.set(name, String(value));
  }
  const body = action === 'post' && options.json !== undefined ? JSON.stringify(options.json) : undefined;
  if (body) headers.set('content-type', 'application/json');
  // A provider request may hold session material. Never forward its headers or body to another origin.
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
  const request = { method: action === 'post' ? 'POST' : 'GET', headers, body, signal: timeout };
  const {res, finalUrl} = await fetchWithSafeRedirects(url.href, request, {sameOriginOnly: true});
  const data = await readWeBoxResponse(res);
  return {status:res.status, url:finalUrl, headers:Object.fromEntries(res.headers), data};
}

export async function runWeBox<T>(
  source: {content:string; origin:string}, action: 'list' | 'search' | 'detail' | 'play' | 'media',
  request: object, outerSignal: AbortSignal,
): Promise<T> {
  const signal = AbortSignal.any([outerSignal, AbortSignal.timeout(12_000)]);
  signal.throwIfAborted();
  const quickjs = await getQuickJS();
  const vm = quickjs.newContext();
  const documents: HtmlDocument[] = [];
  const deadline = Date.now() + 12_000;
  vm.runtime.setMemoryLimit(64 * 1024 * 1024);
  vm.runtime.setMaxStackSize(512 * 1024);
  vm.runtime.setInterruptHandler(() => signal.aborted || Date.now() >= deadline);
  const reply = (raw: string) => {
    signal.throwIfAborted();
    const [method, a, b, c, d] = JSON.parse(raw);
    if (method === 'abort') return null;
    if (method === 'origin') return new URL(a).origin;
    if (method === 'url') return new URL(a, b).href;
    if (method === 'random') {
      if (!Number.isInteger(a) || a < 0 || a > 2048) throw Error('invalid random byte count');
      return [...randomBytes(a)];
    }
    if (method === 'utf8-encode') return Buffer.from(a, 'utf8').toString('hex');
    if (method === 'utf8-decode') return new TextDecoder(b, {fatal: !!c?.fatal, ignoreBOM: !!c?.ignoreBOM})
      .decode(Buffer.from(a, 'hex'));
    if (method === 'base64') return Buffer.from(a, 'base64').toString(encoding(b));
    if (method === 'encode') return Buffer.from(a, encoding(b)).toString('base64');
    if (method === 'encrypt' || method === 'decrypt') return aes(method === 'encrypt', a, b, c, d);
    if (method === 'hmac') return createHmac(String(a).toLowerCase(), Buffer.from(c, encoding(d.keyEncoding)))
      .update(Buffer.from(b, encoding(d.inputEncoding))).digest().toString(encoding(d.outputEncoding));
    if (method === 'html') return documents.push({$:load(a),nodes:[]}) - 1;
    const document = documents[a];
    if (!document) throw new Error('invalid HTML document');
    const {$, nodes} = document;
    const save = (items: typeof nodes) => items.map(node => nodes.push(node) - 1);
    if (method === 'root') return save($.root().toArray());
    if (method === 'select') {
      if (typeof b !== 'string' || b.length > 512 || b.includes('<')) throw new Error('invalid selector');
      return save($(b).toArray());
    }
    const set = $(b.map((index: number) => nodes[index]));
    switch (c) {
      case 'find': return save(set.find(d).toArray());
      case 'closest': return save(set.closest(d).toArray());
      case 'attr': return set.attr(d) ?? null;
      case 'text': return set.text();
      case 'html': return set.html();
      case 'remove': set.remove(); return null;
      default: throw new Error('unsupported HTML operation');
    }
  };
  const inflight = new Set<QuickJSDeferredPromise>();
  let requests = 0;
  let failJobs: (error: unknown) => void = () => {};
  const interrupted = new Promise<never>((_, reject) => { failJobs = reject; });
  const abort = () => failJobs(signal.reason);
  signal.addEventListener('abort', abort, {once:true});
  const jobs = () => {
    const result = vm.runtime.executePendingJobs();
    if (result.error) {
      result.error.dispose();
      failJobs(new Error('片源脚本执行失败'));
    }
  };
  try {
    vm.newFunction('__call', raw => vm.newString(JSON.stringify(reply(vm.getString(raw))))).consume(
      handle => vm.setProp(vm.global, '__call', handle),
    );
    vm.newFunction('__http', raw => {
      if (++requests > 12) throw new Error('片源请求次数超限');
      const deferred = vm.newPromise();
      inflight.add(deferred);
      void scriptHttp(source.origin, signal, vm.getString(raw)).then(
        result => result,
        () => ({error:'片源请求失败'}),
      ).then(result => {
        if (!vm.alive) return;
        vm.newString(JSON.stringify(result)).consume(value => deferred.resolve(value));
        deferred.dispose();
        inflight.delete(deferred);
        jobs();
      }).catch(failJobs);
      return deferred.handle;
    }).consume(handle => vm.setProp(vm.global, '__http', handle));

    vm.unwrapResult(vm.evalCode(guest + '\n' + source.content, 'builtin.webox.js')).dispose();
    const expression = `(async () => {
      ctx.settings = Object.fromEntries((plugin.settings?.fields || []).map(field => [field.key, field.default]));
      const input = JSON.parse(${JSON.stringify(JSON.stringify(request))});
      const result = await (${JSON.stringify(action)} === 'media' ? plugin.media.request(ctx, input) : plugin[${JSON.stringify(action)}](ctx, input));
      return JSON.stringify(result);
    })()`;
    const promise = vm.unwrapResult(vm.evalCode(expression));
    try {
      const pending = vm.resolvePromise(promise);
      jobs();
      const resolved = vm.unwrapResult(await Promise.race([pending, interrupted]));
      return resolved.consume(value => JSON.parse(vm.getString(value)) as T);
    } finally {
      promise.dispose();
    }
  } finally {
    signal.removeEventListener('abort', abort);
    for (const request of inflight) request.dispose();
    vm.dispose();
  }
}
