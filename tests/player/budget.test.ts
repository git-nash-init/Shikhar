import { describe, expect, it } from 'vitest';
import { bodyRate, faceRate, inView, Pace, type View } from '../../src/player/attention';
import { buildDogGeometry } from '../../src/player/dogModel';
import { GRADES, type Grade } from '../../src/player/figure';
import { buildHuman, type HumanId } from '../../src/player/humanModel';
import { sculptSteps } from '../../src/player/modelCache';

const view = (change: Partial<View>): View => ({ tier: 'low', distance: 2, fov: 40, onScreen: true, towards: 1, running: false, ...change });

describe('when faces update', () => {
  it('never during a run on low, however close', () => {
    for (const distance of [0.5, 2, 5]) expect(faceRate(view({ running: true, distance }))).toBe(0);
  });

  it('not off screen, turned away or far off, on any tier', () => {
    for (const tier of ['low', 'medium', 'high'] as const) {
      expect(faceRate(view({ tier, onScreen: false }))).toBe(0);
      expect(faceRate(view({ tier, towards: -0.9 }))).toBe(0);
      expect(faceRate(view({ tier, distance: 40 }))).toBe(0);
    }
  });

  it('every frame in a close-up, slowly in between', () => {
    expect(faceRate(view({ distance: 1 }))).toBe(Infinity);
    const between = faceRate(view({ distance: 4 }));
    expect(between).toBeGreaterThan(0);
    expect(between).toBeLessThanOrEqual(10);
  });
});

describe('when bodies update', () => {
  it('rarely out of sight, always when moving close by', () => {
    expect(bodyRate('low', 5, false, false)).toBeLessThanOrEqual(2);
    expect(bodyRate('low', 5, true, true)).toBe(Infinity);
  });

  it('hands over all the time that passed', () => {
    const pace = new Pace();
    let given = 0, calls = 0;
    for (let i = 0; i < 120; i++) {
      const dt = pace.step(1 / 60, 10);
      if (dt >= 0) {
        given += dt;
        calls++;
      }
    }
    expect(calls).toBe(20);
    expect(given).toBeCloseTo(2, 1);
    expect(pace.step(1, 0)).toBe(-1);
  });

  it('knows what is behind the camera', () => {
    // An untouched matrix looks down -z.
    const eye = { position: { x: 0, y: 0, z: 0 }, matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }, fov: 50, aspect: 2 };
    expect(inView(eye, 0, 0, -8, 1)).toBe(true);
    expect(inView(eye, 0, 0, 8, 1)).toBe(false);
    expect(inView(eye, 40, 0, -8, 1)).toBe(false);
  });
});

describe('what figures cost', () => {
  const human = (id: HumanId, grade: Grade) => buildHuman(id, grade.detail, grade.fit).geometry;
  const seen = (g: { drawRange: { count: number } }): number => g.drawRange.count / 3;

  it('phones: hero 10k, camp company 5k, dog 4.3k, with small shadows and two bones a point', { timeout: 60000 }, () => {
    for (const id of ['tara', 'dorje', 'kabir', 'meher'] as const) {
      const g = human(id, GRADES.low.hero);
      expect(seen(g), id).toBeLessThan(10000);
      expect(g.userData.shadow.count / 3, id).toBeLessThan(1100);
      const w = g.getAttribute('skinWeight');
      let extra = 0;
      for (let i = 0; i < w.count; i++) if (w.getZ(i) > 0 || w.getW(i) > 0) extra++;
      expect(extra, id).toBe(0);
    }
    for (const id of ['pema', 'tenzin'] as const) expect(seen(human(id, GRADES.low.company)), id).toBeLessThanOrEqual(5000);
    expect(seen(buildDogGeometry(GRADES.low.dog.detail, GRADES.low.dog.fit))).toBeLessThan(4300);
  });

  it('are made in many steps, and once', { timeout: 30000 }, () => {
    let steps = 0;
    const work = sculptSteps('tara', GRADES.low.close);
    while (!work.next().done) steps++;
    expect(steps).toBeGreaterThan(20);
    expect(sculptSteps('tara', GRADES.low.close).next().done).toBe(true);
  });
});
