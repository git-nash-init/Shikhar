/** Anatomy of the four-legged creatures: wolf, snow leopard, bear and yak. Metres, facing +Z. */
import * as THREE from 'three';
import type { FigureShape, JointDef, Surf, V3 } from './sculpt';

const PLAIN: Surf = [0, 0, 0, 0];
const FUR: Surf = [0, 1, 0, 0];
const SPOTS: Surf = [0, 0.6, 1, 0];
const EYE: Surf = [1, 0, 0, 0];

interface QuadJoints {
  pelvis: V3; spine: V3; chest: V3; neck: V3; head: V3; jaw: V3;
  tail: [V3, V3, V3];
  shoulder: V3; elbow: V3; wrist: V3;
  hip: V3; knee: V3; hock: V3;
}

/** Joint order is shared by all four so one animation routine drives them. */
export const QUAD_JOINTS = [
  'pelvis', 'spine', 'chest', 'neck', 'head', 'jaw', 'tail1', 'tail2', 'tail3',
  'foreUL', 'foreLL', 'pawL', 'foreUR', 'foreLR', 'pawR',
  'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR',
] as const;

function joints(q: QuadJoints): JointDef[] {
  const mirror = (v: V3): V3 => [-v[0], v[1], v[2]];
  const at: Record<string, [string | null, V3]> = {
    pelvis: [null, q.pelvis], spine: ['pelvis', q.spine], chest: ['spine', q.chest], neck: ['chest', q.neck],
    head: ['neck', q.head], jaw: ['head', q.jaw],
    tail1: ['pelvis', q.tail[0]], tail2: ['tail1', q.tail[1]], tail3: ['tail2', q.tail[2]],
    foreUL: ['chest', q.shoulder], foreLL: ['foreUL', q.elbow], pawL: ['foreLL', q.wrist],
    foreUR: ['chest', mirror(q.shoulder)], foreLR: ['foreUR', mirror(q.elbow)], pawR: ['foreLR', mirror(q.wrist)],
    thighL: ['pelvis', q.hip], shinL: ['thighL', q.knee], footL: ['shinL', q.hock],
    thighR: ['pelvis', mirror(q.hip)], shinR: ['thighR', mirror(q.knee)], footR: ['shinR', mirror(q.hock)],
  };
  return QUAD_JOINTS.map((name) => ({ name, parent: at[name][0], at: at[name][1] }));
}

// ---------------------------------------------------------------- wolf

const W = { back: 0x4a443e, side: 0x7b7060, leg: 0x9c8f79, pale: 0xb9ad97, dark: 0x2a2624 };

export const wolf: FigureShape = {
  joints: joints({
    pelvis: [0, 0.84, -0.4], spine: [0, 0.84, -0.14], chest: [0, 0.84, 0.14], neck: [0, 0.92, 0.38], head: [0, 1.06, 0.62], jaw: [0, 1.03, 0.7],
    tail: [[0, 0.86, -0.54], [0, 0.72, -0.74], [0, 0.55, -0.9]],
    shoulder: [0.1, 0.74, 0.28], elbow: [0.125, 0.47, 0.18], wrist: [0.125, 0.17, 0.23],
    hip: [0.1, 0.78, -0.4], knee: [0.13, 0.49, -0.28], hock: [0.125, 0.25, -0.53],
  }),
  groups: [
    {
      cell: 0.034,
      rough: { amp: 0.035, freq: 14 },
      prims: [
        { j: 'pelvis', a: [0, 0.83, -0.44], b: [0, 0.85, -0.22], r: 0.145, r2: 0.13, s: [0.86, 1, 1], c: W.side },
        { j: 'spine', a: [0, 0.83, -0.2], b: [0, 0.81, 0.08], r: 0.13, r2: 0.175, s: [0.82, 1.02, 1], c: W.side },
        { j: 'chest', a: [0, 0.79, 0.08], b: [0, 0.81, 0.32], r: 0.195, r2: 0.165, s: [0.8, 1.12, 1], c: W.side, k: 0.1 },
        { j: 'chest', a: [0, 0.95, 0.2], b: [0, 0.94, -0.02], r: 0.07, r2: 0.05, c: W.back, k: 0.1 },
        { j: 'chest', a: [0, 0.7, 0.36], b: [0, 0.8, 0.42], r: 0.11, c: W.pale, k: 0.1 },
        { j: 'neck', a: [0, 0.87, 0.34], b: [0, 1.03, 0.57], r: 0.155, r2: 0.105, s: [0.9, 1.05, 1], c: W.side, k: 0.1 },
        { j: 'tail1', a: [0, 0.86, -0.54], b: [0, 0.72, -0.74], r: 0.05, r2: 0.078, c: W.side },
        { j: 'tail2', a: [0, 0.72, -0.74], b: [0, 0.55, -0.9], r: 0.078, r2: 0.068, c: W.side },
        { j: 'tail3', a: [0, 0.55, -0.9], b: [0, 0.43, -0.98], r: 0.066, r2: 0.018, c: W.dark },
        { j: 'foreUL', a: [0.085, 0.78, 0.26], b: [0.12, 0.47, 0.18], r: 0.1, r2: 0.055, c: W.side, k: 0.08, m: true },
        { j: 'foreLL', a: [0.125, 0.47, 0.18], b: [0.125, 0.17, 0.23], r: 0.052, r2: 0.034, c: W.leg, k: 0.03, m: true },
        { j: 'pawL', a: [0.125, 0.17, 0.23], b: [0.125, 0.05, 0.25], r: 0.034, r2: 0.036, c: W.leg, k: 0.02, m: true },
        { j: 'pawL', a: [0.125, 0.036, 0.25], b: [0.125, 0.034, 0.325], r: 0.046, r2: 0.036, s: [1.1, 0.8, 1], c: W.leg, k: 0.03, m: true },
        { j: 'thighL', a: [0.08, 0.78, -0.42], b: [0.125, 0.49, -0.29], r: 0.13, r2: 0.066, s: [0.8, 1, 1.05], c: W.side, k: 0.08, m: true },
        { j: 'shinL', a: [0.128, 0.49, -0.29], b: [0.125, 0.25, -0.53], r: 0.06, r2: 0.034, c: W.leg, k: 0.03, m: true },
        { j: 'footL', a: [0.125, 0.25, -0.53], b: [0.125, 0.06, -0.47], r: 0.033, r2: 0.032, c: W.leg, k: 0.02, m: true },
        { j: 'footL', a: [0.125, 0.036, -0.46], b: [0.125, 0.034, -0.38], r: 0.044, r2: 0.036, s: [1.1, 0.8, 1], c: W.leg, k: 0.03, m: true },
      ],
      tufts: [
        { count: 260, length: 0.13, width: 0.028, flow: [0, -0.25, -1], lay: 0.78, where: (_x, y, z, ny, j) => (j === 'neck' || (j === 'chest' && y > 0.8) ? 1 : j.startsWith('tail') ? 1 : j === 'spine' || j === 'pelvis' ? (ny > 0.2 ? 0.7 : 0.5) : z > 0.3 && y > 0.6 ? 0.8 : 0) },
      ],
    },
    {
      cell: 0.021,
      prims: [
        { j: 'head', a: [0, 1.075, 0.6], b: [0, 1.075, 0.71], r: 0.098, r2: 0.076, s: [1, 0.92, 1], c: W.side },
        { j: 'head', a: [0.05, 1.035, 0.65], b: [0.035, 1.02, 0.74], r: 0.055, r2: 0.03, c: W.pale, m: true },
        { j: 'head', a: [0, 1.05, 0.74], b: [0, 1.025, 0.9], r: 0.052, r2: 0.034, s: [0.95, 0.95, 1], c: W.side, k: 0.04 },
        { j: 'head', a: [0.035, 1.112, 0.7], b: [0.05, 1.12, 0.64], r: 0.024, c: W.back, k: 0.03, m: true },
        { j: 'jaw', a: [0, 0.985, 0.7], b: [0, 0.972, 0.865], r: 0.032, r2: 0.021, c: W.pale, k: 0.008 },
        { j: 'head', a: [0.04, 1.082, 0.745], r: 0.02, c: W.dark, k: 0.02, cut: true, m: true },
      ],
    },
  ],
  spikes: [
    { j: 'head', path: [[0.058, 1.13, 0.6], [0.076, 1.185, 0.587], [0.082, 1.24, 0.578]], r: 0.046, c: W.back, c2: W.dark, flat: 0.75, sides: 6, surf: FUR, m: true },
    { j: 'head', path: [[0.022, 1.0, 0.875], [0.022, 0.955, 0.878]], r: 0.009, c: 0xe8e0cc, sides: 4, m: true },
    { j: 'jaw', path: [[0.016, 0.985, 0.85], [0.018, 1.02, 0.856]], r: 0.007, c: 0xe8e0cc, sides: 4, m: true },
  ],
  balls: [
    { j: 'head', at: [0, 1.036, 0.928], r: 0.019, s: [1.1, 0.8, 0.8], c: 0x0c0a0a },
    { j: 'head', at: [0.045, 1.086, 0.748], r: 0.0145, c: 0xffb030, surf: EYE, m: true },
  ],
  tint(c, _x, y, z, _nx, ny, _nz, surf) {
    if (surf[1] < 0.5) return;
    // Dark saddle along the back, pale underneath.
    const back = Math.min(1, Math.max(0, (y - 0.86) * 7 + ny * 0.5));
    if (z < 0.55) {
      c.multiplyScalar(1 - 0.45 * back);
      if (ny < -0.35 && y > 0.55) c.multiplyScalar(1.35);
    }
  },
};

// ---------------------------------------------------------------- snow leopard

const L = { coat: 0xb8b2a6, pale: 0xdcd8ce, dark: 0x2c2a2a };

export const leopard: FigureShape = {
  joints: joints({
    pelvis: [0, 0.66, -0.46], spine: [0, 0.66, -0.16], chest: [0, 0.64, 0.18], neck: [0, 0.7, 0.42], head: [0, 0.8, 0.62], jaw: [0, 0.77, 0.68],
    tail: [[0, 0.68, -0.62], [0, 0.46, -0.92], [0, 0.36, -1.28]],
    shoulder: [0.11, 0.56, 0.3], elbow: [0.135, 0.34, 0.2], wrist: [0.135, 0.12, 0.26],
    hip: [0.11, 0.6, -0.46], knee: [0.145, 0.36, -0.32], hock: [0.14, 0.2, -0.58],
  }),
  groups: [
    {
      cell: 0.034,
      rough: { amp: 0.018, freq: 16 },
      prims: [
        { j: 'pelvis', a: [0, 0.65, -0.52], b: [0, 0.66, -0.24], r: 0.145, r2: 0.125, s: [0.9, 1, 1], c: L.coat, surf: SPOTS },
        { j: 'spine', a: [0, 0.65, -0.24], b: [0, 0.63, 0.1], r: 0.125, r2: 0.155, s: [0.9, 1, 1], c: L.coat, surf: SPOTS, k: 0.1 },
        { j: 'chest', a: [0, 0.61, 0.1], b: [0, 0.62, 0.36], r: 0.165, r2: 0.145, s: [0.88, 1.08, 1], c: L.coat, surf: SPOTS, k: 0.1 },
        { j: 'chest', a: [0.075, 0.74, 0.27], r: 0.065, c: L.coat, surf: SPOTS, k: 0.08, m: true },
        { j: 'neck', a: [0, 0.68, 0.38], b: [0, 0.79, 0.58], r: 0.125, r2: 0.105, c: L.coat, surf: SPOTS, k: 0.1 },
        { j: 'tail1', a: [0, 0.68, -0.6], b: [0, 0.46, -0.92], r: 0.058, r2: 0.07, c: L.coat, surf: SPOTS },
        { j: 'tail2', a: [0, 0.46, -0.92], b: [0, 0.36, -1.28], r: 0.07, r2: 0.074, c: L.coat, surf: SPOTS },
        { j: 'tail3', a: [0, 0.36, -1.28], b: [0, 0.44, -1.58], r: 0.074, r2: 0.05, c: L.dark, surf: FUR },
        { j: 'foreUL', a: [0.1, 0.6, 0.3], b: [0.132, 0.34, 0.2], r: 0.105, r2: 0.066, c: L.coat, surf: SPOTS, k: 0.08, m: true },
        { j: 'foreLL', a: [0.135, 0.34, 0.2], b: [0.135, 0.12, 0.26], r: 0.064, r2: 0.048, c: L.coat, surf: SPOTS, k: 0.03, m: true },
        { j: 'pawL', a: [0.135, 0.12, 0.26], b: [0.135, 0.05, 0.28], r: 0.048, c: L.pale, k: 0.03, m: true },
        { j: 'pawL', a: [0.135, 0.045, 0.28], b: [0.135, 0.04, 0.36], r: 0.062, r2: 0.05, s: [1.15, 0.8, 1], c: L.pale, k: 0.03, m: true },
        { j: 'thighL', a: [0.095, 0.61, -0.47], b: [0.142, 0.36, -0.33], r: 0.135, r2: 0.074, s: [0.85, 1, 1.05], c: L.coat, surf: SPOTS, k: 0.08, m: true },
        { j: 'shinL', a: [0.143, 0.36, -0.33], b: [0.14, 0.2, -0.58], r: 0.068, r2: 0.043, c: L.coat, surf: SPOTS, k: 0.03, m: true },
        { j: 'footL', a: [0.14, 0.2, -0.58], b: [0.14, 0.06, -0.52], r: 0.042, r2: 0.044, c: L.pale, k: 0.02, m: true },
        { j: 'footL', a: [0.14, 0.045, -0.5], b: [0.14, 0.04, -0.42], r: 0.058, r2: 0.048, s: [1.15, 0.8, 1], c: L.pale, k: 0.03, m: true },
      ],
      tufts: [
        { count: 170, length: 0.09, width: 0.024, flow: [0, -0.3, -1], lay: 0.82, where: (_x, y, _z, ny, j) => (j === 'tail2' || j === 'tail3' ? 1 : j === 'neck' ? 0.8 : ny < -0.4 && y > 0.4 ? 0.8 : j === 'chest' ? 0.35 : 0) },
      ],
    },
    {
      cell: 0.021,
      prims: [
        { j: 'head', a: [0, 0.82, 0.62], b: [0, 0.81, 0.69], r: 0.105, r2: 0.09, s: [1.02, 0.9, 1], c: L.coat, surf: [0, 0.6, 0.45, 0] },
        { j: 'head', a: [0, 0.79, 0.73], b: [0, 0.777, 0.79], r: 0.052, r2: 0.044, s: [1.15, 0.9, 1], c: L.pale, k: 0.05 },
        { j: 'head', a: [0.032, 0.77, 0.775], r: 0.032, c: L.pale, k: 0.02, m: true },
        { j: 'head', a: [0.045, 0.865, 0.705], b: [0.06, 0.87, 0.66], r: 0.022, c: L.coat, k: 0.03, m: true },
        { j: 'jaw', a: [0, 0.735, 0.69], b: [0, 0.728, 0.775], r: 0.036, r2: 0.026, c: L.pale, k: 0.008 },
        { j: 'head', a: [0.048, 0.833, 0.755], r: 0.02, c: L.dark, k: 0.02, cut: true, m: true },
      ],
    },
  ],
  spikes: [
    { j: 'head', path: [[0.076, 0.87, 0.6], [0.09, 0.9, 0.596], [0.095, 0.918, 0.594]], r: 0.036, tip: 0.02, c: L.coat, c2: L.dark, flat: 0.85, sides: 6, surf: FUR, m: true },
    { j: 'head', path: [[0.022, 0.755, 0.8], [0.022, 0.705, 0.803]], r: 0.009, c: 0xf2ecdc, sides: 4, m: true },
    { j: 'pawL', path: [[0.16, 0.045, 0.39], [0.165, 0.012, 0.43]], r: 0.011, c: 0x3a3430, sides: 4, m: true },
    { j: 'pawL', path: [[0.115, 0.045, 0.39], [0.112, 0.012, 0.43]], r: 0.011, c: 0x3a3430, sides: 4, m: true },
  ],
  balls: [
    { j: 'head', at: [0, 0.803, 0.828], r: 0.017, s: [1.2, 0.8, 0.7], c: 0x6b3a38 },
    { j: 'head', at: [0.05, 0.834, 0.755], r: 0.0145, c: 0xa8f0b0, surf: EYE, m: true },
  ],
  tint(c, _x, y, _z, _nx, ny, _nz, surf) {
    if (ny < -0.3 && surf[1] > 0.3) c.lerp(PALE, 0.7);
    if (y > 0.7) c.multiplyScalar(0.92);
  },
};

// ---------------------------------------------------------------- bear

const B = { coat: 0x5a3c24, light: 0x8a6440, dark: 0x2e1e14, muzzle: 0xa07c55 };

export const bear: FigureShape = {
  joints: joints({
    pelvis: [0, 1.05, -0.62], spine: [0, 1.06, -0.2], chest: [0, 1.08, 0.24], neck: [0, 1.1, 0.6], head: [0, 1.12, 0.94], jaw: [0, 1.06, 1.05],
    tail: [[0, 1.1, -0.92], [0, 1.02, -1.0], [0, 0.96, -1.04]],
    shoulder: [0.24, 0.9, 0.42], elbow: [0.28, 0.52, 0.32], wrist: [0.28, 0.17, 0.4],
    hip: [0.24, 0.95, -0.6], knee: [0.29, 0.54, -0.44], hock: [0.28, 0.2, -0.68],
  }),
  groups: [
    {
      cell: 0.062,
      rough: { amp: 0.07, freq: 9 },
      prims: [
        { j: 'pelvis', a: [0, 1.0, -0.66], b: [0, 1.0, -0.32], r: 0.36, r2: 0.36, s: [0.95, 1, 1], c: B.coat },
        { j: 'spine', a: [0, 0.98, -0.3], b: [0, 1.0, 0.14], r: 0.37, r2: 0.37, s: [0.95, 1, 1], c: B.coat, k: 0.15 },
        { j: 'chest', a: [0, 1.0, 0.16], b: [0, 1.0, 0.44], r: 0.37, r2: 0.31, s: [0.95, 1.05, 1], c: B.coat, k: 0.15 },
        // The shoulder hump that sets a brown bear apart.
        { j: 'chest', a: [0, 1.32, 0.3], b: [0, 1.24, 0.1], r: 0.2, r2: 0.16, c: B.light, k: 0.18 },
        { j: 'neck', a: [0, 1.06, 0.54], b: [0, 1.12, 0.88], r: 0.29, r2: 0.21, c: B.coat, k: 0.15 },
        { j: 'tail1', a: [0, 1.1, -0.96], r: 0.09, c: B.coat, k: 0.05 },
        { j: 'foreUL', a: [0.2, 0.96, 0.4], b: [0.28, 0.52, 0.32], r: 0.22, r2: 0.145, c: B.dark, k: 0.12, m: true },
        { j: 'foreLL', a: [0.28, 0.52, 0.32], b: [0.28, 0.17, 0.4], r: 0.145, r2: 0.115, c: B.dark, k: 0.06, m: true },
        { j: 'pawL', a: [0.28, 0.12, 0.42], b: [0.28, 0.09, 0.56], r: 0.125, r2: 0.1, s: [1.1, 0.85, 1], c: B.dark, k: 0.06, m: true },
        { j: 'thighL', a: [0.19, 0.95, -0.64], b: [0.29, 0.54, -0.46], r: 0.27, r2: 0.165, s: [0.85, 1, 1], c: B.coat, k: 0.12, m: true },
        { j: 'shinL', a: [0.29, 0.54, -0.46], b: [0.28, 0.2, -0.66], r: 0.155, r2: 0.11, c: B.dark, k: 0.06, m: true },
        { j: 'footL', a: [0.28, 0.13, -0.66], b: [0.28, 0.09, -0.46], r: 0.115, r2: 0.1, s: [1.1, 0.85, 1], c: B.dark, k: 0.06, m: true },
      ],
      tufts: [
        { count: 380, length: 0.17, width: 0.042, flow: [0, -0.6, -1], lay: 0.8, where: (_x, y, _z, ny, j) => (y < 0.4 ? 0 : j === 'neck' || j === 'chest' ? 1 : ny < -0.2 ? 0.9 : 0.6) },
      ],
    },
    {
      cell: 0.034,
      prims: [
        { j: 'head', a: [0, 1.14, 0.93], b: [0, 1.14, 1.04], r: 0.2, r2: 0.165, s: [1.05, 0.95, 1], c: B.coat },
        { j: 'head', a: [0.1, 1.07, 0.97], r: 0.1, c: B.light, k: 0.08, m: true },
        { j: 'head', a: [0, 1.1, 1.12], b: [0, 1.075, 1.3], r: 0.095, r2: 0.072, s: [1, 0.95, 1], c: B.muzzle, k: 0.07 },
        { j: 'head', a: [0.075, 1.235, 1.06], b: [0.11, 1.24, 0.98], r: 0.045, c: B.coat, k: 0.06, m: true },
        { j: 'head', a: [0.15, 1.3, 0.9], r: 0.07, s: [1, 1, 0.6], c: B.dark, k: 0.03, m: true },
        { j: 'jaw', a: [0, 0.99, 1.07], b: [0, 0.98, 1.25], r: 0.062, r2: 0.045, c: B.coat, k: 0.012 },
        { j: 'head', a: [0.08, 1.185, 1.135], r: 0.03, c: B.dark, k: 0.03, cut: true, m: true },
      ],
      tufts: [{ count: 60, length: 0.1, width: 0.035, flow: [0, -0.6, -1], lay: 0.75, where: (_x, _y, z) => (z < 1 ? 1 : 0) }],
    },
  ],
  spikes: [
    { j: 'head', path: [[0.045, 1.02, 1.28], [0.047, 0.945, 1.29]], r: 0.017, c: 0xf0e6cc, sides: 4, m: true },
    { j: 'jaw', path: [[0.036, 1.0, 1.25], [0.038, 1.065, 1.262]], r: 0.014, c: 0xf0e6cc, sides: 4, m: true },
    { j: 'pawL', path: [[0.21, 0.09, 0.63], [0.21, 0.06, 0.7], [0.21, 0.01, 0.73]], r: 0.02, c: 0x2a2420, c2: 0x8a7a60, sides: 4, m: true },
    { j: 'pawL', path: [[0.28, 0.09, 0.65], [0.28, 0.06, 0.72], [0.28, 0.01, 0.75]], r: 0.02, c: 0x2a2420, c2: 0x8a7a60, sides: 4, m: true },
    { j: 'pawL', path: [[0.35, 0.09, 0.63], [0.35, 0.06, 0.7], [0.35, 0.01, 0.73]], r: 0.02, c: 0x2a2420, c2: 0x8a7a60, sides: 4, m: true },
  ],
  balls: [
    { j: 'head', at: [0, 1.105, 1.365], r: 0.038, s: [1.2, 0.85, 0.8], c: 0x0e0a08 },
    { j: 'head', at: [0.084, 1.186, 1.142], r: 0.019, c: 0xff9a3a, surf: EYE, m: true },
  ],
  tint(c, _x, y, z, _nx, ny) {
    // Sun-bleached fur along the top line.
    if (z < 0.95) c.lerp(LIGHT, Math.min(0.55, Math.max(0, (y - 1.05) * 1.1) * Math.max(0, ny + 0.2)));
  },
};

// ---------------------------------------------------------------- yak

const Y = { coat: 0x2f2420, warm: 0x4d3a2e, pale: 0xb8ac9c, horn: 0x8d8272 };

export const yak: FigureShape = {
  joints: joints({
    pelvis: [0, 1.22, -0.68], spine: [0, 1.22, -0.2], chest: [0, 1.24, 0.3], neck: [0, 1.16, 0.7], head: [0, 1.02, 1.0], jaw: [0, 0.92, 1.08],
    tail: [[0, 1.26, -1.04], [0, 0.98, -1.16], [0, 0.7, -1.2]],
    shoulder: [0.22, 0.9, 0.46], elbow: [0.24, 0.56, 0.38], wrist: [0.24, 0.2, 0.42],
    hip: [0.22, 0.95, -0.7], knee: [0.25, 0.6, -0.58], hock: [0.24, 0.28, -0.76],
  }),
  groups: [
    {
      cell: 0.066,
      rough: { amp: 0.06, freq: 8 },
      prims: [
        { j: 'pelvis', a: [0, 1.14, -0.76], b: [0, 1.16, -0.4], r: 0.38, r2: 0.38, s: [0.9, 1, 1], c: Y.coat },
        { j: 'spine', a: [0, 1.12, -0.4], b: [0, 1.14, 0.1], r: 0.39, r2: 0.42, s: [0.9, 1, 1], c: Y.coat, k: 0.16 },
        { j: 'chest', a: [0, 1.14, 0.1], b: [0, 1.12, 0.46], r: 0.43, r2: 0.37, s: [0.88, 1.05, 1], c: Y.coat, k: 0.16 },
        { j: 'chest', a: [0, 1.55, 0.3], b: [0, 1.42, -0.02], r: 0.22, r2: 0.18, c: Y.warm, k: 0.22 },
        // Skirt of long hair hanging from the flanks.
        { j: 'spine', a: [0.26, 0.86, -0.5], b: [0.27, 0.84, 0.36], r: 0.15, s: [0.7, 1.6, 1], c: Y.coat, k: 0.16, m: true },
        { j: 'neck', a: [0, 1.14, 0.62], b: [0, 1.06, 0.94], r: 0.31, r2: 0.2, c: Y.coat, k: 0.16 },
        { j: 'neck', a: [0, 0.86, 0.66], b: [0, 0.84, 0.86], r: 0.16, r2: 0.1, s: [0.7, 1.3, 1], c: Y.coat, k: 0.12 },
        { j: 'tail1', a: [0, 1.24, -1.08], b: [0, 0.98, -1.16], r: 0.07, r2: 0.09, c: Y.coat },
        { j: 'tail2', a: [0, 0.98, -1.16], b: [0, 0.7, -1.2], r: 0.1, r2: 0.14, c: Y.warm },
        { j: 'tail3', a: [0, 0.7, -1.2], b: [0, 0.48, -1.2], r: 0.14, r2: 0.05, c: Y.warm },
        { j: 'foreUL', a: [0.2, 0.94, 0.44], b: [0.24, 0.56, 0.38], r: 0.18, r2: 0.12, c: Y.coat, k: 0.12, m: true },
        { j: 'foreLL', a: [0.24, 0.56, 0.38], b: [0.24, 0.2, 0.42], r: 0.105, r2: 0.066, c: Y.coat, k: 0.05, m: true },
        { j: 'pawL', a: [0.24, 0.2, 0.42], b: [0.24, 0.07, 0.45], r: 0.066, r2: 0.082, c: 0x15110f, k: 0.03, m: true, surf: PLAIN },
        { j: 'thighL', a: [0.2, 0.98, -0.74], b: [0.25, 0.6, -0.6], r: 0.22, r2: 0.13, c: Y.coat, k: 0.12, m: true },
        { j: 'shinL', a: [0.25, 0.6, -0.6], b: [0.24, 0.28, -0.76], r: 0.115, r2: 0.07, c: Y.coat, k: 0.05, m: true },
        { j: 'footL', a: [0.24, 0.28, -0.76], b: [0.24, 0.07, -0.7], r: 0.066, r2: 0.08, c: 0x15110f, k: 0.03, m: true, surf: PLAIN },
      ],
      tufts: [
        { count: 420, length: 0.34, width: 0.05, flow: [0, -1, -0.15], lay: 0.9, where: (x, y, _z, ny, j) => (j.startsWith('foreL') || j.startsWith('paw') || j.startsWith('foot') || j.startsWith('shin') ? 0 : j.startsWith('tail') ? 0.8 : y < 1.05 && Math.abs(x) > 0.1 ? 1.1 : j === 'neck' ? 0.8 : ny > 0.5 ? 0.35 : 0.65) },
      ],
    },
    {
      cell: 0.04,
      prims: [
        { j: 'head', a: [0, 1.06, 0.98], b: [0, 0.98, 1.12], r: 0.17, r2: 0.13, c: Y.coat },
        { j: 'head', a: [0, 0.97, 1.12], b: [0, 0.83, 1.3], r: 0.12, r2: 0.105, s: [1.05, 1, 1], c: Y.warm, k: 0.08 },
        { j: 'head', a: [0, 0.8, 1.335], r: 0.09, s: [1.25, 0.85, 0.8], c: Y.pale, k: 0.04 },
        { j: 'jaw', a: [0, 0.84, 1.12], b: [0, 0.755, 1.26], r: 0.07, r2: 0.06, c: Y.coat, k: 0.015 },
      ],
      tufts: [{ count: 60, length: 0.2, width: 0.04, flow: [0, -0.9, 0.5], lay: 0.85, where: (_x, y, z) => (y > 1.02 && z < 1.15 ? 1 : 0) }],
    },
  ],
  spikes: [
    { j: 'head', path: [[0.1, 1.17, 0.97], [0.27, 1.2, 0.98], [0.41, 1.3, 1.02], [0.45, 1.46, 1.05], [0.39, 1.6, 1.02]], r: 0.056, tip: 0.008, c: 0x3a342e, c2: 0xcfc4ae, sides: 6, m: true },
    { j: 'head', path: [[0.14, 1.06, 0.97], [0.25, 1.02, 0.94], [0.32, 0.96, 0.93]], r: 0.05, c: Y.coat, flat: 0.6, sides: 5, surf: FUR, m: true },
  ],
  balls: [
    { j: 'head', at: [0.122, 1.0, 1.12], r: 0.021, c: 0x120c0a, m: true },
    { j: 'head', at: [0.05, 0.82, 1.4], r: 0.017, c: 0x1c1412, m: true },
  ],
  tint(c, _x, y, _z, _nx, ny) {
    c.lerp(WARM, Math.min(0.6, Math.max(0, (y - 1.2) * 0.9 + ny * 0.2)));
  },
};

const PALE = new THREE.Color(L.pale);
const LIGHT = new THREE.Color(B.light);
const WARM = new THREE.Color(0x5a4434);
