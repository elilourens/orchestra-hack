import { PerspectiveCamera, Scene } from 'three';
import { describe, expect, it } from 'vitest';
import { ZOMBIE_STATE_DEAD, ZOMBIE_STATE_WALK } from '@oh/shared';
import { InterpBuffer } from '../src/net/interp.ts';
import type { ZombieView } from '../src/net/net.ts';
import { HORDE_CAPACITY, Horde } from '../src/zombies/horde.ts';

function zombie(id: number, x: number, z: number, state = ZOMBIE_STATE_WALK): ZombieView {
  return { id: String(id), matchId: 1, hp: 50, maxHp: 50, speed: 2, state, kind: id % 4, buf: new InterpBuffer(), deadAtMs: 0, x, y: 0, z };
}

describe('horde', () => {
  it('tracks positions, flashes and drops zombies that leave', () => {
    const scene = new Scene();
    const horde = new Horde(scene, { mode: 'procedural' });
    const cam = new PerspectiveCamera(70, 16 / 9, 0.1, 100);
    const zs = [zombie(1, 0, -5), zombie(2, 3, -8), zombie(3, -2, -30, ZOMBIE_STATE_DEAD)];
    horde.update(zs, 1000, 1 / 60, cam);
    expect(horde.lod).toBe('procedural');
    expect(horde.visible).toBe(3);
    expect(horde.positions.map(p => p.id)).toEqual(['1', '2', '3']);
    expect(horde.positions[2]!.dead).toBe(true);
    expect(horde.positions[1]!.x).toBe(3);
    horde.flash('2');
    horde.flash('missing');
    horde.update(zs.slice(0, 1), 1016, 1 / 60, cam);
    expect(horde.visible).toBe(1);
    expect(horde.positions.map(p => p.id)).toEqual(['1']);
    horde.dispose(scene);
    expect(scene.children.length).toBe(0);
  });

  it('caps the rendered horde at capacity', () => {
    const scene = new Scene();
    const horde = new Horde(scene, { mode: 'procedural' });
    const zs: ZombieView[] = [];
    for (let i = 0; i < HORDE_CAPACITY + 10; i++) zs.push(zombie(i, i, 0));
    horde.update(zs, 1000, 1 / 60);
    expect(horde.visible).toBe(HORDE_CAPACITY);
    expect(horde.positions.length).toBe(HORDE_CAPACITY);
    horde.dispose(scene);
  });
});
