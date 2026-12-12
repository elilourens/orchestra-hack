import type { CharacterEvent as ForgeCharacterEvent, CharacterResult as ForgeCharacterResult, ForgeEvent, ForgeHealth, GenerateResult } from '@oh/shared';
import type { ForgeRequest } from './types.ts';

export const FORGE_API = '/api/forge';

export class ForgeHttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function isForgeEvent(v: unknown): v is ForgeEvent {
  if (!v || typeof v !== 'object') return false;
  const t = (v as { type?: unknown }).type;
  return t === 'status' || t === 'done' || t === 'error';
}

export async function forgeHealth(base: string, signal?: AbortSignal): Promise<ForgeHealth | null> {
  try {
    const res = await fetch(`${base}${FORGE_API}/health`, { signal: signal ?? AbortSignal.timeout(2500) });
    if (!res.ok) return null;
    const body = (await res.json()) as ForgeHealth;
    return body && body.ok === true ? body : null;
  } catch {
    return null;
  }
}

export async function forgeStream(base: string, req: ForgeRequest, onEvent: (ev: ForgeEvent) => void, signal: AbortSignal): Promise<GenerateResult> {
  const res = await fetch(`${base}${FORGE_API}/generate?stream=1`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(req),
    signal,
  });
  if (!res.ok || !res.body) {
    let msg = `forge answered ${res.status}`;
    try {
      const j = (await res.json()) as { error?: string };
      if (j.error) msg = j.error;
    } catch {
      msg = `forge answered ${res.status}`;
    }
    throw new ForgeHttpError(res.status, msg);
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  let result: GenerateResult | null = null;
  let failure: string | null = null;
  const handle = (line: string): void => {
    const t = line.trim();
    if (!t) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(t);
    } catch {
      return;
    }
    if (!isForgeEvent(parsed)) return;
    onEvent(parsed);
    if (parsed.type === 'done') result = parsed.result;
    if (parsed.type === 'error') failure = parsed.message;
  };
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    let nl = buf.indexOf('\n');
    while (nl >= 0) {
      handle(buf.slice(0, nl));
      buf = buf.slice(nl + 1);
      nl = buf.indexOf('\n');
    }
  }
  handle(buf);
  if (result) return result;
  throw new ForgeHttpError(502, failure ?? 'forge stream ended without a result');
}

export async function forgeCharacterStream(base: string, req: { prompt: string; owner?: string }, onEvent: (ev: ForgeCharacterEvent) => void, signal: AbortSignal): Promise<ForgeCharacterResult> {
  const res = await fetch(`${base}${FORGE_API}/character?stream=1`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(req), signal });
  if (!res.ok || !res.body) {
    let msg = `forge answered ${res.status}`;
    try {
      const j = (await res.json()) as { error?: string };
      if (j.error) msg = j.error;
    } catch {
      msg = `forge answered ${res.status}`;
    }
    throw new ForgeHttpError(res.status, msg);
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  let result: ForgeCharacterResult | null = null;
  let failure: string | null = null;
  const handle = (line: string): void => {
    const t = line.trim();
    if (!t) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(t);
    } catch {
      return;
    }
    if (!isForgeEvent(parsed)) return;
    const ev = parsed as ForgeCharacterEvent;
    onEvent(ev);
    if (ev.type === 'done') result = ev.result;
    if (ev.type === 'error') failure = ev.message;
  };
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    let nl = buf.indexOf('\n');
    while (nl >= 0) {
      handle(buf.slice(0, nl));
      buf = buf.slice(nl + 1);
      nl = buf.indexOf('\n');
    }
  }
  handle(buf);
  if (result) return result;
  throw new ForgeHttpError(502, failure ?? 'forge stream ended without a result');
}
