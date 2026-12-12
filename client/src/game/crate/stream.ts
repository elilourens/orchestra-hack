import type { CrateDelivery, CrateEvent, CrateRequest } from '@oh/shared';

export function parseCrateLine(line: string): CrateEvent | null {
  const t = line.trim();
  if (!t) return null;
  try {
    const ev = JSON.parse(t) as CrateEvent;
    return ev && typeof ev === 'object' && (ev.type === 'stage' || ev.type === 'done' || ev.type === 'error') ? ev : null;
  } catch {
    return null;
  }
}

export async function forgeCrate(base: string, req: CrateRequest, onStage: (ev: Extract<CrateEvent, { type: 'stage' }>) => void, signal?: AbortSignal): Promise<CrateDelivery> {
  const res = await fetch(`${base}/api/forge/crate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(req),
    ...(signal ? { signal } : {}),
  });
  if (!res.ok || !res.body) {
    let msg = `forge returned ${res.status}`;
    try {
      const j = (await res.json()) as { error?: string };
      if (j.error) msg = j.error;
    } catch {
      msg = `forge returned ${res.status}`;
    }
    throw new Error(msg);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buf += dec.decode(value, { stream: true });
    let nl = buf.indexOf('\n');
    while (nl >= 0) {
      const ev = parseCrateLine(buf.slice(0, nl));
      buf = buf.slice(nl + 1);
      nl = buf.indexOf('\n');
      if (!ev) continue;
      if (ev.type === 'stage') onStage(ev);
      else if (ev.type === 'done') return ev.result;
      else throw new Error(ev.message);
    }
    if (done) break;
  }
  const tail = parseCrateLine(buf);
  if (tail?.type === 'done') return tail.result;
  if (tail?.type === 'error') throw new Error(tail.message);
  throw new Error('the forge closed the crate stream early');
}
