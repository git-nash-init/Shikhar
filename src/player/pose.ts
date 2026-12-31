/**
 * Poses for people: a flat array of joint angles, foot targets and a whole-body
 * pivot, written by small clip functions. No allocations: every clip writes into
 * an array it is given.
 *
 * Angles are radians, Euler XYZ. X turns forward/back (arms and thighs swing
 * forward with negative X), Y twists, Z leans. Left is +X.
 */
import { clamp, lerp, smoothstep } from '../core/noise';

export const J = { hips: 0, spine: 3, chest: 6, neck: 9, head: 12, uArmL: 15, lArmL: 18, handL: 21, uArmR: 24, lArmR: 27, handR: 30 } as const;
/** Hip offset; feet as x, y, z, pitch, yaw, knee-out; pivot as pitch, roll, yaw, y, z, centre height; ground-follow weight. */
export const HIP = 33;
export const FOOT_L = 36;
export const FOOT_R = 42;
export const PIVOT = 48;
export const FOLLOW = 54;
/** How far each hand is closed, 0..1. */
export const GRIP_L = 55;
export const GRIP_R = 56;
export const POSE_SIZE = 57;
export type Pose = Float32Array;

const ANKLE = 0.085;
const TAU = Math.PI * 2;

export const makePose = (): Pose => new Float32Array(POSE_SIZE);

const set3 = (p: Pose, i: number, x: number, y: number, z: number) => {
  p[i] = x;
  p[i + 1] = y;
  p[i + 2] = z;
};

/** Side-neutral arm: swing, twist inwards, lift outwards, elbow bend, wrist. */
function arm(p: Pose, side: 1 | -1, swing: number, twist: number, out: number, elbow: number, wrist = 0): void {
  const u = side > 0 ? J.uArmL : J.uArmR;
  set3(p, u, swing, -twist * side, out * side);
  set3(p, u + 3, elbow, 0, 0);
  set3(p, u + 6, wrist, 0, 0);
}

function foot(p: Pose, side: 1 | -1, x: number, y: number, z: number, pitch: number, yaw: number, kneeOut: number): void {
  const f = side > 0 ? FOOT_L : FOOT_R;
  p[f] = x * side;
  p[f + 1] = ANKLE + y;
  p[f + 2] = z;
  p[f + 3] = pitch;
  p[f + 4] = yaw * side;
  p[f + 5] = kneeOut * side;
}

export function stand(p: Pose): void {
  p.fill(0);
  // Loose arms: elbows a little bent and behind the ribs, forearms turned in, no two alike.
  arm(p, 1, 0.13, 0.42, 0.105, -0.5, -0.12);
  arm(p, -1, 0.09, 0.3, 0.12, -0.4, 0.95);
  foot(p, 1, 0.115, 0, 0.01, 0, 0.16, 0.12);
  foot(p, -1, 0.115, 0, -0.03, 0, 0.2, 0.14);
  p[HIP + 1] = -0.012;
  p[FOLLOW] = 1;
  p[GRIP_L] = p[GRIP_R] = 0.24;
}

/** Breathing, slow weight shifts, looking around; hugging and shivering when cold. */
export function idle(p: Pose, t: number, cold: number): void {
  stand(p);
  const breath = Math.sin(t * lerp(1.7, 3.2, cold));
  const shift = Math.sin(t * 0.42) * (1 - cold * 0.6);
  p[HIP] = shift * 0.035;
  p[HIP + 1] -= 0.008 + Math.abs(shift) * 0.008;
  p[J.hips + 2] = -shift * 0.045;
  p[J.spine] = 0.03 + breath * 0.012;
  p[J.spine + 2] = shift * 0.05;
  p[J.chest] = -0.02 - breath * 0.022;
  const look = Math.sin(t * 0.31) * 0.6 + Math.sin(t * 0.83 + 1.1) * 0.3;
  p[J.neck + 1] = look * 0.3;
  p[J.head + 1] = look * 0.45;
  p[J.head] = Math.sin(t * 0.53) * 0.07;
  p[J.chest + 1] = look * 0.1;
  p[J.uArmL + 2] += breath * 0.012;
  p[J.uArmR + 2] -= breath * 0.012;
  // Arms hang from the shoulders: they swing after the weight shift, late and unequally.
  const late = Math.sin(t * 0.42 - 0.7) * (1 - cold * 0.6);
  p[J.uArmL + 2] += late * 0.035;
  p[J.uArmR + 2] += late * 0.028;
  p[J.uArmL] += Math.sin(t * 0.9) * 0.03 + late * 0.05;
  p[J.uArmR] += Math.sin(t * 0.77 + 2) * 0.025 - late * 0.05;
  p[J.lArmL] += breath * 0.02 - Math.max(0, late) * 0.12;
  p[J.lArmR] -= breath * 0.016 + Math.max(0, -late) * 0.1;
  // One shoulder drops with the hip under it.
  p[J.chest + 2] = -shift * 0.035;
  p[GRIP_L] += Math.sin(t * 0.7) * 0.05 + cold * 0.6;
  p[GRIP_R] += Math.sin(t * 0.63 + 1) * 0.05 + cold * 0.6;
  if (cold > 0) {
    // Arms folded tight, shoulders up, small fast tremor.
    const tremor = (Math.sin(t * 47) + Math.sin(t * 61 + 1)) * 0.5 * cold;
    const c = cold * 0.92;
    const mix = (i: number, v: number) => (p[i] = lerp(p[i], v, c));
    mix(J.uArmL, -0.62);
    mix(J.uArmL + 1, -1.05);
    mix(J.uArmL + 2, 0.1);
    mix(J.lArmL, -1.75);
    mix(J.uArmR, -0.5);
    mix(J.uArmR + 1, 1.0);
    mix(J.uArmR + 2, -0.1);
    mix(J.lArmR, -1.7);
    p[J.spine] += 0.16 * c;
    p[J.head] += 0.16 * c;
    p[J.chest + 2] += tremor * 0.022;
    p[J.head + 1] = p[J.head + 1] * (1 - 0.6 * c) + tremor * 0.03;
    p[J.uArmL + 2] += tremor * 0.05;
    p[J.uArmR + 2] += tremor * 0.05;
    p[HIP + 1] -= 0.02 * c + tremor * 0.002;
  }
}

/** Fraction of the gait cycle each foot spends on the ground. */
export function dutyFor(speed: number): number {
  return speed < 2 ? lerp(0.66, 0.56, clamp(speed / 2, 0, 1)) : lerp(0.44, 0.25, smoothstep(2, 7.8, speed));
}

/**
 * Walk, jog and sprint as one continuous gait. `phase` 0..1 covers two steps, the
 * left foot lands at 0 and the right at 0.5. During stance each foot moves back at
 * exactly the ground speed (`stride` metres per cycle), so feet do not slide.
 */
export function gait(p: Pose, phase: number, speed: number, stride: number): void {
  stand(p);
  const run = smoothstep(1.6, 4.4, speed);
  const fast = smoothstep(5, 7.8, speed);
  const go = smoothstep(0.1, 1.2, speed);
  const duty = dutyFor(speed);
  const reach = stride * duty;
  const lead = lerp(0.52, 0.36, run);
  for (let k = 0; k < 2; k++) {
    const side = k === 0 ? 1 : -1;
    let f = phase + (k === 0 ? 0 : 0.5);
    f -= Math.floor(f);
    let z: number, y: number, pitch: number;
    if (f < duty) {
      const s = f / duty;
      z = reach * (lead - s);
      const off = smoothstep(0.52, 1, s);
      pitch = off * lerp(0.6, 0.95, run) - (1 - smoothstep(0, 0.16, s)) * lerp(0.28, 0.08, fast) * go;
      y = Math.sin(Math.max(0, pitch)) * 0.14;
      z += (1 - Math.cos(pitch)) * 0.12;
    } else {
      const s = (f - duty) / (1 - duty);
      // Hermite from toe-off to touch-down, leaving and arriving at ground speed.
      const m = (-reach * (1 - duty)) / duty * 0.55;
      const s2 = s * s, s3 = s2 * s;
      const z0 = reach * (lead - 1), z1 = reach * lead;
      z = (2 * s3 - 3 * s2 + 1) * z0 + (s3 - 2 * s2 + s) * m + (3 * s2 - 2 * s3) * z1 + (s3 - s2) * m;
      const p0 = lerp(0.6, 0.95, run);
      pitch = lerp(p0, -lerp(0.28, 0.08, fast) * go, smoothstep(0, 0.85, s)) + run * 0.5 * Math.sin(Math.min(1, s * 1.8) * Math.PI);
      const early = Math.sin(Math.PI * Math.pow(s, 0.72));
      y = Math.sin(p0) * 0.14 * (1 - smoothstep(0, 0.5, s)) + early * lerp(0.05, lerp(0.24, 0.4, fast), run) * Math.max(0.25, go);
      z += (1 - Math.cos(p0)) * 0.12 * (1 - s);
    }
    foot(p, side, lerp(0.1, 0.055, run), y, z * go, pitch * go, 0.06, 0.05);
  }
  const a = phase * TAU;
  const c = Math.cos(a);
  const mid = Math.cos(2 * (a - duty * Math.PI));
  p[HIP + 1] = lerp(0.014, -0.034 - fast * 0.012, run) * mid * go - lerp(0.012, 0.06, run) * go;
  p[HIP] = lerp(0.028, 0.012, run) * Math.sin(a + 0.4) * go;
  p[J.hips + 1] = -lerp(0.1, 0.2, run) * c * go;
  p[J.hips] = lerp(0.02, 0.14, run) + fast * 0.13;
  p[J.hips + 2] = lerp(0.04, 0.03, run) * Math.sin(a) * go;
  p[J.spine] = lerp(0.03, 0.1, run) + fast * 0.07;
  p[J.chest] = lerp(0.0, 0.04, run);
  p[J.spine + 1] = lerp(0.06, 0.14, run) * c * go;
  p[J.chest + 1] = lerp(0.1, 0.26, run) * c * go;
  p[J.chest + 2] = -p[J.hips + 2] * 0.8;
  p[J.neck] = -lerp(0.02, 0.12, run);
  p[J.head] = -lerp(0.02, 0.12, run) - fast * 0.08 + Math.cos(2 * a) * 0.015;
  p[J.head + 1] = -(p[J.hips + 1] + p[J.spine + 1] + p[J.chest + 1]) * 0.9;
  const swing = lerp(0.36, 0.78, run) + fast * 0.22;
  const bendL = lerp(-0.3, -1.45, run);
  arm(p, 1, c * swing + 0.04 - run * 0.02, 0.28 * run, lerp(0.12, 0.2, run), bendL - c * -0.3 * run);
  arm(p, -1, -c * swing + 0.04 - run * 0.02, 0.22 * run, lerp(0.12, 0.24, run), bendL * 0.92 - c * 0.3 * run, lerp(0.95, 1.15, run));
  p[FOLLOW] = 1;
  p[GRIP_L] = p[GRIP_R] = lerp(0.28, 0.72, run);
}

/** Scrambling up steep ground: bent over, hands reaching for holds. */
export function scramble(p: Pose, phase: number, stride: number): void {
  gait(p, phase, 2.4, stride);
  const a = phase * TAU;
  const c = Math.cos(a);
  p[HIP + 1] = -0.16 + 0.025 * Math.cos(2 * a);
  p[HIP + 2] = -0.04;
  p[J.hips] = 0.42;
  p[J.spine] = 0.32;
  p[J.chest] = 0.12;
  p[J.neck] = -0.3;
  p[J.head] = -0.35;
  for (let k = 0; k < 2; k++) {
    const side = k === 0 ? 1 : -1;
    const r = 0.5 + 0.5 * c * -side;
    arm(p, side, lerp(-1.0, -2.25, r), 0.1, lerp(0.24, 0.14, r), lerp(-1.05, -0.3, r), side < 0 ? lerp(0.5, 0.2, r) : 0);
    const f = side > 0 ? FOOT_L : FOOT_R;
    p[f] = 0.13 * side;
    p[f + 1] = ANKLE + (p[f + 1] - ANKLE) * 1.5;
    p[f + 5] = 0.45 * side;
  }
}

/** Airborne: gathered on the way up, reaching for the ground on the way down. */
export function air(p: Pose, vy: number, t: number): void {
  stand(p);
  const up = smoothstep(-1.5, 3.5, vy);
  const long = smoothstep(-7, -13, vy);
  const wave = Math.sin(t * 11) * long;
  p[J.hips] = lerp(0.02, 0.14, up);
  p[J.spine] = lerp(0.12, 0.05, up) - long * 0.1;
  p[J.head] = lerp(0.18, -0.12, up);
  arm(p, 1, lerp(-0.5, 0.65, up) + wave * 0.5, 0.1, lerp(1.0, 0.5, up) + long * 0.5, lerp(-0.6, -1.0, up));
  arm(p, -1, lerp(-0.4, -1.75, up) - wave * 0.5, 0.1, lerp(1.0, 0.3, up) + long * 0.5, lerp(-0.6, -0.9, up), 0.5);
  foot(p, 1, 0.11, lerp(0.1, 0.42, up) + long * 0.1, lerp(0.16, 0.3, up) + wave * 0.12, lerp(-0.1, 0.25, up), 0.1, 0.15);
  foot(p, -1, 0.12, lerp(0.16, 0.12, up) + long * 0.1, lerp(-0.14, -0.38, up) - wave * 0.12, lerp(0.35, 0.95, up), 0.1, 0.15);
  p[FOLLOW] = 0;
}

/** Riding a steep slope down on the boots, leaning back, axe dragging. */
export function slide(p: Pose, t: number): void {
  stand(p);
  const w = Math.sin(t * 9) * 0.05;
  p[HIP + 1] = -0.4;
  p[HIP + 2] = -0.2;
  p[J.hips] = -0.32;
  p[J.hips + 1] = 0.2;
  p[J.spine] = 0.24;
  p[J.chest] = 0.14;
  p[J.head] = 0.02;
  p[J.head + 1] = -0.15;
  p[J.chest + 2] = w;
  arm(p, 1, -0.5 + w * 2, 0, 1.25 + w * 2, -0.35);
  arm(p, -1, 0.75 + w, -0.2, 0.62, -0.55, 1.3);
  foot(p, 1, 0.13, 0, 0.36, -0.12, 0.12, 0.25);
  foot(p, -1, 0.12, 0, 0.12, 0.05, 0.12, 0.3);
}

/** Dodge roll. k runs 0..1; the turn itself is the body pivot. */
export function roll(p: Pose, k: number): void {
  stand(p);
  const tuck = smoothstep(0, 0.2, k) * (1 - smoothstep(0.74, 1, k));
  p[PIVOT] = TAU * smoothstep(0.04, 0.9, k) * 0.55 + TAU * clamp((k - 0.04) / 0.84, 0, 1) * 0.45;
  p[PIVOT + 5] = 0.46;
  p[PIVOT + 3] = -0.08 * tuck - 0.2 * smoothstep(0.48, 0.66, k) * (1 - smoothstep(0.78, 0.96, k));
  p[HIP + 1] = -0.44 * tuck - 0.03;
  p[J.hips] = 0.35 * tuck;
  p[J.spine] = 0.62 * tuck;
  p[J.chest] = 0.5 * tuck;
  p[J.neck] = 0.4 * tuck;
  p[J.head] = 0.35 * tuck;
  arm(p, 1, lerp(-0.4, -1.15, tuck), 0.55 * tuck, 0.2, lerp(-0.5, -1.45, tuck));
  arm(p, -1, lerp(-0.4, -1.1, tuck), 0.4 * tuck, 0.26, lerp(-0.5, -1.4, tuck), 1.1);
  foot(p, 1, 0.11, 0.22 * tuck, 0.16 * tuck, 0.5 * tuck, 0, 0.3);
  foot(p, -1, 0.11, 0.2 * tuck, 0.1 * tuck - 0.03, 0.5 * tuck, 0, 0.3);
  p[FOLLOW] = 1 - tuck;
}

/** Collapse: k 0..1. Buckle to the knees, then down on one side of the chest. */
export function collapse(p: Pose, k: number): void {
  stand(p);
  const kneel = smoothstep(0, 0.42, k);
  const drop = smoothstep(0.4, 0.86, k);
  const settle = Math.sin(clamp((k - 0.82) / 0.18, 0, 1) * Math.PI) * 0.03;
  p[PIVOT] = drop * 1.46 - settle;
  p[PIVOT + 2] = -drop * 0.35;
  p[PIVOT + 3] = drop * 0.135;
  p[PIVOT + 4] = -drop * 0.45;
  p[HIP + 1] = -0.45 * kneel * (1 - drop) - 0.02;
  p[HIP + 2] = -0.02 * kneel;
  p[J.spine] = kneel * 0.28 * (1 - drop) - 0.06 * drop;
  p[J.chest] = kneel * 0.16 * (1 - drop) - 0.06 * drop;
  p[J.neck] = kneel * 0.32 * (1 - drop);
  p[J.head] = kneel * 0.3 * (1 - drop) - 0.1 * drop;
  p[J.head + 1] = drop * 0.85;
  arm(p, 1, lerp(0.05, -0.35, kneel) - drop * 2.0, drop * 0.2, 0.2 + drop * 0.35, lerp(-0.3, -0.7, kneel) - drop * 0.35);
  arm(p, -1, lerp(0.05, 0.1, kneel) - drop * 0.2, 0, 0.18 + drop * 0.6, lerp(-0.3, -0.45, kneel) + drop * 0.3, lerp(0.95, 1.5, drop));
  // Shins fold behind while kneeling, then stretch out, one knee drawn up.
  const fold = kneel * (1 - drop);
  foot(p, 1, 0.115 + drop * 0.05, fold * 0.02 + drop * 0.24, -0.36 * fold + drop * 0.06, 1.25 * fold + drop * 0.9, 0.1, 0.12 + drop * 0.5);
  foot(p, -1, 0.115, fold * 0.02 + drop * 0.01, -0.4 * fold - drop * 0.05, 1.25 * fold + drop * 0.95, 0.1, 0.12);
  p[FOLLOW] = 1 - Math.max(drop, kneel * 0.7);
}

/**
 * Sitting on the ground, hands resting, gentle sway: cross-legged in trousers,
 * back on the heels in a robe so the cloth drapes over the knees.
 */
export function sit(p: Pose, t: number, robe: boolean): void {
  p.fill(0);
  const breath = Math.sin(t * 1.3);
  p[HIP + 1] = robe ? -0.6 : -0.79;
  p[HIP + 2] = -0.08;
  p[J.hips] = robe ? 0.02 : -0.08;
  p[J.spine] = 0.12 + breath * 0.01;
  p[J.chest] = 0.04 - breath * 0.018;
  p[J.neck] = 0.06;
  p[J.head] = 0.05 + Math.sin(t * 0.4) * 0.06;
  p[J.head + 1] = Math.sin(t * 0.27) * 0.28;
  p[GRIP_L] = p[GRIP_R] = 0.34;
  arm(p, 1, -0.42, 0.5, 0.16, -0.95);
  arm(p, -1, -0.5, 0.62, 0.14, -1.05 + Math.sin(t * 2.1) * 0.03);
  if (robe) {
    foot(p, 1, 0.09, -0.01, -0.2, 1.45, 0, 0.06);
    foot(p, -1, 0.09, -0.01, -0.2, 1.45, 0, 0.06);
  } else {
    foot(p, 1, -0.13, -0.01, 0.2, 0.5, -0.9, 2.6);
    foot(p, -1, -0.12, 0.0, 0.31, 0.5, -0.9, 2.6);
  }
}

/** Hands and head while speaking; layered on whatever is under it. */
export function talkOver(p: Pose, t: number, w: number): void {
  const a = Math.sin(t * 2.6) * 0.6 + Math.sin(t * 4.3 + 0.7) * 0.4;
  const b = Math.sin(t * 2.1 + 1.9) * 0.6 + Math.sin(t * 5.1) * 0.3;
  const mix = (i: number, v: number) => (p[i] = lerp(p[i], v, w));
  mix(J.uArmL, -0.5 + a * 0.16);
  mix(J.uArmL + 1, -0.3);
  mix(J.uArmL + 2, 0.24 + b * 0.08);
  mix(J.lArmL, -1.25 + b * 0.32);
  mix(J.handL, a * 0.3);
  mix(GRIP_L, 0.22 + b * 0.16);
  mix(GRIP_R, 0.2 - a * 0.14);
  mix(J.uArmR, -0.42 - b * 0.18);
  mix(J.uArmR + 1, 0.3);
  mix(J.uArmR + 2, -0.22 - a * 0.08);
  mix(J.lArmR, -1.15 - a * 0.35);
  p[J.head] += Math.sin(t * 3.4) * 0.06 * w;
  p[J.head + 2] += Math.sin(t * 1.9) * 0.05 * w;
  p[J.chest + 1] += a * 0.05 * w;
}

export function waveOver(p: Pose, t: number, w: number): void {
  const mix = (i: number, v: number) => (p[i] = lerp(p[i], v, w));
  mix(J.uArmR, -0.35);
  mix(J.uArmR + 1, 0.0);
  mix(J.uArmR + 2, -2.35);
  mix(J.lArmR, -0.35);
  mix(J.lArmR + 2, -0.15 + Math.sin(t * 8) * 0.45);
  mix(J.handR, 0);
  mix(GRIP_R, 0.05);
  p[J.head + 2] += 0.08 * w;
  p[J.chest + 2] += 0.06 * w;
}

/**
 * Axe strike over the upper body. t in seconds since the press: up and back until
 * windUp, through the arc while active, then recovery. Returns the layer weight.
 */
export function strikeOver(p: Pose, t: number, windUp: number, activeEnd: number, duration: number): number {
  const up = smoothstep(0, windUp * 0.95, t);
  const hit = smoothstep(windUp * 0.95, activeEnd, t);
  const out = smoothstep(activeEnd + 0.03, duration, t);
  const w = Math.min(up * 1.4, 1) * (1 - out);
  const mix = (i: number, v: number) => (p[i] = lerp(p[i], v, w));
  mix(J.spine, lerp(-0.12, 0.3, hit));
  mix(J.spine + 1, lerp(-0.22, 0.3, hit));
  mix(J.chest, lerp(-0.18, 0.24, hit));
  mix(J.chest + 1, lerp(-0.62, 0.52, hit));
  mix(J.head, lerp(0.1, -0.25, hit));
  mix(J.head + 1, lerp(0.7, -0.6, hit));
  mix(J.uArmR, lerp(-2.75, -1.0, hit));
  mix(J.uArmR + 1, lerp(-0.1, 0.1, hit));
  mix(J.uArmR + 2, lerp(-0.42, -0.06, hit));
  mix(J.lArmR, lerp(-1.25, -0.22, hit));
  mix(J.handR, lerp(-0.35, 0.75, hit));
  mix(J.uArmL, lerp(-0.95, 0.55, hit));
  mix(J.uArmL + 2, lerp(0.35, 0.5, hit));
  mix(J.lArmL, -0.9);
  p[HIP + 1] -= 0.07 * w * hit;
  p[HIP + 2] += lerp(-0.05, 0.1, hit) * w;
  return w;
}

/** Left arm held out with the lantern. */
export function lanternOver(p: Pose, sway: number, w: number): void {
  const mix = (i: number, v: number) => (p[i] = lerp(p[i], v, w));
  mix(J.uArmL, -0.72 + sway * 0.06);
  mix(J.uArmL + 1, 0.15);
  mix(J.uArmL + 2, 0.36);
  mix(J.lArmL, -1.0 + sway * 0.05);
  mix(J.handL, 0.3);
}

/**
 * Getting up again: progress runs 1 (lying) to 0 (standing). The hands go under the
 * chest first, then a knee, then the body straightens.
 */
export function rise(p: Pose, k: number): void {
  collapse(p, k);
  const push = smoothstep(1, 0.8, k) * smoothstep(0.35, 0.6, k);
  const knee = smoothstep(0.62, 0.42, k) * smoothstep(0.05, 0.3, k);
  p[J.uArmL] -= push * 0.5;
  p[J.uArmR] -= push * 1.1;
  p[J.lArmL] -= push * 0.6;
  p[J.lArmR] -= push * 0.9;
  p[J.neck] -= push * 0.3;
  // One boot planted, a hand on that knee.
  p[FOOT_L + 1] = lerp(p[FOOT_L + 1], ANKLE, knee);
  p[FOOT_L + 2] = lerp(p[FOOT_L + 2], 0.26, knee);
  p[FOOT_L + 3] *= 1 - knee;
  p[J.uArmL] = lerp(p[J.uArmL], -0.75, knee);
  p[J.lArmL] = lerp(p[J.lArmL], -0.5, knee);
  p[J.spine] += knee * 0.22;
}

/** At the top: a breath, then the axe goes up and stays there. `k` 0..1 brings it in. */
export function cheer(p: Pose, t: number, k: number): void {
  stand(p);
  const gather = smoothstep(0, 0.35, k) * (1 - smoothstep(0.35, 0.6, k));
  const up = smoothstep(0.35, 0.75, k);
  const pump = Math.max(0, Math.sin(t * 5.2)) * up * 0.16;
  const breath = Math.sin(t * 2.6);
  p[HIP + 1] -= 0.09 * gather - 0.01 * up;
  p[J.spine] = 0.16 * gather - 0.1 * up + breath * 0.012;
  p[J.chest] = 0.1 * gather - 0.16 * up - breath * 0.02;
  p[J.head] = 0.2 * gather - 0.24 * up;
  p[J.chest + 2] = 0.07 * up;
  arm(p, -1, lerp(-0.5, -2.75, up) - pump, 0.1, lerp(0.2, 0.32, up), lerp(-1.3, -0.24, up) - pump * 1.2, 0.5);
  arm(p, 1, lerp(-0.4, -0.5, up), 0.3, lerp(0.2, 1.05, up), lerp(-1.3, -1.15, up) + pump, 0);
  p[GRIP_L] = lerp(0.3, 0.95, up);
  foot(p, 1, 0.16, 0, 0.05, 0, 0.3, 0.2);
  foot(p, -1, 0.16, 0, -0.06, 0, 0.3, 0.2);
}

/** Hurt badly: bent over a hand on the ribs, swaying; with `phase` >= 0 it limps. */
export function weakOver(p: Pose, t: number, w: number, phase: number): void {
  const sway = Math.sin(t * 1.15) * 0.6 + Math.sin(t * 2.3 + 1) * 0.4;
  const mix = (i: number, v: number, k = 1) => (p[i] = lerp(p[i], v, w * k));
  p[J.spine] += 0.17 * w;
  p[J.chest] += 0.09 * w;
  p[J.spine + 2] += (0.09 + sway * 0.05) * w;
  p[J.head] += 0.06 * w;
  p[J.head + 2] -= sway * 0.05 * w;
  p[HIP] += sway * 0.018 * w;
  p[HIP + 1] -= 0.03 * w;
  mix(J.uArmL, -0.28);
  mix(J.uArmL + 1, -0.95);
  mix(J.uArmL + 2, 0.22);
  mix(J.lArmL, -1.72);
  mix(GRIP_L, 0.4);
  if (phase >= 0) {
    // The weight drops onto the good leg.
    const dip = Math.max(0, Math.sin(phase * TAU));
    p[HIP + 1] -= dip * 0.035 * w;
    p[J.spine + 2] += dip * 0.09 * w;
  }
}

/** Something went by too close: shoulders up, arm across the face. */
export function braceOver(p: Pose, w: number): void {
  const mix = (i: number, v: number) => (p[i] = lerp(p[i], v, w));
  mix(J.uArmL, -1.65);
  mix(J.uArmL + 1, -0.7);
  mix(J.uArmL + 2, 0.35);
  mix(J.lArmL, -1.5);
  mix(GRIP_L, 0.7);
  p[J.spine] += 0.2 * w;
  p[J.chest] += 0.12 * w;
  p[J.chest + 1] -= 0.2 * w;
  p[J.head] += 0.2 * w;
  p[HIP + 1] -= 0.09 * w;
}

/** Palms held out to the fire, turned over now and then. */
export function warmOver(p: Pose, t: number, w: number): void {
  const mix = (i: number, v: number) => (p[i] = lerp(p[i], v, w));
  const rub = Math.sin(t * 1.4) * 0.05;
  mix(J.uArmL, -0.62 + rub);
  mix(J.uArmL + 1, -0.12);
  mix(J.uArmL + 2, 0.12);
  mix(J.lArmL, -0.92 - rub);
  mix(J.handL, -0.75);
  mix(J.uArmR, -0.66 - rub);
  mix(J.uArmR + 1, 0.12);
  mix(J.uArmR + 2, -0.12);
  mix(J.lArmR, -0.88 + rub);
  mix(J.handR, -0.75);
  mix(GRIP_L, 0.1);
  mix(GRIP_R, 0.1);
  p[J.spine] += 0.06 * w;
}

/** Heavy breathing: shoulders and ribs, hands on the thighs when standing still. */
export function pantOver(p: Pose, breath: number, w: number, still: boolean): void {
  const b = Math.sin(breath);
  p[J.chest] -= b * 0.075 * w;
  p[J.spine] += (still ? 0.24 : 0.05) * w + b * 0.02 * w;
  p[J.neck] += b * 0.03 * w;
  p[J.head] -= (still ? 0.2 : 0) * w;
  p[HIP + 1] += b * 0.008 * w;
  p[J.uArmL + 2] += (0.05 + b * 0.05) * w;
  p[J.uArmR + 2] -= (0.05 + b * 0.05) * w;
}

/** Tremor for bodies that are busy with something else. */
export function shiverOver(p: Pose, t: number, w: number): void {
  const tremor = (Math.sin(t * 47) + Math.sin(t * 61 + 1)) * 0.5 * w;
  p[J.chest + 2] += tremor * 0.018;
  p[J.head + 1] += tremor * 0.025;
  p[J.uArmL + 2] += (0.0 - 0.06) * w + tremor * 0.03;
  p[J.uArmR + 2] += 0.06 * w + tremor * 0.03;
  p[J.chest] += 0.05 * w;
}
