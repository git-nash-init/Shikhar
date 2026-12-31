import { describe, expect, it } from 'vitest';
import { cinematicBeat, cinematicShot, clearRise, type CinematicKind, type Shot } from '../../src/player/cinematic';
import { portraitKey, portraitSize } from '../../src/player/portraits';

const KINDS: CinematicKind[] = ['bossIntro', 'bossDown', 'summit', 'setPiece'];
const beatAt = (t: number, s: number) => ({ ...cinematicBeat(t, s, { blend: 0, k: 0, done: false }) });

describe('directed camera moments', () => {
  it('leave the hero, hold, and are back on time', () => {
    for (const seconds of [1.2, 2.5, 4, 6]) {
      expect(beatAt(0, seconds).blend).toBe(0);
      expect(beatAt(seconds * 0.5, seconds).blend).toBeCloseTo(1, 5);
      expect(beatAt(seconds - 1e-4, seconds).blend).toBeLessThan(0.01);
      expect(beatAt(seconds, seconds)).toMatchObject({ blend: 0, done: true });
      let last = 0, lastK = 0;
      for (let t = 0; t <= seconds; t += 1 / 60) {
        const b = beatAt(t, seconds);
        expect(Math.abs(b.blend - last)).toBeLessThan(0.12);
        expect(b.k).toBeGreaterThanOrEqual(lastK);
        last = b.blend;
        lastK = b.k;
      }
    }
  });

  it('move smoothly, above the ground, at a sane distance', () => {
    for (const kind of KINDS) {
      let before: Shot | null = null;
      for (let k = 0; k <= 1.0001; k += 0.02) {
        const s = { ...cinematicShot(kind, k, 0.7, { angle: 0, distance: 0, height: 0, aim: 0, fov: 0 }) };
        expect(s.distance).toBeGreaterThan(2.4);
        expect(s.height).toBeGreaterThan(0.4);
        expect(s.fov).toBeGreaterThan(30);
        expect(s.fov).toBeLessThan(70);
        if (before) expect(Math.abs(s.angle - before.angle) + Math.abs(s.distance - before.distance)).toBeLessThan(0.3);
        before = s;
      }
    }
  });

  it('rise over a ridge in the way', () => {
    expect(clearRise(() => 0, 0, 2, 0, 0, 1.5, 6)).toBe(0);
    expect(clearRise(() => 3, 0, 2, 0, 0, 5, 6)).toBeGreaterThan(1);
    const ridge = (_x: number, z: number) => (Math.abs(z - 3) < 0.8 ? 2.5 : 0);
    const rise = clearRise(ridge, 0, 1, 0, 0, 1.5, 6);
    expect(rise).toBeGreaterThan(1);
    expect(rise).toBeLessThanOrEqual(4);
  });
});

describe('portrait keys', () => {
  it('share pictures between equal requests and keep others apart', () => {
    expect(portraitSize(undefined)).toBe(192);
    expect(portraitSize(180)).toBe(192);
    expect(portraitSize(5)).toBe(64);
    expect(portraitSize(9999)).toBe(512);
    expect(portraitKey('tara', undefined, undefined)).toBe(portraitKey('tara', 'calm', 190));
    const keys = new Set(['tara', 'dorje'].flatMap((id) => (['calm', 'joy'] as const).flatMap((x) => [96, 192].map((n) => portraitKey(id as 'tara', x, n)))));
    expect(keys.size).toBe(8);
  });
});
