import { describe, expect, it } from 'vitest';
import {
  CRATE_ARCHETYPES,
  CRATE_COST,
  CRATE_MIN_ANIM_MS,
  CRATE_PHASE_FAILED,
  CRATE_PHASE_FORGING,
  CRATE_PHASE_READY,
  CRATE_PHASE_SUNK,
  CRATE_PHASE_TAKEN,
  CRATE_RANGE,
  CRATE_SPOTS,
  CRATE_STAGES,
  CRATE_TAKE_RANGE,
  type CrateOpenCheck,
  type CrateTakeCheck,
  crateActive,
  crateCombinations,
  crateInRange,
  crateOpenError,
  cratePayload,
  cratePrompt,
  crateReadyAt,
  crateSeed,
  crateSpot,
  crateStageFromMessage,
  crateStageIndex,
  crateTakeError,
  isCratePrompt,
  isCrateStage,
  validCrateConceptUrl,
} from '../src/index.ts';

const spot = CRATE_SPOTS['corgi-horror']![0]!;
const at = (dx: number, dz: number, dy = 0) => ({ x: spot.pos[0] + dx, y: spot.pos[1] + dy, z: spot.pos[2] + dz });

describe('crate prompt generator', () => {
  it('is deterministic per seed', () => {
    for (const seed of [0, 1, 42, 0xdeadbeef, 2 ** 32 - 1]) expect(cratePrompt(seed)).toEqual(cratePrompt(seed));
  });

  it('round-trips through isCratePrompt and keeps the archetype class', () => {
    for (let seed = 0; seed < 500; seed++) {
      const p = cratePrompt(seed * 7919 + 13);
      expect(isCratePrompt(p.prompt)).toBe(true);
      expect(CRATE_ARCHETYPES.find(a => a.label === p.archetype)?.cls).toBe(p.weaponClass);
      expect(p.prompt.length).toBeLessThan(200);
    }
  });

  it('spreads across the combination space', () => {
    expect(crateCombinations()).toBeGreaterThanOrEqual(5000);
    const seen = new Set<string>();
    const classes = new Set<string>();
    for (let seed = 0; seed < 400; seed++) {
      const p = cratePrompt(crateSeed(['spread', seed]));
      seen.add(p.prompt);
      classes.add(p.weaponClass);
    }
    expect(seen.size).toBeGreaterThan(380);
    expect(classes.size).toBe(6);
  });

  it('rejects anything not built from the word lists', () => {
    const p = cratePrompt(7).prompt;
    for (const bad of ['', 'a gun', `${p} and a nuke`, p.replace(' made of ', ' made from '), p.toUpperCase(), 'x'.repeat(500)]) expect(isCratePrompt(bad)).toBe(false);
  });

  it('keeps the word lists original', () => {
    const words = [...CRATE_ARCHETYPES.map(a => a.label), cratePrompt(1).prompt].join(' ').toLowerCase();
    for (const banned of ['teddy', 'mystery box', 'jingle', 'ray gun', 'pack-a-punch']) expect(words).not.toContain(banned);
  });
});

describe('crate seeds and payloads', () => {
  it('derives a stable u32 seed', () => {
    const a = crateSeed([1n, 'abc', 3, 0]);
    expect(a).toBe(crateSeed([1n, 'abc', 3, 0]));
    expect(a).not.toBe(crateSeed([1n, 'abc', 3, 1]));
    expect(Number.isInteger(a) && a >= 0 && a < 2 ** 32).toBe(true);
  });

  it('binds use, seed, prompt and stats into the receipt payload', () => {
    const base = cratePayload(5n, 9, 'p', '{}');
    expect(base.startsWith('crate\n')).toBe(true);
    expect(cratePayload('5', 9, 'p', '{}')).toBe(base);
    expect(cratePayload(6n, 9, 'p', '{}')).not.toBe(base);
    expect(cratePayload(5n, 10, 'p', '{}')).not.toBe(base);
    expect(cratePayload(5n, 9, 'q', '{}')).not.toBe(base);
    expect(cratePayload(5n, 9, 'p', '{"a":1}')).not.toBe(base);
    expect(base).not.toBe('{}');
  });
});

describe('crate stages', () => {
  it('orders stages and maps forge messages onto them', () => {
    expect(CRATE_STAGES.map(crateStageIndex)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(isCrateStage('queued')).toBe(true);
    expect(isCrateStage('optimize')).toBe(false);
    expect(crateStageFromMessage('concept painted (flux)', 'concept')).toBe('concept');
    expect(crateStageFromMessage('generating with img3d-fal', 'generate')).toBe('queued');
    expect(crateStageFromMessage('fal upload', 'generate')).toBe('queued');
    expect(crateStageFromMessage('fal queued (queue 2)', 'generate')).toBe('queued');
    expect(crateStageFromMessage('fal in_progress', 'generate')).toBe('in_progress');
    expect(crateStageFromMessage('fal completed', 'generate')).toBe('download');
    expect(crateStageFromMessage('fal mesh 90000 -> 12000 tris', 'optimize')).toBe('download');
    expect(crateStageFromMessage('done: weapon.glb', 'done')).toBe('done');
    expect(crateStageFromMessage('validating stats', 'validate')).toBeNull();
  });

  it('only accepts forge-hosted concept urls', () => {
    expect(validCrateConceptUrl('')).toBe(true);
    expect(validCrateConceptUrl('/api/forge/crate/concept/0123456789abcdef01234567.png')).toBe(true);
    for (const bad of ['https://evil.example/x.png', '/api/forge/crate/concept/../../etc.png', '/api/forge/crate/concept/0123456789abcdef01234567.svg', 'javascript:alert(1)']) expect(validCrateConceptUrl(bad)).toBe(false);
  });

  it('marks forging and ready as active', () => {
    expect([CRATE_PHASE_FORGING, CRATE_PHASE_READY, CRATE_PHASE_TAKEN, CRATE_PHASE_SUNK, CRATE_PHASE_FAILED].map(crateActive)).toEqual([true, true, false, false, false]);
  });
});

describe('open_crate validation', () => {
  const ok: CrateOpenCheck = { inMatch: true, alive: true, spot, pos: at(1, 0), busy: false, openerBusy: false, cooldownLeftMs: 0, points: CRATE_COST, cost: CRATE_COST };

  it('accepts a valid open', () => {
    expect(crateOpenError(ok)).toBeNull();
    expect(crateOpenError({ ...ok, cost: 0, points: 0 })).toBeNull();
  });

  it('rejects each failure in order', () => {
    expect(crateOpenError({ ...ok, inMatch: false })).toBe('not in a match');
    expect(crateOpenError({ ...ok, spot: undefined })).toBe('no crate there');
    expect(crateOpenError({ ...ok, alive: false })).toBe('you are dead');
    expect(crateOpenError({ ...ok, pos: null })).toBe('you are dead');
    expect(crateOpenError({ ...ok, pos: at(CRATE_RANGE + 0.1, 0) })).toBe('too far from the crate');
    expect(crateOpenError({ ...ok, pos: at(0, 0, 3) })).toBe('too far from the crate');
    expect(crateOpenError({ ...ok, pos: { x: Number.NaN, y: 0, z: 0 } })).toBe('too far from the crate');
    expect(crateOpenError({ ...ok, busy: true })).toBe('the crate is already open');
    expect(crateOpenError({ ...ok, openerBusy: true })).toBe('you already have a crate open');
    expect(crateOpenError({ ...ok, cooldownLeftMs: 2500 })).toBe('the crate is cooling down (3s)');
    expect(crateOpenError({ ...ok, points: CRATE_COST - 1 })).toBe(`need ${CRATE_COST} points`);
  });
});

describe('take_crate validation', () => {
  const ok: CrateTakeCheck = { isOpener: true, phase: CRATE_PHASE_READY, nowMs: 10_000, readyAtMs: 9_000, expiresAtMs: 21_000, alive: true, spot, pos: at(0, 2) };

  it('accepts the opener inside the window', () => {
    expect(crateTakeError(ok)).toBeNull();
    expect(crateTakeError({ ...ok, pos: at(CRATE_TAKE_RANGE - 0.05, 0) })).toBeNull();
  });

  it('rejects strangers, wrong phases, early, late, dead and far takers', () => {
    expect(crateTakeError({ ...ok, isOpener: false })).toBe('not your crate');
    expect(crateTakeError({ ...ok, phase: CRATE_PHASE_FORGING })).toBe('still forging');
    expect(crateTakeError({ ...ok, phase: CRATE_PHASE_TAKEN })).toBe('nothing to take');
    expect(crateTakeError({ ...ok, phase: CRATE_PHASE_SUNK })).toBe('nothing to take');
    expect(crateTakeError({ ...ok, nowMs: 8_999 })).toBe('still forging');
    expect(crateTakeError({ ...ok, nowMs: 21_001 })).toBe('the weapon sank back');
    expect(crateTakeError({ ...ok, alive: false })).toBe('you are dead');
    expect(crateTakeError({ ...ok, pos: at(CRATE_TAKE_RANGE + 0.1, 0) })).toBe('too far from the crate');
  });

  it('holds the reveal for the cosmetic minimum', () => {
    expect(crateReadyAt(1_000, 1_500)).toBe(1_000 + CRATE_MIN_ANIM_MS);
    expect(crateReadyAt(1_000, 60_000)).toBe(60_000);
  });
});

describe('crate spots', () => {
  it('places one or two crates on each map and refuses unknown maps or indices', () => {
    for (const list of Object.values(CRATE_SPOTS)) {
      expect(list.length).toBeGreaterThanOrEqual(1);
      expect(list.length).toBeLessThanOrEqual(2);
    }
    expect(crateSpot('corgi-horror', 0)).toBe(spot);
    expect(crateSpot('corgi-horror', 9)).toBeUndefined();
    expect(crateSpot('corgi-horror', -1)).toBeUndefined();
    expect(crateSpot('corgi-horror', 0.5)).toBeUndefined();
    expect(crateSpot('__proto__', 0)).toBeUndefined();
    expect(crateSpot('nowhere', 0)).toBeUndefined();
    expect(crateInRange(spot, at(0, 0), 0.1)).toBe(true);
  });
});
