import { createReadStream, existsSync, statSync } from 'node:fs';
import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ForgeEvent, GenerateRequest } from '@oh/shared';
import { ASSET_ID_RE } from './cache.ts';
import { type ForgeEnv, envInt, scrubSecrets } from './env.ts';
import { ForgeService, type ForgeServiceOptions, ValidationError, validateRequest } from './service.ts';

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

function readBody(req: IncomingMessage, maxBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length'] ?? 0);
    if (declared > maxBytes) {
      reject(new HttpError(413, 'body too large'));
      req.resume();
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let failed = false;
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
  listen(port?: number, host?: string): Promise<{ host: string; port: number }>;
  close(): Promise<void>;
}

export function createForgeServer(o: ForgeServiceOptions): ForgeServer {
  const env: ForgeEnv = o.env;
  const service = new ForgeService(o);
  const limiter = new RateLimiter(envInt(env, 'FORGE_RATE_LIMIT', 60, 1, 100000));
  const assetLimiter = new RateLimiter(envInt(env, 'FORGE_ASSET_RATE_LIMIT', 1200, 1, 1000000));
  const maxBody = envInt(env, 'FORGE_MAX_BODY', 16 * 1024, 256, 1024 * 1024);
  const log = o.log ?? (() => undefined);

  const handleGenerate = async (req: IncomingMessage, res: ServerResponse, stream: boolean): Promise<void> => {
    const rl = limiter.take(clientIp(req));
    if (!rl.ok) {
      res.setHeader('retry-after', String(rl.retryAfterS));
      throw new HttpError(429, 'rate limit exceeded');
    }
    const ct = String(req.headers['content-type'] ?? '');
    if (ct && !ct.includes('json')) throw new HttpError(415, 'content-type must be application/json');
    const text = await readBody(req, maxBody);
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
    if (!stream) {
      const result = await service.generate(request);
      sendJson(res, 200, result);
      return;
    }
    res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
    const emit = (ev: ForgeEvent): void => {
      if (!res.writableEnded && !res.destroyed) res.write(`${JSON.stringify(ev)}\n`);
    };
    emit({ type: 'status', message: 'accepted' });
    try {
      const result = await service.generate(request, m => emit({ type: 'status', message: m.slice(0, 300) }));
      emit({ type: 'done', result });
    } catch (e) {
      emit({ type: 'error', message: scrubSecrets((e as Error).message ?? 'generation failed', env).slice(0, 300) });
    }
    res.end();
  };

  const handleAsset = (req: IncomingMessage, res: ServerResponse, name: string): void => {
    const rl = assetLimiter.take(clientIp(req));
    if (!rl.ok) throw new HttpError(429, 'rate limit exceeded');
    const m = /^([a-f0-9]{24})\.(glb|json)$/.exec(name);
    if (!m || !ASSET_ID_RE.test(m[1]!)) throw new HttpError(404, 'not found');
    const id = m[1]!;
    const file = m[2] === 'glb' ? service.store.glbPath(id) : service.store.statsPath(id);
    if (!existsSync(file)) throw new HttpError(404, 'not found');
    const size = statSync(file).size;
    res.writeHead(200, {
      'content-type': m[2] === 'glb' ? 'model/gltf-binary' : 'application/json; charset=utf-8',
      'content-length': size,
      'cache-control': 'public, max-age=31536000, immutable',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    createReadStream(file).pipe(res);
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
      if (path.startsWith(`${API}/assets/`)) {
        if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method not allowed');
        handleAsset(req, res, path.slice(`${API}/assets/`.length));
        return;
      }
      throw new HttpError(404, 'not found');
    };
    run().catch((e: unknown) => {
      const status = e instanceof HttpError ? e.status : e instanceof ValidationError ? 400 : 500;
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
      service.close();
      return new Promise(resolve => {
        server.close(() => resolve());
        server.closeIdleConnections();
        setTimeout(() => server.closeAllConnections(), 2000).unref();
      });
    },
  };
}
