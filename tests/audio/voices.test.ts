import { describe, expect, it } from 'vitest';
import { PROTECTED } from '../../src/audio/catalog';
import { SET_PIECE_KINDS, SET_PIECES } from '../../src/audio/setpieces';
import { chooseVictim, GROUP_LIMITS, MAX_VOICES, VoicePool, type Voice, type VoiceGroup } from '../../src/audio/voices';
import { Deduper, place, type Placement } from '../../src/audio/spatial';

const voice = (priority: number, level: number, start: number, stopped: number[] = []): Voice => ({
  priority,
  level,
  start,
  end: 100,
  stop: () => stopped.push(start),
});

describe('voice limiting', () => {
  it('steals the lowest priority, then the quietest, then the oldest', () => {
    expect(chooseVictim([voice(2, 1, 0), voice(0, 1, 1)], 3)).toBe(1);
    expect(chooseVictim([voice(1, 1, 0), voice(1, 0.2, 1)], 1)).toBe(1);
    expect(chooseVictim([voice(1, 1, 5), voice(1, 1, 2)], 1)).toBe(1);
    expect(chooseVictim([voice(3, 0.1, 0)], 0)).toBe(-1);
  });

  it('never exceeds the cap and drops ended voices', () => {
    const stopped: number[] = [];
    const pool = new VoicePool(16);
    for (let i = 0; i < 40; i++) {
      expect(pool.reserve(0, 1)).toBe(true);
      pool.add(voice(1, 1, i, stopped));
    }
    expect(pool.voices.length).toBe(16);
    expect(stopped.length).toBe(24);
    expect(stopped[0]).toBe(0);
    expect(pool.reserve(0, 0)).toBe(false);
    pool.prune(101);
    expect(pool.voices.length).toBe(0);
  });
});

describe('voice budget', () => {
  const make = (priority: number, extra: Partial<Voice> = {}): Voice => ({ priority, level: 1, start: 0, end: 100, stop: () => {}, ...extra });
  const add = (pool: VoicePool, v: Voice) => {
    if (!pool.reserve(0, v.priority, v.group)) return false;
    pool.add(v);
    return true;
  };

  it('holds at most twelve one-shots, and only a few of each group', () => {
    const pool = new VoicePool();
    expect(MAX_VOICES).toBeLessThanOrEqual(12);
    for (const group of ['bed', 'body', 'step'] as VoiceGroup[]) {
      for (let i = 0; i < 30; i++) add(pool, make(1, { group }));
      expect(pool.voices.filter((v) => v.group === group).length).toBe(GROUP_LIMITS[group]);
    }
    for (let i = 0; i < 100; i++) add(pool, make(2));
    expect(pool.voices.length).toBe(MAX_VOICES);
    expect(add(pool, make(3))).toBe(true);
    expect(pool.voices.length).toBe(MAX_VOICES);
  });

  it('never steals a cue the player needs', () => {
    const stopped: string[] = [];
    const pool = new VoicePool();
    add(pool, make(3, { id: 'hurt', protect: true, level: 0.1, start: -10, stop: () => stopped.push('hurt') }));
    add(pool, make(3, { id: 'roar', protect: true, level: 0.1, start: -10, stop: () => stopped.push('roar') }));
    for (let i = 0; i < 200; i++) add(pool, make(3, { start: i }));
    expect(stopped).toEqual([]);
    expect(pool.voices.length).toBe(MAX_VOICES);
    expect(chooseVictim([make(0, { protect: true })], 3)).toBe(-1);
    // The thrill score may still silence them on purpose.
    pool.stopId('roar');
    expect(stopped).toEqual(['roar']);
  });

  it('protects hurt, the boss tells and every set-piece stinger', () => {
    for (const id of ['hurt', 'death', 'roar', 'stoneWake', 'bossRoar', 'caughtImpact'] as const) expect(PROTECTED.has(id), id).toBe(true);
    for (const kind of SET_PIECE_KINDS) expect(PROTECTED.has(SET_PIECES[kind].stinger), kind).toBe(true);
  });

  it('fades out sounds by id', () => {
    const pool = new VoicePool();
    add(pool, make(1, { id: 'avalanche' }));
    add(pool, make(1, { id: 'roar' }));
    pool.stopId('avalanche');
    expect(pool.voices.map((v) => v.id)).toEqual(['roar']);
  });
});

describe('de-duplication', () => {
  it('drops the same id inside 40 ms only', () => {
    const d = new Deduper(0.04);
    expect(d.accept('jump', 1)).toBe(true);
    expect(d.accept('jump', 1.03)).toBe(false);
    expect(d.accept('land', 1.03)).toBe(true);
    expect(d.accept('jump', 1.05)).toBe(true);
  });
});

describe('pan and attenuation', () => {
  const out: Placement = { gain: 0, pan: 0, distance: 0 };
  // Listener at the origin facing -Z, so +X is to the right.
  const at = (x: number, y: number, z: number) => place(out, 0, 0, 0, 1, 0, 0, x, y, z, 8, 90);

  it('pans towards the side of the source', () => {
    expect(at(10, 0, 0).pan).toBeGreaterThan(0.8);
    expect(at(-10, 0, 0).pan).toBeLessThan(-0.8);
    expect(at(0, 0, -10).pan).toBeCloseTo(0);
    expect(Math.abs(at(0.5, 0, 0).pan)).toBeLessThan(0.2);
  });

  it('rolls off with distance to silence', () => {
    expect(at(0, 0, -5).gain).toBe(1);
    expect(at(0, 0, -20).gain).toBeLessThan(at(0, 0, -10).gain);
    expect(at(0, 0, -90).gain).toBe(0);
    expect(at(0, 0, -500).gain).toBe(0);
  });

  it('survives a broken position', () => {
    expect(at(NaN, 0, 0)).toMatchObject({ gain: 1, pan: 0 });
  });
});
