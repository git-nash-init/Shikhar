import { describe, expect, it } from 'vitest';
import { ambienceTargets, assessThreat, emptyAmbience, MusicDirector, type AmbienceInput, type Threat } from '../../src/audio/director';

const calm: Threat = { boss: false, near: false };
const near: Threat = { boss: false, near: true };
const boss: Threat = { boss: true, near: false };

const creature = (distance: number, extra: Partial<{ alerted: boolean; boss: boolean; health: number }> = {}) => ({
  alerted: true,
  boss: false,
  health: 10,
  position: { x: distance, y: 0, z: 0 },
  ...extra,
});

describe('threat', () => {
  const out: Threat = { boss: false, near: false };
  it('counts alerted creatures within 30 m and alerted bosses anywhere', () => {
    expect(assessThreat(out, [creature(29)], 0, 0, 0).near).toBe(true);
    expect(assessThreat(out, [creature(31)], 0, 0, 0).near).toBe(false);
    expect(assessThreat(out, [creature(5, { alerted: false })], 0, 0, 0).near).toBe(false);
    expect(assessThreat(out, [creature(5, { health: 0 })], 0, 0, 0).near).toBe(false);
    expect(assessThreat(out, [creature(200, { boss: true })], 0, 0, 0).boss).toBe(true);
  });
});

describe('music state', () => {
  it('follows the game state', () => {
    const d = new MusicDirector();
    expect(d.decide('boot', calm, 0)).toBe('silent');
    expect(d.decide('menu', calm, 1)).toBe('menu');
    expect(d.decide('camp', calm, 2)).toBe('camp');
    expect(d.decide('boot', calm, 3)).toBe('camp');
    expect(d.decide('run', calm, 4)).toBe('explore');
    expect(d.decide('paused', calm, 5)).toBe('explore');
  });

  it('rises to danger and boss, and settles after four safe seconds', () => {
    const d = new MusicDirector();
    expect(d.decide('run', near, 10)).toBe('danger');
    expect(d.decide('run', calm, 13.9)).toBe('danger');
    expect(d.decide('run', calm, 14.1)).toBe('explore');
    expect(d.decide('run', boss, 20)).toBe('boss');
    expect(d.decide('run', near, 22)).toBe('boss');
    expect(d.decide('run', near, 25)).toBe('danger');
    expect(d.decide('run', calm, 30)).toBe('explore');
  });

  it('plays the result', () => {
    const d = new MusicDirector();
    d.setOutcome('victory');
    expect(d.decide('run', near, 0)).toBe('victory');
    expect(d.decide('runOver', calm, 1)).toBe('victory');
    d.setOutcome(null);
    expect(d.decide('run', calm, 2)).toBe('explore');
    expect(d.decide('runOver', calm, 3)).toBe('defeat');
  });

  it('lets an explicit request win until the game state changes', () => {
    const d = new MusicDirector();
    d.request('boss', 'run');
    expect(d.decide('run', calm, 0)).toBe('boss');
    expect(d.decide('run', near, 100)).toBe('boss');
    expect(d.decide('camp', calm, 101)).toBe('camp');
    expect(d.decide('run', calm, 102)).toBe('explore');
  });
});

describe('ambience', () => {
  const base: AmbienceInput = { weather: 'clear', intensity: 0.5, windSpeed: 2, biome: 'valley', water: 0, fire: 0, timeOfDay: 10 };
  const targets = (patch: Partial<AmbienceInput>) => ambienceTargets(emptyAmbience(), { ...base, ...patch });

  it('makes a blizzard louder, higher and whistling', () => {
    const clear = targets({});
    const blizzard = targets({ weather: 'blizzard', intensity: 1, windSpeed: 15 });
    expect(blizzard.wind).toBeGreaterThan(clear.wind * 3);
    expect(blizzard.windFreq).toBeGreaterThan(clear.windFreq);
    expect(blizzard.whistle).toBeGreaterThan(0.3);
    expect(clear.whistle).toBe(0);
  });

  it('follows the biome', () => {
    expect(targets({ biome: 'forest' }).birds).toBeGreaterThan(0);
    expect(targets({ biome: 'forest', timeOfDay: 23 }).birds).toBe(0);
    expect(targets({ water: 1 }).river).toBeGreaterThan(targets({ water: 0 }).river);
    expect(targets({ biome: 'ruins' }).drone).toBeGreaterThan(0);
    expect(targets({ biome: 'glacier' }).groans).toBeGreaterThan(0);
    expect(targets({ fire: 1 }).fire).toBe(1);
  });

  it('survives bad input', () => {
    const t = targets({ intensity: NaN, windSpeed: NaN, water: NaN, fire: NaN });
    for (const value of Object.values(t)) expect(Number.isFinite(value)).toBe(true);
  });
});
