import { describe, expect, it } from 'vitest';
import { ammoState, hpBand, vignetteOpacity } from '../src/ui/screens/hud.ts';
import { outcomeHeadline, sortScores } from '../src/ui/screens/overlays.ts';
import type { ScoreRow } from '../src/ui/game/types.ts';

describe('hud helpers', () => {
  it('bands health by fraction of max', () => {
    expect(hpBand(100, 100)).toBe('hi');
    expect(hpBand(45, 100)).toBe('mid');
    expect(hpBand(30, 100)).toBe('mid');
    expect(hpBand(29, 100)).toBe('lo');
    expect(hpBand(70, 140)).toBe('mid');
  });

  it('shows the vignette only below 35 percent and never when dead', () => {
    expect(vignetteOpacity(100, 100)).toBe(0);
    expect(vignetteOpacity(35, 100)).toBe(0);
    expect(vignetteOpacity(17.5, 100)).toBeCloseTo(0.43, 2);
    expect(vignetteOpacity(1, 100)).toBeGreaterThan(0.8);
    expect(vignetteOpacity(0, 100)).toBe(0);
  });

  it('flags low and empty magazines', () => {
    expect(ammoState(30, 30)).toBe('ok');
    expect(ammoState(7, 30)).toBe('low');
    expect(ammoState(0, 30)).toBe('empty');
  });
});

describe('overlay helpers', () => {
  const row = (name: string, kills: number, zombieKills: number, deaths: number): ScoreRow => ({ id: name, name, kills, deaths, zombieKills, ping: 40, isYou: false, alive: true });

  it('sorts the scoreboard by total kills, then fewer deaths', () => {
    const out = sortScores([row('a', 1, 1, 0), row('b', 3, 0, 2), row('c', 0, 3, 1), row('d', 5, 5, 9)]);
    expect(out.map(r => r.name)).toEqual(['d', 'c', 'b', 'a']);
  });

  it('writes the end headline from the outcome', () => {
    expect(outcomeHeadline({ outcome: 'win', wavesSurvived: null })).toBe('Victory');
    expect(outcomeHeadline({ outcome: 'loss', wavesSurvived: null })).toBe('Defeat');
    expect(outcomeHeadline({ outcome: 'overrun', wavesSurvived: 4 })).toBe('Overrun');
    expect(outcomeHeadline({ outcome: 'survived', wavesSurvived: 1 })).toBe('Survived 1 wave');
    expect(outcomeHeadline({ outcome: 'survived', wavesSurvived: 6 })).toBe('Survived 6 waves');
  });
});
