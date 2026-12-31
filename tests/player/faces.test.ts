import { describe, expect, it } from 'vitest';
import { CHANNELS, EXPRESSIONS, ExpressionMixer, EyeLife, F, FACE_SIZE, GAZE, blinkCurve, expressionWeights, splitGaze, talkMouth } from '../../src/player/expression';
import { FACE, drawDown, drawUp, muscle, skinPoint } from '../../src/player/faceShape';
import { heroMood, type Mood, type MoodInput } from '../../src/player/heroMood';
import { GRADES } from '../../src/player/figure';
import { sculptHuman } from '../../src/player/modelCache';
import { FaceMesh } from '../../src/player/faceRig';
import type { ExpressionId } from '../../src/core/types';

const settle = (mixer: ExpressionMixer, seconds: number) => {
  for (let t = 0; t < seconds; t += 1 / 60) mixer.update(1 / 60);
};

describe('expressions', () => {
  it('has all ten, and no two look alike', () => {
    expect(EXPRESSIONS).toHaveLength(10);
    for (const a of EXPRESSIONS) for (const b of EXPRESSIONS) {
      if (a === b) continue;
      const wa = expressionWeights(a), wb = expressionWeights(b);
      let gap = 0;
      for (let i = 0; i < FACE_SIZE; i++) gap += Math.abs(wa[i] - wb[i]);
      expect(gap, `${a} against ${b}`).toBeGreaterThan(0.6);
    }
  });

  it('blends without a jump and arrives', () => {
    const mixer = new ExpressionMixer();
    mixer.set('joy');
    let last = 0;
    for (let i = 0; i < 90; i++) {
      const now = mixer.update(1 / 60)[F.smile];
      expect(now).toBeGreaterThanOrEqual(last);
      expect(now - last).toBeLessThan(0.2);
      last = now;
    }
    expect(last).toBeGreaterThan(0.95);
    mixer.set('joy', 0.5);
    settle(mixer, 2);
    expect(mixer.now[F.smile]).toBeCloseTo(0.5, 1);
  });

  it('flashes pain over a mood and lets the mood return', () => {
    const mixer = new ExpressionMixer();
    mixer.set('calm');
    settle(mixer, 2);
    mixer.flash('hurt', 1.2, 0.6);
    settle(mixer, 0.15);
    expect(mixer.now[F.teeth]).toBeGreaterThan(0.5);
    settle(mixer, 3);
    expect(mixer.now[F.teeth]).toBeLessThan(0.03);
    expect(mixer.now[F.smile]).toBeGreaterThan(0.3);
  });

  it('reads unknown names as neutral', () => {
    expect([...expressionWeights('nonsense' as ExpressionId)].every((w) => w === 0)).toBe(true);
  });
});

describe('eyes', () => {
  it('blinks fully, then opens again', () => {
    expect(blinkCurve(0)).toBe(0);
    expect(blinkCurve(0.08)).toBe(1);
    expect(blinkCurve(0.3)).toBe(0);
    const eyes = new EyeLife(4);
    let shut = 0;
    for (let i = 0; i < 60 * 30; i++) {
      eyes.update(1 / 60, 0);
      if (eyes.blink > 0.9) shut++;
    }
    expect(shut).toBeGreaterThan(5);
    expect(shut).toBeLessThan(120);
  });

  it('plays the same for the same seed', () => {
    const a = new EyeLife(9), b = new EyeLife(9);
    for (let i = 0; i < 500; i++) {
      a.update(1 / 30, 0.3);
      b.update(1 / 30, 0.3);
    }
    expect([a.blink, a.yaw, a.pitch]).toEqual([b.blink, b.yaw, b.pitch]);
  });

  it('keeps head and eyes inside their limits and gives up behind the back', () => {
    const out = { headYaw: 0, headPitch: 0, eyeYaw: 0, eyePitch: 0 };
    for (let yaw = -3; yaw <= 3; yaw += 0.1) for (const pitch of [-1.4, 0, 1.4]) {
      splitGaze(yaw, pitch, out);
      expect(Math.abs(out.headYaw)).toBeLessThanOrEqual(GAZE.headYaw);
      expect(Math.abs(out.eyeYaw)).toBeLessThanOrEqual(GAZE.eyeYaw);
      expect(Math.abs(out.headPitch)).toBeLessThanOrEqual(GAZE.headPitch);
      expect(Math.abs(out.eyePitch)).toBeLessThanOrEqual(GAZE.eyePitch);
    }
    splitGaze(2.8, 0, out);
    expect(out.headYaw).toBe(0);
    splitGaze(0.4, 0.1, out);
    expect(out.headYaw + out.eyeYaw).toBeCloseTo(0.4);
    expect(out.headPitch + out.eyePitch).toBeCloseTo(0.1);
  });

  it('moves the lips in speech', () => {
    let min = 1, max = 0;
    for (let t = 0; t < 4; t += 0.03) {
      const w = new Float32Array(FACE_SIZE);
      talkMouth(t, w, 1);
      min = Math.min(min, w[F.jaw]);
      max = Math.max(max, w[F.jaw]);
    }
    expect(min).toBeLessThan(0.05);
    expect(max).toBeGreaterThan(0.25);
  });
});

describe('the skin', () => {
  it('is the same on both sides', () => {
    for (const row of [0.05, 0.01, -0.03, -0.0625, -0.1]) for (const az of [0.1, 0.4, 1, 2]) {
      const l = skinPoint(FACE, az, row, [0, 0, 0]), r = skinPoint(FACE, -az, row, [0, 0, 0]);
      expect(l[0]).toBeCloseTo(-r[0], 6);
      expect(l[1]).toBeCloseTo(r[1], 6);
      expect(l[2]).toBeCloseTo(r[2], 6);
    }
  });

  it('undoes the shortening exactly', () => {
    for (let y = -0.21; y < 0.12; y += 0.01) expect(drawDown(drawUp(y))).toBeCloseTo(y, 6);
  });

  it('moves every muscle by millimetres, and leaves the back of the head alone', () => {
    const out: [number, number, number] = [0, 0, 0];
    for (const channel of CHANNELS) {
      let most = 0;
      for (let az = 0; az < 1.4; az += 0.05) for (let row = 0.06; row > -0.12; row -= 0.004) {
        const p = skinPoint(FACE, az, row, [0, 0, 0]);
        muscle(FACE, channel, p[0], p[1], p[2], 0, out);
        most = Math.max(most, Math.hypot(...out));
      }
      expect(most, channel).toBeGreaterThan(0.001);
      expect(most, channel).toBeLessThan(0.03);
      const q = skinPoint(FACE, Math.PI, -0.03, [0, 0, 0]);
      muscle(FACE, channel, q[0], q[1], q[2], 0, out);
      expect(Math.hypot(...out)).toBeLessThan(1e-4);
    }
  });

  it('returns to rest after an expression', () => {
    const { geometry, face, shapes } = sculptHuman('meher', GRADES.low.company);
    const position = geometry.getAttribute('position');
    const before = Float32Array.from(position.array);
    const mesh = new FaceMesh(geometry, face, shapes);
    expect(mesh.apply(expressionWeights('joy'))).toBe(true);
    let moved = 0;
    for (let i = 0; i < before.length; i++) moved = Math.max(moved, Math.abs(before[i] - position.array[i]));
    expect(moved).toBeGreaterThan(0.004);
    mesh.apply(expressionWeights('neutral'));
    for (let i = 0; i < before.length; i++) expect(position.array[i]).toBeCloseTo(before[i], 6);
    // Nothing new to show: nothing sent to the GPU.
    expect(mesh.apply(expressionWeights('neutral'))).toBe(false);
  });
});

describe("the hero's mood", () => {
  const base: MoodInput = { state: 'idle', health: 1, stamina: 1, warmth: 1, threat: Infinity, boss: false, sinceAlert: 99, sinceLunge: 99, windUp: false, triumph: 0, chased: false };
  const mood = (o: Partial<MoodInput>): string => heroMood({ ...base, ...o }, { id: 'neutral', weight: 0 } as Mood).id;
  it('follows the run', () => {
    expect(mood({})).toBe('calm');
    expect(mood({ state: 'sprint' })).toBe('strained');
    expect(mood({ state: 'climb' })).toBe('strained');
    expect(mood({ health: 0.2 })).toBe('hurt');
    expect(mood({ health: 0.2, stamina: 0.1 })).toBe('exhausted');
    expect(mood({ stamina: 0.1 })).toBe('exhausted');
    expect(mood({ warmth: 0.2 })).toBe('cold');
    expect(mood({ threat: 8, sinceAlert: 0.4 })).toBe('afraid');
    expect(mood({ threat: 8, sinceAlert: 4 })).toBe('focused');
    expect(mood({ threat: 8, sinceAlert: 4, windUp: true })).toBe('angry');
    expect(mood({ triumph: 2, health: 0.1 })).toBe('joy');
    expect(mood({ chased: true })).toBe('afraid');
  });
});
