import type { CharacterResult, ForgeHealth, GenerateResult, GeneratorId, WeaponStats } from '@oh/shared';
import type { Game } from '../game/game.ts';
import { rememberForgedWeapon } from '../range/owned.ts';

export interface ForgedWeapon {
  weaponId: string;
  stats: WeaponStats;
  glbUrl: string;
  generator: GeneratorId;
  mode: 'live' | 'mock';
  cached: boolean;
  fallbackFrom: GeneratorId[];
  fit: GenerateResult['fit'];
  forgeStats: WeaponStats;
  receipt: string;
}

export async function forgeHealth(base: string): Promise<ForgeHealth | null> {
  try {
    const r = await fetch(`${base}/api/forge/health`);
    if (!r.ok) return null;
    return (await r.json()) as ForgeHealth;
  } catch {
    return null;
  }
}

export async function forgeAndEquip(game: Game, base: string, prompt: string, generator?: GeneratorId, onStatus?: (s: string) => void): Promise<ForgedWeapon> {
  onStatus?.('forging');
  const body: Record<string, unknown> = { prompt, owner: game.net.localId };
  if (generator) body.generator = generator;
  const r = await fetch(`${base}/api/forge/generate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`forge returned ${r.status}`);
  const res = (await r.json()) as GenerateResult;
  onStatus?.('registering');
  const row = await game.net.registerWeapon(res.stats.name, res.stats, res.glbUrl, res.generator, prompt, res.receipt ?? '');
  rememberForgedWeapon(row.stats, res.glbUrl, res.attach ? res.attach.muzzle : null);
  onStatus?.('equipping');
  await game.net.equipWeapon(row.id);
  const deadline = performance.now() + 15000;
  while (performance.now() < deadline) {
    if (game.glbUrl === res.glbUrl) break;
    await new Promise(r2 => setTimeout(r2, 50));
  }
  if (game.glbUrl !== res.glbUrl) throw new Error('weapon GLB did not load');
  onStatus?.('ready');
  return {
    weaponId: row.id.toString(),
    stats: row.stats,
    glbUrl: res.glbUrl,
    generator: res.generator,
    mode: res.mode,
    cached: res.cached,
    fallbackFrom: res.fallbackFrom,
    fit: res.fit,
    forgeStats: res.stats,
    receipt: res.receipt ?? '',
  };
}

export async function forgeAndWearCharacter(game: Game, base: string, prompt: string, generator?: GeneratorId): Promise<CharacterResult> {
  const body: Record<string, unknown> = { prompt, owner: game.net.localId };
  if (generator) body.generator = generator;
  const r = await fetch(`${base}/api/forge/character`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`forge returned ${r.status}`);
  const res = (await r.json()) as CharacterResult;
  await game.net.registerCharacter(res.name, res.glbUrl, res.generator, prompt, true, res.receipt ?? '');
  const deadline = performance.now() + 5000;
  while (performance.now() < deadline) {
    if (game.net.me?.characterUrl === res.glbUrl) break;
    await new Promise(r2 => setTimeout(r2, 50));
  }
  if (game.net.me?.characterUrl !== res.glbUrl) throw new Error('character was not equipped');
  return res;
}
