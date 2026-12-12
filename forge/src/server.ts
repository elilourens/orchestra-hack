import { closeSync, createReadStream, existsSync, fstatSync, openSync } from 'node:fs';
import { pipeline } from 'node:stream';
import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { CharacterEvent, CharacterRequest, CrateEvent, ForgeEvent, GenerateRequest } from '@oh/shared';
import { findStarter, starterIndex } from './bpy/starter.ts';
import { ASSET_ID_RE } from './cache.ts';
import { CrateForge, validateCrateRequest } from './crate.ts';
import { type ForgeEnv, envInt, scrubSecrets } from './env.ts';
import { ForgeService, type ForgeServiceOptions, type StatusCallback, ValidationError, validateRequest } from './service.ts';

export const API = '/api/forge';
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/i;

export class RateLimiter {
  private readonly hits = new Map<string, number[]>();
  readonly limit: number;
  readonly windowMs: number;
  constructor(limit: number, windowMs = 60_000) {
    this.limit = limit;
    this.windowMs = windowMs;
  }
  take(key: string, now = Date.now()): { ok: boolean; retryAfterS: number } {
    const since = now - this.windowMs;
    const list = (this.hits.get(key) ?? []).filter(t => t > since);
    if (list.length >= this.limit) {
      this.hits.set(key, list);
      return { ok: false, retryAfterS: Math.max(1, Math.ceil((list[0]! + this.windowMs - now) / 1000)) };
    }
    list.push(now);
    this.hits.set(key, list);
    if (this.hits.size > 10_000) {
      for (const [k, v] of this.hits) if (!v.some(t => t > since)) this.hits.delete(k);
    }
    return { ok: true, retryAfterS: 0 };
  }
}

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function cors(req: IncomingMessage, res: ServerResponse): void {
  const origin = req.headers.origin;
  if (typeof origin === 'string' && LOCAL_ORIGIN.test(origin)) {
    res.setHeader('access-control-allow-origin', origin);
    res.setHeader('vary', 'Origin');
    res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
    res.setHeader('access-control-allow-headers', 'content-type');
    res.setHeader('access-control-max-age', '600');
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(data), 'cache-control': 'no-store' });
  res.end(data);
}

function readBody(req: IncomingMessage, maxBytes: number, deadlineMs = 10_000): Promise<string> {
  return new Promise((resolve, reject) => {
    let failed = false;
    const timer = setTimeout(() => {
      failed = true;
      reject(new HttpError(408, 'request body timed out'));
      req.destroy();
    }, deadlineMs);
    const finish = () => clearTimeout(timer);
    req.once('close', finish);
    const declared = Number(req.headers['content-length'] ?? 0);
    if (declared > maxBytes) {
      finish();
      reject(new HttpError(413, 'body too large'));
      req.resume();
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      if (failed) return;
      size += c.length;
      if (size > maxBytes) {
        failed = true;
        reject(new HttpError(413, 'body too large'));
        req.resume();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      finish();
      if (!failed) resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', e => {
      if (!failed) reject(e);
    });
  });
}

function clientIp(req: IncomingMessage): string {
  return req.socket.remoteAddress ?? 'unknown';
}

export interface ForgeServer {
  server: Server;
  service: ForgeService;
  crates: CrateForge;
  listen(port?: number, host?: string): Promise<{ host: string; port: number }>;
  close(): Promise<void>;
}

export function createForgeServer(o: ForgeServiceOptions): ForgeServer {
  const env: ForgeEnv = o.env;
  const service = new ForgeService(o);
  const crates = new CrateForge(service);
  const limiter = new RateLimiter(envInt(env, 'FORGE_RATE_LIMIT', 60, 1, 100000));
  const assetLimiter = new RateLimiter(envInt(env, 'FORGE_ASSET_RATE_LIMIT', 1200, 1, 1000000));
  const maxBody = envInt(env, 'FORGE_MAX_BODY', 16 * 1024, 256, 1024 * 1024);
  const bodyDeadline = envInt(env, 'FORGE_BODY_TIMEOUT_MS', 10_000, 500, 120_000);
  const maxJobs = envInt(env, 'FORGE_MAX_JOBS', 6, 1, 1000);
  let jobs = 0;
  const admit = async <R>(res: ServerResponse, job: (signal: AbortSignal) => Promise<R>): Promise<R> => {
    if (jobs >= maxJobs) throw Object.assign(new HttpError(503, 'forge is busy, try again shortly'), { retryAfterS: 5 });
    jobs++;
    const ac = new AbortController();
    const onClose = () => {
      if (!res.writableFinished) ac.abort();
    };
    res.once('close', onClose);
    try {
      return await job(ac.signal);
    } finally {
      jobs--;
      res.off('close', onClose);
    }
  };
  const log = o.log ?? (() => undefined);

  const readRequest = async (req: IncomingMessage): Promise<GenerateRequest> => {
    const rl = limiter.take(clientIp(req));
    if (!rl.ok) throw Object.assign(new HttpError(429, 'rate limit exceeded'), { retryAfterS: rl.retryAfterS });
    const ct = String(req.headers['content-type'] ?? '');
    if (ct && !ct.includes('json')) throw new HttpError(415, 'content-type must be application/json');
    const text = await readBody(req, maxBody, bodyDeadline);
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new HttpError(400, 'body is not valid JSON');
    }
    const valid = validateRequest(body);
    const request: GenerateRequest = { prompt: valid.prompt, noCache: valid.noCache };
    if (valid.generator) request.generator = valid.generator;
    if (valid.concept !== undefined) request.concept = valid.concept;
    if (valid.owner) request.owner = valid.owner;
    return request;
  };

  const streamJob = async <R>(res: ServerResponse, job: (onStatus: StatusCallback) => Promise<R>): Promise<void> => {
    res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
    const emit = (ev: ForgeEvent | CharacterEvent): void => {
      if (!res.writableEnded && !res.destroyed) res.write(`${JSON.stringify(ev)}\n`);
    };
    emit({ type: 'status', message: 'accepted', stage: 'accepted' });
    try {
      const result = await job((_m, ev) => emit(ev));
      emit({ type: 'done', result } as ForgeEvent | CharacterEvent);
    } catch (e) {
      emit({ type: 'error', message: scrubSecrets((e as Error).message ?? 'generation failed', env).slice(0, 300) });
    }
    res.end();
  };

  const handleGenerate = async (req: IncomingMessage, res: ServerResponse, stream: boolean): Promise<void> => {
    const request = await readRequest(req);
    await admit(res, async signal => {
      if (!stream) {
        sendJson(res, 200, await service.generate(request, undefined, signal));
        return;
      }
      await streamJob(res, onStatus => service.generate(request, onStatus, signal));
    });
  };

  const handleCharacter = async (req: IncomingMessage, res: ServerResponse, stream: boolean): Promise<void> => {
    const r = await readRequest(req);
    const request: CharacterRequest = { prompt: r.prompt, noCache: r.noCache === true };
    if (r.generator) request.generator = r.generator;
    if (r.owner) request.owner = r.owner;
    await admit(res, async signal => {
      if (!stream) {
        sendJson(res, 200, await service.generateCharacter(request, undefined, signal));
        return;
      }
      await streamJob(res, onStatus => service.generateCharacter(request, onStatus, signal));
    });
  };

  const handleCrate = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const rl = limiter.take(clientIp(req));
    if (!rl.ok) throw Object.assign(new HttpError(429, 'rate limit exceeded'), { retryAfterS: rl.retryAfterS });
    const ct = String(req.headers['content-type'] ?? '');
    if (ct && !ct.includes('json')) throw new HttpError(415, 'content-type must be application/json');
    const text = await readBody(req, maxBody, bodyDeadline);
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new HttpError(400, 'body is not valid JSON');
    }
    const request = validateCrateRequest(body);
    await admit(res, async signal => {
      res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
      const emit = (ev: CrateEvent): void => {
        if (!res.writableEnded && !res.destroyed) res.write(`${JSON.stringify(ev)}\n`);
      };
      emit({ type: 'stage', stage: 'opening', message: 'crate accepted' });
      try {
        emit({ type: 'done', result: await crates.deliver(request, emit, signal) });
      } catch (e) {
        emit({ type: 'error', message: scrubSecrets((e as Error).message ?? 'crate forge failed', env).slice(0, 300) });
      }
      res.end();
    });
  };

  const sendFile = (req: IncomingMessage, res: ServerResponse, file: string, type: string, cache: string): void => {
    let fd: number;
    try {
      fd = openSync(file, 'r');
    } catch {
      throw new HttpError(404, 'not found');
    }
    let size: number;
    try {
      size = fstatSync(fd).size;
    } catch {
      closeSync(fd);
      throw new HttpError(404, 'not found');
    }
    res.writeHead(200, { 'content-type': type, 'content-length': size, 'cache-control': cache });
    if (req.method === 'HEAD') {
      closeSync(fd);
      res.end();
      return;
    }
    const stream = createReadStream('', { fd, autoClose: true });
    pipeline(stream, res, err => {
      if (!err) return;
      stream.destroy();
      res.destroy();
      if ((err as NodeJS.ErrnoException).code !== 'ERR_STREAM_PREMATURE_CLOSE') log(`forge: asset stream failed: ${scrubSecrets(err.message, env)}`);
    });
  };

  const handleStarter = (req: IncomingMessage, res: ServerResponse, rest: string): void => {
    const rl = assetLimiter.take(clientIp(req));
    if (!rl.ok) throw new HttpError(429, 'rate limit exceeded');
    if (rest === '') {
      sendJson(res, 200, starterIndex());
      return;
    }
    const m = /^(weapons|characters)\/([a-z0-9][a-z0-9-]{0,63})\.glb$/.exec(rest);
    if (!m) throw new HttpError(404, 'not found');
    const entry = findStarter(m[1] === 'characters' ? 'character' : 'weapon', m[2]!);
    if (!entry || !existsSync(entry.file)) throw new HttpError(404, 'not found');
    sendFile(req, res, entry.file, 'model/gltf-binary', 'public, max-age=3600');
  };

  const handleAsset = (req: IncomingMessage, res: ServerResponse, name: string): void => {
    const rl = assetLimiter.take(clientIp(req));
    if (!rl.ok) throw new HttpError(429, 'rate limit exceeded');
    const m = /^([a-f0-9]{24})\.(glb|json)$/.exec(name);
    if (!m || !ASSET_ID_RE.test(m[1]!)) throw new HttpError(404, 'not found');
    const id = m[1]!;
    const file = m[2] === 'glb' ? service.store.glbPath(id) : service.store.statsPath(id);
    sendFile(req, res, file, m[2] === 'glb' ? 'model/gltf-binary' : 'application/json; charset=utf-8', 'public, max-age=31536000, immutable');
  };

  const server = createServer((req, res) => {
    cors(req, res);
    const url = new URL(req.url ?? '/', 'http://forge.local');
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const run = async (): Promise<void> => {
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }
      if (path === `${API}/health`) {
        if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method not allowed');
        sendJson(res, 200, service.health());
        return;
      }
      if (path === `${API}/generate`) {
        if (req.method !== 'POST') throw new HttpError(405, 'method not allowed');
        const s = url.searchParams.get('stream');
        await handleGenerate(req, res, s === '1' || s === 'true');
        return;
      }
      if (path === `${API}/character`) {
        if (req.method !== 'POST') throw new HttpError(405, 'method not allowed');
        const s = url.searchParams.get('stream');
        await handleCharacter(req, res, s === '1' || s === 'true');
        return;
      }
      if (path === `${API}/crate`) {
        if (req.method !== 'POST') throw new HttpError(405, 'method not allowed');
        await handleCrate(req, res);
        return;
      }
      if (path === `${API}/crate/status`) {
        if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method not allowed');
        sendJson(res, 200, crates.status());
        return;
      }
      if (path.startsWith(`${API}/crate/concept/`)) {
        if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method not allowed');
        const rl = assetLimiter.take(clientIp(req));
        if (!rl.ok) throw new HttpError(429, 'rate limit exceeded');
        const name = path.slice(`${API}/crate/concept/`.length);
        const file = crates.conceptPath(name);
        if (!file) throw new HttpError(404, 'not found');
        const ext = name.split('.').pop();
        sendFile(req, res, file, ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg', 'public, max-age=31536000, immutable');
        return;
      }
      if (path === `${API}/starter` || path.startsWith(`${API}/starter/`)) {
        if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method not allowed');
        handleStarter(req, res, path.slice(`${API}/starter`.length).replace(/^\//, ''));
        return;
      }
      if (path.startsWith(`${API}/assets/`)) {
        if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method not allowed');
        handleAsset(req, res, path.slice(`${API}/assets/`.length));
        return;
      }
      throw new HttpError(404, 'not found');
    };
    run().catch((e: unknown) => {
      const status = e instanceof HttpError ? e.status : e instanceof ValidationError ? 400 : 500;
      const retry = (e as { retryAfterS?: number }).retryAfterS;
      if ((status === 429 || status === 503) && retry && !res.headersSent) res.setHeader('retry-after', String(retry));
      const message = scrubSecrets(e instanceof Error ? e.message : 'internal error', env).slice(0, 300);
      if (status === 500) log(`forge: request failed: ${message}`);
      if (res.headersSent) {
        res.end();
        return;
      }
      sendJson(res, status, { error: message });
    });
  });
  server.requestTimeout = 0;
  server.headersTimeout = 30_000;

  return {
    server,
    service,
    crates,
    listen(port = 8787, host = '127.0.0.1') {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.off('error', reject);
          const a = server.address() as AddressInfo;
          resolve({ host: a.address, port: a.port });
        });
      });
    },
    close() {
      crates.close();
      service.close();
      return new Promise(resolve => {
        server.close(() => resolve());
        server.closeIdleConnections();
        setTimeout(() => server.closeAllConnections(), 2000).unref();
      });
    },
  };
}
