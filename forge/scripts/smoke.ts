import { parseArgs } from 'node:util';
import type { ForgeHealth } from '@oh/shared';
import { loadForgeEnv } from '../src/env.ts';
import { createForgeServer } from '../src/server.ts';

const { values } = parseArgs({ options: { prompt: { type: 'string' }, kind: { type: 'string' }, generator: { type: 'string' }, 'no-cache': { type: 'boolean' } } });
const env = loadForgeEnv();
const forge = createForgeServer({ env, log: m => console.log(`log: ${m}`) });
const addr = await forge.listen(0, '127.0.0.1');
const base = `http://127.0.0.1:${addr.port}`;
try {
  const health = (await (await fetch(`${base}/api/forge/health`)).json()) as ForgeHealth;
  console.log(`health: default=${health.defaultGenerator} ${health.generators.map(g => `${g.id}=${g.mode}`).join(' ')}`);
  if (values.prompt) {
    const route = values.kind === 'character' ? 'character' : 'generate';
    const body: Record<string, unknown> = { prompt: values.prompt, noCache: values['no-cache'] === true };
    if (values.generator) body.generator = values.generator;
    const res = await fetch(`${base}/api/forge/${route}?stream=1`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    let last: Record<string, unknown> | null = null;
    for (const line of (await res.text()).trim().split('\n')) {
      const ev = JSON.parse(line) as Record<string, unknown>;
      last = ev;
      if (ev.type === 'status') console.log(`event: ${String(ev.stage ?? '')} ${String(ev.message)}`);
    }
    if (last?.type !== 'done') throw new Error(`generation failed: ${JSON.stringify(last)}`);
    const result = last.result as Record<string, unknown>;
    const glb = await fetch(`${base}${String(result.glbUrl)}`);
    console.log(`done: generator=${String(result.generator)} mode=${String(result.mode)} tris=${String(result.tris)} cost=$${String(result.costUsd)} glb=${glb.status} ${(await glb.arrayBuffer()).byteLength} bytes`);
  }
} finally {
  await forge.close();
}
