/**
 * Pure movement maths for the hero. No Three.js, no context: everything here is
 * exact over any step length, so 30 fps and 60 fps play the same.
 */
import { clamp, lerp, smoothstep } from '../core/noise';

export const MOVE = {
  /** Full stick: a run that crosses a 400 m stage in about a minute. Less stick walks. */
  walkSpeed: 6.4,
  sprintSpeed: 8.6,
  /** Exponential rates (1/s) towards the wanted velocity. */
  accel: 15,
  brake: 17,
  /** How fast the body turns to where the stick points; faster than it gains speed, so the facing leads. */
  turn: 22,
  /** Stick travel below this is a resting thumb. The stick itself already has a dead zone. */
  deadZone: 0.03,
  /** Stick travel that already gives full speed. */
  fullPush: 0.85,
  airControl: 2.6,
  slideControl: 2.2,
  gravityUp: 18,
  gravityDown: 25,
  terminal: 38,
  jumpHeight: 1.2,
  coyote: 0.12,
  jumpBuffer: 0.15,
  actionBuffer: 0.2,
  radius: 0.38,
  /** Ledges up to this height are vaulted without a jump. */
  vaultHeight: 1.1,
  stepHeight: 0.55,
} as const;

export const SLIDE_ENTER = (42 * Math.PI) / 180;
export const SLIDE_EXIT = (37 * Math.PI) / 180;
export const SCRAMBLE_ENTER = (31 * Math.PI) / 180;
/** Seconds of grip on ground steeper than the slide angle when pushing uphill. */
export const GRIP_SECONDS = 1.1;

export const DODGE = { duration: 0.52, invulnFrom: 0.04, invulnTo: 0.44, cooldown: 0.12, speedStart: 10.5, speedEnd: 4.5, stamina: 18 } as const;
export const ATTACK = { windUp: 0.12, activeEnd: 0.24, duration: 0.45, stamina: 6, range: 2.4, arc: 1.0, damage: 20 } as const;

/** One axis of motion. Reused between frames, never allocated in update. */
export interface Axis {
  v: number;
  /** Distance travelled in the last step. */
  d: number;
}

/** Exact integration of v' = rate * (target - v): same result for any frame rate. */
export function approach(axis: Axis, target: number, rate: number, dt: number): void {
  const decay = Math.exp(-rate * dt);
  const diff = axis.v - target;
  axis.d = target * dt + (diff * (1 - decay)) / rate;
  axis.v = target + diff * decay;
}

/** Exact vertical integration with a lighter rise, a heavier fall and a speed cap. */
export function fall(axis: Axis, dt: number): void {
  let left = dt;
  axis.d = 0;
  if (axis.v > 0) {
    const toApex = axis.v / MOVE.gravityUp;
    const step = Math.min(left, toApex);
    axis.d += axis.v * step - 0.5 * MOVE.gravityUp * step * step;
    axis.v -= MOVE.gravityUp * step;
    left -= step;
    if (step === toApex) axis.v = 0;
  }
  if (left > 0) {
    const toCap = Math.max(0, (axis.v + MOVE.terminal) / MOVE.gravityDown);
    const step = Math.min(left, toCap);
    axis.d += axis.v * step - 0.5 * MOVE.gravityDown * step * step;
    axis.v -= MOVE.gravityDown * step;
    left -= step;
    axis.d += axis.v * left;
  }
}

export function jumpVelocity(height: number = MOVE.jumpHeight): number {
  return Math.sqrt(2 * MOVE.gravityUp * height);
}

/** Ground slope in radians from the y of a unit normal. */
export function slopeAngle(normalY: number): number {
  return Math.acos(clamp(normalY, -1, 1));
}

/** Whether the ground makes the hero slide. Has hysteresis so it does not flicker. */
export function shouldSlide(angle: number, sliding: boolean, grip: number): boolean {
  if (sliding) return angle > SLIDE_EXIT;
  return angle > SLIDE_ENTER && grip <= 0;
}

/** Speed multiplier for ground rising (positive) or falling along the direction of travel. */
export function gradeFactor(rise: number): number {
  if (rise > 0) return lerp(1, 0.42, smoothstep(0.08, 0.95, rise));
  return lerp(1, 1.08, clamp(-rise * 2.5, 0, 1));
}

/** Speed multiplier for wading: slowed from 0.3 m, half speed at 0.8 m, slower still beyond. */
export function wadeFactor(depth: number): number {
  if (depth <= 0.15) return 1;
  if (depth <= 0.3) return lerp(1, 0.9, (depth - 0.15) / 0.15);
  if (depth <= 0.8) return lerp(0.9, 0.5, (depth - 0.3) / 0.5);
  return lerp(0.5, 0.38, clamp((depth - 0.8) / 0.6, 0, 1));
}

/**
 * Sprint rule: needs stamina above 1; once spent, locked until it is back above 15.
 * Running it down to 1 counts as spent, otherwise it would stutter on and off there.
 */
export class SprintGate {
  locked = false;
  active = false;

  update(wanted: boolean, stamina: number): boolean {
    if (stamina <= 0 || (this.active && stamina <= 1)) this.locked = true;
    else if (this.locked && stamina > 15) this.locked = false;
    this.active = wanted && !this.locked && stamina > 1;
    return this.active;
  }

  reset(): void {
    this.locked = false;
    this.active = false;
  }
}

/** Share of stamina above which a steady run becomes a sprint by itself, and below which it eases off. */
const PACE_ON = 0.85, PACE_OFF = 0.45;
const PACE_AFTER = 0.7;

/**
 * The natural pace on an open trail: after a moment of running straight on, the hero
 * sprints without being asked, and stops well before the stamina a dodge needs is gone.
 */
export class Pacer {
  private steady = 0;
  private on = false;

  /** `ahead`: full stick, roughly forwards, nothing dangerous near. */
  update(dt: number, ahead: boolean, stamina: number): boolean {
    this.steady = ahead ? this.steady + dt : 0;
    if (!ahead || stamina < PACE_OFF) this.on = false;
    else if (this.steady > PACE_AFTER && stamina > PACE_ON) this.on = true;
    return this.on;
  }

  reset(): void {
    this.steady = 0;
    this.on = false;
  }
}

/** Roll speed over its duration: a burst that eases into a run. */
export function dodgeSpeed(t: number): number {
  const k = clamp(t / DODGE.duration, 0, 1);
  return lerp(DODGE.speedStart, DODGE.speedEnd, k * k);
}

export const PITCH_MIN = -0.3;
export const PITCH_MAX = 1.05;
export function clampPitch(pitch: number): number {
  return clamp(pitch, PITCH_MIN, PITCH_MAX);
}

/** Shortest signed turn from a to b. */
export function angleDelta(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  else if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function dampAngle(a: number, b: number, rate: number, dt: number): number {
  return a + angleDelta(a, b) * (1 - Math.exp(-rate * dt));
}

/** Length of one full gait cycle (two steps) for a speed in m/s. */
export function strideLength(speed: number): number {
  return speed < 2 ? lerp(0.7, 1.45, clamp(speed / 2, 0, 1)) : lerp(1.45, 3.55, clamp((speed - 2) / 5.8, 0, 1));
}
