import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface ForgeKeys {
  anthropic: string | null;
  fal: string | null;
  openai: string | null;
}

export interface ForgeEnv {
  vars: Readonly<Record<string, string | undefined>>;
  keys: ForgeKeys;
  envFile: string;
  envFileFound: boolean;
}

export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const body = line.startsWith('export ') ? line.slice(7).trim() : line;
    const eq = body.indexOf('=');
    if (eq <= 0) continue;
    const key = body.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = body.slice(eq + 1).trim();
    if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) value = value.slice(1, -1);
    out[key] = value;
  }
  return out;
}

export function envFilePath(processEnv: Readonly<Record<string, string | undefined>>): string {
  const dir = (processEnv.PW_ENV_DIR ?? '').trim() || join(homedir(), '.config', 'prompt-wars');
  return join(dir.replace(/^~(?=$|\/)/, homedir()), 'forge.env');
}

function keyOf(file: Record<string, string>, name: string): string | null {
  const v = (file[name] ?? '').trim();
  return v.length > 0 ? v : null;
}

export function loadForgeEnv(processEnv: Readonly<Record<string, string | undefined>> = process.env): ForgeEnv {
  const envFile = envFilePath(processEnv);
  let file: Record<string, string> = {};
  let found = false;
  if (existsSync(envFile)) {
    try {
      file = parseEnvFile(readFileSync(envFile, 'utf8'));
      found = true;
    } catch {
      file = {};
    }
  }
  return {
    vars: { ...processEnv },
    keys: { anthropic: keyOf(file, 'ANTHROPIC_API_KEY'), fal: keyOf(file, 'FAL_KEY'), openai: keyOf(file, 'OPENAI_API_KEY') },
    envFile,
    envFileFound: found,
  };
}

export function makeEnv(vars: Record<string, string | undefined> = {}, keys: Partial<ForgeKeys> = {}): ForgeEnv {
  return { vars, keys: { anthropic: keys.anthropic ?? null, fal: keys.fal ?? null, openai: keys.openai ?? null }, envFile: '', envFileFound: false };
}

export function envStr(env: ForgeEnv, name: string, fallback: string): string {
  const v = (env.vars[name] ?? '').trim();
  return v.length > 0 ? v : fallback;
}

export function envInt(env: ForgeEnv, name: string, fallback: number, lo: number, hi: number): number {
  const raw = (env.vars[name] ?? '').trim();
  const n = Number(raw);
  if (!raw || !Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, Math.round(n)));
}

export function envBool(env: ForgeEnv, name: string, fallback: boolean): boolean {
  const v = (env.vars[name] ?? '').trim().toLowerCase();
  if (v === '1' || v === 'true' || v === 'yes' || v === 'on') return true;
  if (v === '0' || v === 'false' || v === 'no' || v === 'off') return false;
  return fallback;
}

export function stripControl(s: string): string {
  let out = '';
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    out += c < 32 || c === 127 ? ' ' : ch;
  }
  return out;
}

export function isMock(env: ForgeEnv): boolean {
  return envBool(env, 'FORGE_MOCK', false);
}

export function scrubSecrets(msg: string, env: ForgeEnv): string {
  let out = msg;
  for (const k of [env.keys.anthropic, env.keys.fal, env.keys.openai]) {
    if (k && k.length >= 6) out = out.split(k).join('***');
  }
  return out
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, 'sk-***')
    .replace(/(Key |Bearer |x-api-key: ?)[A-Za-z0-9._:-]{12,}/gi, '$1***');
}
