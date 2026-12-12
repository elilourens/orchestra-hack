import { describe, expect, it } from 'vitest';
import { STAMINA_MAX, ZOMBIE_ATTACK_COOLDOWN_MS, decodeNav, encodeNav, nodeAtCell, waveSpec, type NavGrid, type ServerMap } from '@oh/shared';
import { MOVE_WINDOW_MS, newMoveWindow, speedLimit, trackMove, validCharacterUrl, validGlbUrl } from '../src/logic.ts';
import { chooseTarget, decodePath, encodePath, pickZombieSpawn, stepZombie, type ZombieBrain } from '../src/zombies.ts';

function open(w: number, h: number): NavGrid {
  const nodes: { ix: number; iz: number; y: number; mask: number }[] = [];
  for (let x = 0; x < w; x++) for (let z = 0; z < h; z++) nodes.push({ ix: x, iz: z, y: 0, mask: (x < w - 1 ? 1 : 0) | (x > 0 ? 2 : 0) | (z < h - 1 ? 4 : 0) | (z > 0 ? 8 : 0) });
  return decodeNav(encodeNav(0.5, nodes));
}

const brain = (g: NavGrid, x: number, z: number): ZombieBrain => ({ node: nodeAtCell(g, Math.round(x / 0.5), Math.round(z / 0.5), 0), path: [], pathIdx: 0, target: '', repathAt: 0, lastAttackAt: -1e9 });

describe('zombie steering', () => {
  const g = open(40, 40);

  it('walks toward the target at its speed and stays on the grid', () => {
    const body = { x: 1, y: 0, z: 1, yaw: 0, speed: 2 };
    const b = brain(g, 1, 1);
    const target = { id: 'p', x: 15, y: 0, z: 15 };
    let t = 0;
    for (let i = 0; i < 50; i++) stepZombie(g, body, b, target, [], (t += 100), 0.1, 1);
    const travelled = Math.hypot(body.x - 1, body.z - 1);
    expect(travelled).toBeGreaterThan(8);
    expect(travelled).toBeLessThanOrEqual(10.01);
    expect(Math.hypot(target.x - body.x, target.z - body.z)).toBeLessThan(Math.hypot(14, 14));
  });

  it('attacks in range on a cooldown instead of moving', () => {
    const body = { x: 5, y: 0, z: 5, yaw: 0, speed: 2 };
    const b = brain(g, 5, 5);
    const target = { id: 'p', x: 5.8, y: 0, z: 5 };
    const a = stepZombie(g, body, b, target, [], 10000, 0.1, 1);
    expect(a.attack).toBe(true);
    expect(a.moved).toBe(false);
    expect(stepZombie(g, body, b, target, [], 10000 + ZOMBIE_ATTACK_COOLDOWN_MS - 1, 0.1, 1).attack).toBe(false);
    expect(stepZombie(g, body, b, target, [], 10000 + ZOMBIE_ATTACK_COOLDOWN_MS, 0.1, 1).attack).toBe(true);
  });

  it('separates from crowding zombies', () => {
    const body = { x: 5, y: 0, z: 5, yaw: 0, speed: 2 };
    const b = brain(g, 5, 5);
    stepZombie(g, body, b, { id: 'p', x: 5, y: 0, z: 15 }, [{ x: 5.3, z: 5 }], 0, 0.1, 1);
    expect(body.x).toBeLessThan(5);
  });

  it('keeps the current target unless another is much closer', () => {
    const body = { x: 0, y: 0, z: 0, yaw: 0, speed: 2 };
    const a = { id: 'a', x: 5, y: 0, z: 0 };
    const b = { id: 'b', x: 4, y: 0, z: 0 };
    expect(chooseTarget(body, 'a', [a, b])?.id).toBe('a');
    expect(chooseTarget(body, 'a', [{ ...a, x: 12 }, b])?.id).toBe('b');
    expect(chooseTarget(body, '', [])).toBeNull();
  });

  it('round-trips stored paths', () => {
    expect(decodePath(encodePath([3, 14, 159]))).toEqual([3, 14, 159]);
    expect(decodePath('')).toEqual([]);
  });

  it('spawns away from players when it can', () => {
    const map = { zombieSpawns: [[0, 0, 0], [20, 0, 20]] } as unknown as ServerMap;
    for (let s = 0; s < 10; s++) expect(pickZombieSpawn(map, [{ id: 'p', x: 1, y: 0, z: 1 }], s)).toEqual([20, 0, 20]);
  });
});

describe('waves', () => {
  it('scale count, health and speed with the wave and the player count', () => {
    const w1 = waveSpec(1, 1);
    const w5 = waveSpec(5, 1);
    expect(w5.count).toBeGreaterThan(w1.count);
    expect(w5.hp).toBeGreaterThan(w1.hp);
    expect(w5.speed).toBeGreaterThan(w1.speed);
    expect(waveSpec(1, 4).count).toBeGreaterThan(w1.count);
    expect(waveSpec(200, 8).speed).toBeLessThanOrEqual(3.9);
  });
});

describe('server movement window', () => {
  const run = (speed: number, secs: number, crouch = false) => {
    const w = newMoveWindow();
    const verdicts: string[] = [];
    for (let t = 0; t < secs * 1000; t += 33) verdicts.push(trackMove(w, speed * 0.033, 33, crouch, true).verdict);
    return { w, tooFast: verdicts.filter(v => v === 'too_fast').length };
  };

  it('accepts walking forever and sprinting while stamina lasts', () => {
    expect(run(4.6, 20).tooFast).toBe(0);
    const s = run(7.2, 4);
    expect(s.tooFast).toBe(0);
    expect(s.w.stamina).toBeLessThan(STAMINA_MAX);
  });

  it('rejects sprinting after stamina and its slack run out', () => {
    expect(run(7.2, 12).tooFast).toBeGreaterThan(0);
  });

  it('limits crouched movement', () => {
    expect(run(2.4, 3, true).tooFast).toBe(0);
    expect(run(5, 3, true).tooFast).toBeGreaterThan(0);
  });

  it('regenerates after the delay', () => {
    const w = newMoveWindow();
    for (let t = 0; t < 3000; t += 33) trackMove(w, 7 * 0.033, 33, false, true);
    const low = w.stamina;
    for (let t = 0; t < 4000; t += 33) trackMove(w, 0, 33, false, true);
    expect(w.stamina).toBeGreaterThan(low);
    expect(speedLimit({ ...w, winMs: MOVE_WINDOW_MS })).toBeGreaterThan(7);
  });
});

describe('asset urls', () => {
  it('accept forge assets and starter paths only', () => {
    expect(validGlbUrl('/api/forge/assets/9715562dd00778c0551efd42.glb')).toBe(true);
    expect(validGlbUrl('/api/forge/starter/weapons/bonesaw-shotgun.glb')).toBe(true);
    expect(validGlbUrl('https://evil.example/x.glb')).toBe(false);
    expect(validCharacterUrl('/api/forge/starter/characters/night-shift-nurse.glb')).toBe(true);
    expect(validCharacterUrl('/api/forge/assets/../x.glb')).toBe(false);
  });
});
