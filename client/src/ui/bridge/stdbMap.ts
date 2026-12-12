import { clampWeapon, normalizePrompt, presetWeapon, type WeaponStats } from '@oh/shared';
import type { MapId, MatchSummary, OwnedWeapon, PromptCacheHit, RoomMember } from './types.ts';

export interface PlayerLike {
  id: string;
  name: string;
  online: boolean;
  matchId: number;
  weaponId: bigint;
}

export interface MatchLike {
  id: number;
  mapId: string;
  mode?: string;
}

export interface WeaponLike {
  id: bigint;
  ownerId: string;
  isPreset: boolean;
  name: string;
  statsJson: string;
  glbUrl: string;
  generator: string;
  prompt: string;
}

export const STDB_MAX_PLAYERS = 16;

export function isMapId(v: string): v is MapId {
  return v === 'corgi-horror' || v === 'corgi-cafe';
}

export function parseStats(json: string, fallbackName: string): WeaponStats {
  try {
    const raw = JSON.parse(json) as unknown;
    return clampWeapon(raw && typeof raw === 'object' ? { name: fallbackName, ...(raw as Record<string, unknown>) } : { name: fallbackName });
  } catch {
    return presetWeapon('pistol');
  }
}

export function weaponKey(id: bigint): string {
  return `w:${id.toString()}`;
}

export function parseWeaponKey(key: string): bigint | null {
  const m = /^w:(\d{1,20})$/.exec(key);
  return m ? BigInt(m[1]!) : null;
}

export function toOwnedWeapon(w: WeaponLike): OwnedWeapon {
  return {
    id: weaponKey(w.id),
    name: w.name,
    stats: parseStats(w.statsJson, w.name),
    glbUrl: w.glbUrl,
    source: w.isPreset ? 'starter' : 'forged',
    prompt: w.prompt,
    generator: w.generator,
  };
}

export function ownedWeapons(rows: readonly WeaponLike[], me: string | null): OwnedWeapon[] {
  const mine = rows.filter(w => w.isPreset || (me !== null && w.ownerId === me));
  mine.sort((a, b) => {
    if (a.isPreset !== b.isPreset) return a.isPreset ? 1 : -1;
    return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
  });
  return mine.map(toOwnedWeapon);
}

export function matchSummaries(matches: readonly MatchLike[], players: readonly PlayerLike[]): MatchSummary[] {
  const out: MatchSummary[] = [];
  for (const m of matches) {
    if (!isMapId(m.mapId)) continue;
    const count = players.filter(p => p.online && p.matchId === m.id).length;
    out.push({ id: String(m.id), name: m.mapId === 'corgi-horror' ? 'Night Shift' : 'Corgi Cafe', mapId: m.mapId, mode: m.mode === 'pvp' || m.mode === 'zombies' || m.mode === 'mixed' ? m.mode : 'mixed', players: count, maxPlayers: STDB_MAX_PLAYERS, state: 'open' });
  }
  out.sort((a, b) => b.players - a.players || a.id.localeCompare(b.id));
  return out;
}

export function roomMembers(matchId: number, players: readonly PlayerLike[], me: string | null, ready: ReadonlySet<string>): RoomMember[] {
  const inMatch = players.filter(p => p.online && p.matchId === matchId);
  inMatch.sort((a, b) => a.id.localeCompare(b.id));
  return inMatch.map((p, i) => ({ id: p.id, name: p.name, ready: ready.has(p.id), isYou: p.id === me, isHost: i === 0 }));
}

export function promptHit(prompt: string, rows: readonly WeaponLike[], players: readonly PlayerLike[]): PromptCacheHit | null {
  const key = normalizePrompt(prompt);
  if (!key) return null;
  const same = rows.filter(w => !w.isPreset && normalizePrompt(w.prompt) === key);
  if (!same.length) return null;
  same.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const first = same[0]!;
  const by = players.find(p => p.id === first.ownerId)?.name ?? 'someone';
  return { by, uses: same.length, weaponId: weaponKey(first.id) };
}
