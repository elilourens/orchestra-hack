import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { type ForgeEnv, envStr } from './env.ts';
import type { CostEntry, CostLog } from './types.ts';

export function costLogPath(env: ForgeEnv): string {
  return envStr(env, 'FORGE_COST_LOG', join(homedir(), '.local', 'state', 'corgi-forge', 'cost.jsonl'));
}

export class JsonlCostLog implements CostLog {
  readonly path: string;
  readonly entries: CostEntry[] = [];
  constructor(path: string) {
    this.path = path;
  }
  record(entry: CostEntry): void {
    this.entries.push(entry);
    if (this.entries.length > 200) this.entries.shift();
    const line = {
      t: new Date().toISOString(),
      generator: entry.generator,
      model: entry.model,
      mode: entry.mode,
      usd: Math.round(entry.usd * 1e6) / 1e6,
      ms: Math.round(entry.ms),
      tokensIn: entry.tokensIn,
      tokensOut: entry.tokensOut,
      cached: entry.cached,
      ok: entry.ok,
      ...(entry.note ? { note: entry.note.slice(0, 200) } : {}),
    };
    try {
      mkdirSync(dirname(this.path), { recursive: true });
      appendFileSync(this.path, `${JSON.stringify(line)}\n`);
    } catch {
      return;
    }
  }
}

export class MemoryCostLog implements CostLog {
  readonly entries: CostEntry[] = [];
  record(entry: CostEntry): void {
    this.entries.push(entry);
  }
}

export function loggedSpend(path: string, filter: (row: Record<string, unknown>) => boolean = () => true): number {
  if (!existsSync(path)) return 0;
  let total = 0;
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line) as Record<string, unknown>;
      if (row.mode === 'live' && typeof row.usd === 'number' && filter(row)) total += row.usd;
    } catch {
      continue;
    }
  }
  return Math.round(total * 1e6) / 1e6;
}
