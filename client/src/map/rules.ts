import type { CollisionSpec, LightmapSpec } from '@oh/shared';

export type CollisionRole = 'skip' | 'collide' | 'collider';

export function roomOf(name: string): string {
  const i = name.indexOf('__');
  return i < 0 ? name : name.slice(0, i);
}

export function matKeyOf(name: string): string {
  const i = name.indexOf('__');
  if (i < 0) return '';
  return name.slice(i + 2).replace(/\.\d+$/, '');
}

export function compileExclude(spec: CollisionSpec): RegExp | null {
  if (!spec.excludePattern) return null;
  try {
    return new RegExp(spec.excludePattern);
  } catch {
    return null;
  }
}

export function collisionRole(name: string, userData: Record<string, unknown>, spec: CollisionSpec, pattern: RegExp | null): CollisionRole {
  const isCollider = !!spec.colliderFlag && !!userData[spec.colliderFlag];
  if (userData.nocol) return 'skip';
  for (const p of spec.excludePrefixes) if (name.startsWith(p)) return 'skip';
  if (pattern && pattern.test(matKeyOf(name))) return 'skip';
  if (spec.source === 'node' && spec.node) {
    return name === spec.node || name.startsWith(`${spec.node}`) ? 'collider' : 'skip';
  }
  if (spec.source === 'glb') return 'skip';
  return isCollider ? 'collider' : 'collide';
}

export function lightmapKey(name: string, userData: Record<string, unknown>, spec: LightmapSpec): string | null {
  if (spec.keyFrom === 'userData') {
    const k = userData[spec.userDataKey ?? 'lm'];
    if (typeof k === 'string' && k.length > 0) return k;
    return spec.defaultKey === 'NONE' ? null : spec.defaultKey;
  }
  const room = roomOf(name);
  const mapped = spec.roomKeys[room];
  if (mapped) return mapped;
  return spec.defaultKey === 'NONE' ? null : spec.defaultKey;
}

export function hiddenByPrefix(name: string, prefixes: readonly string[]): boolean {
  for (const p of prefixes) if (name.startsWith(p)) return true;
  return false;
}
