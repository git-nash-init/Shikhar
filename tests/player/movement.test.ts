import { describe, expect, it } from 'vitest';
import {
  DODGE, MOVE, PITCH_MAX, PITCH_MIN, Pacer, SprintGate, angleDelta, approach, clampPitch, fall, gradeFactor, jumpVelocity, shouldSlide, slopeAngle, wadeFactor, type Axis,
} from '../../src/player/movement';

const rad = (degrees: number) => (degrees * Math.PI) / 180;

function run(fps: number): number {
  const axis: Axis = { v: 0, d: 0 };
  let x = 0;
  for (let i = 0; i < fps * 2; i++) {
    approach(axis, i < fps ? MOVE.walkSpeed : 0, i < fps ? MOVE.accel : MOVE.brake, 1 / fps);
    x += axis.d;
  }
  return x;
}

function jump(fps: number): { apex: number; time: number } {
  const axis: Axis = { v: jumpVelocity(), d: 0 };
  let y = 0, apex = 0, time = 0;
  while (y >= 0 && time < 5) {
    fall(axis, 1 / fps);
    y += axis.d;
    apex = Math.max(apex, y);
    time += 1 / fps;
  }
  return { apex, time };
}

describe('horizontal movement', () => {
  it('reaches the same place at 30 and 60 fps', () => {
    expect(run(30)).toBeCloseTo(run(60), 6);
    expect(run(30)).toBeGreaterThan(4);
  });

  it('gets up to speed and stops quickly', () => {
    const axis: Axis = { v: 0, d: 0 };
    approach(axis, MOVE.walkSpeed, MOVE.accel, 0.25);
    expect(axis.v).toBeGreaterThan(MOVE.walkSpeed * 0.9);
    approach(axis, 0, MOVE.brake, 0.3);
    expect(axis.v).toBeLessThan(0.15);
  });
});

describe('jumping and falling', () => {
  it('peaks at the designed height at any frame rate', () => {
    for (const fps of [20, 30, 60]) {
      expect(jump(fps).apex).toBeLessThanOrEqual(MOVE.jumpHeight + 1e-6);
      expect(jump(fps).apex).toBeGreaterThan(MOVE.jumpHeight * 0.97);
    }
  });

  it('stays below the terminal speed', () => {
    const axis: Axis = { v: 0, d: 0 };
    for (let i = 0; i < 300; i++) fall(axis, 1 / 30);
    expect(axis.v).toBeCloseTo(-MOVE.terminal, 5);
    expect(axis.d).toBeCloseTo(-MOVE.terminal / 30, 5);
  });
});

describe('sprint rule', () => {
  it('locks when spent and unlocks only above 15', () => {
    const gate = new SprintGate();
    expect(gate.update(true, 100)).toBe(true);
    expect(gate.update(true, 5)).toBe(true);
    expect(gate.update(true, 0)).toBe(false);
    expect(gate.update(true, 10)).toBe(false);
    expect(gate.update(true, 15)).toBe(false);
    expect(gate.update(true, 15.1)).toBe(true);
  });

  it('does not stutter around a stamina of 1', () => {
    const gate = new SprintGate();
    gate.update(true, 1.2);
    expect(gate.update(true, 0.9)).toBe(false);
    expect(gate.update(true, 1.3)).toBe(false);
  });

  it('can start with a little stamina when it was not spent', () => {
    expect(new SprintGate().update(true, 3)).toBe(true);
    expect(new SprintGate().update(true, 1)).toBe(false);
  });
});

describe('slopes and water', () => {
  it('slides above 42 degrees, once grip has gone, and keeps sliding a little below', () => {
    const at = (degrees: number) => slopeAngle(Math.cos(rad(degrees)));
    expect(shouldSlide(at(41), false, 0)).toBe(false);
    expect(shouldSlide(at(43), false, 0)).toBe(true);
    expect(shouldSlide(at(43), false, 0.5)).toBe(false);
    expect(shouldSlide(at(39), true, 1)).toBe(true);
    expect(shouldSlide(at(35), true, 0)).toBe(false);
  });

  it('is slower uphill and when wading', () => {
    expect(gradeFactor(0)).toBe(1);
    expect(gradeFactor(0.6)).toBeLessThan(gradeFactor(0.3));
    expect(wadeFactor(0)).toBe(1);
    expect(wadeFactor(0.3)).toBeCloseTo(0.9, 5);
    expect(wadeFactor(0.8)).toBeCloseTo(0.5, 5);
    expect(wadeFactor(3)).toBeGreaterThan(0.3);
  });
});

describe('camera and angles', () => {
  it('clamps pitch', () => {
    expect(clampPitch(9)).toBe(PITCH_MAX);
    expect(clampPitch(-9)).toBe(PITCH_MIN);
    expect(clampPitch(0.2)).toBe(0.2);
  });

  it('turns the short way round', () => {
    expect(angleDelta(3, -3)).toBeCloseTo(Math.PI * 2 - 6, 6);
    expect(angleDelta(0.1, 0.4)).toBeCloseTo(0.3, 6);
  });

  it('gives the roll about 0.4 s of safety', () => {
    expect(DODGE.invulnTo - DODGE.invulnFrom).toBeCloseTo(0.4, 5);
  });
});

describe('pace', () => {
  it('crosses a stage in about a minute', () => {
    expect(400 / MOVE.walkSpeed).toBeGreaterThan(50);
    expect(400 / MOVE.walkSpeed).toBeLessThan(66);
  });

  it('sprints by itself on a steady run and keeps stamina in hand', () => {
    const pacer = new Pacer();
    let on = false;
    for (let i = 0; i < 15; i++) on = pacer.update(1 / 30, true, 1);
    expect(on).toBe(false);
    for (let i = 0; i < 10; i++) on = pacer.update(1 / 30, true, 1);
    expect(on).toBe(true);
    expect(pacer.update(1 / 30, true, 0.5)).toBe(true);
    expect(pacer.update(1 / 30, true, 0.44)).toBe(false);
    expect(pacer.update(1 / 30, true, 0.7)).toBe(false);
    expect(pacer.update(1 / 30, true, 0.9)).toBe(true);
    expect(pacer.update(1 / 30, false, 1)).toBe(false);
  });
});
