import { describe, expect, it } from 'vitest';
import { presetWeapon } from '@oh/shared';
import { matchSummaries, ownedWeapons, parseStats, parseWeaponKey, promptHit, roomMembers, weaponKey, type PlayerLike, type WeaponLike } from '../src/ui/bridge/stdbMap.ts';

const players: PlayerLike[] = [
  { id: 'aa', name: 'Mochi', online: true, matchId: 1, weaponId: 1n },
  { id: 'bb', name: 'Biscuit', online: true, matchId: 1, weaponId: 2n },
  { id: 'cc', name: 'Ghost', online: false, matchId: 1, weaponId: 1n },
  { id: 'dd', name: 'Toast', online: true, matchId: 0, weaponId: 1n },
];

const rifle = presetWeapon('rifle');
const weapons: WeaponLike[] = [
  { id: 1n, ownerId: 'srv', isPreset: true, name: 'Corgi P9', statsJson: JSON.stringify(presetWeapon('pistol')), glbUrl: '', generator: 'preset:pistol', prompt: '' },
  { id: 5n, ownerId: 'aa', isPreset: false, name: 'Bone Saw', statsJson: JSON.stringify({ ...rifle, name: 'Bone Saw' }), glbUrl: '/api/forge/assets/abc.glb', generator: 'kit', prompt: 'Rusty  bone saw' },
  { id: 7n, ownerId: 'bb', isPreset: false, name: 'Saw Two', statsJson: '{"damage": 9999}', glbUrl: '', generator: 'kit', prompt: 'rusty bone saw' },
  { id: 9n, ownerId: 'aa', isPreset: false, name: 'Broken', statsJson: 'not json', glbUrl: '', generator: 'kit', prompt: 'x' },
];

describe('stdb row mapping', () => {
  it('counts only online players per match and skips unknown maps', () => {
    const list = matchSummaries([{ id: 1, mapId: 'corgi-horror' }, { id: 2, mapId: 'corgi-cafe' }, { id: 3, mapId: 'moon' }], players);
    expect(list.map(m => [m.id, m.players])).toEqual([['1', 2], ['2', 0]]);
    expect(list[0]!.mapId).toBe('corgi-horror');
  });

  it('lists presets and my weapons only, newest forged first', () => {
    const mine = ownedWeapons(weapons, 'aa');
    expect(mine.map(w => w.id)).toEqual(['w:9', 'w:5', 'w:1']);
    expect(mine.find(w => w.id === 'w:1')!.source).toBe('starter');
    expect(mine.find(w => w.id === 'w:5')!.stats.name).toBe('Bone Saw');
  });

  it('clamps stats and survives bad JSON', () => {
    expect(parseStats('{"damage": 9999}', 'x').damage).toBeLessThanOrEqual(95);
    expect(parseStats('nope', 'x').weaponClass).toBe('pistol');
  });

  it('round-trips weapon keys', () => {
    expect(parseWeaponKey(weaponKey(42n))).toBe(42n);
    expect(parseWeaponKey('preset:rifle')).toBeNull();
  });

  it('finds the first forger of a normalized prompt', () => {
    expect(promptHit('rusty bone SAW', weapons, players)).toEqual({ by: 'Mochi', uses: 2, weaponId: 'w:5' });
    expect(promptHit('something new', weapons, players)).toBeNull();
  });

  it('builds room members with a stable host and local ready flags', () => {
    const members = roomMembers(1, players, 'bb', new Set(['bb']));
    expect(members.map(m => [m.name, m.isHost, m.isYou, m.ready])).toEqual([
      ['Mochi', true, false, false],
      ['Biscuit', false, true, true],
    ]);
  });
});
