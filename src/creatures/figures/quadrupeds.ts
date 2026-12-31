/** Anatomy of the four-legged creatures: wolf, snow leopard, bear and yak. Metres, facing +Z. */
import * as THREE from 'three';
import { smoothNoise, type Ball, type FigureShape, type JointDef, type Spike, type Surf, type V3 } from './sculpt';

const PLAIN: Surf = [0, 0, 0, 0];
/** Hair of the given length in metres. */
const fur = (length: number): Surf => [0, length / 0.2, 0, 0];
const spots = (length: number, strength = 1): Surf => [0, length / 0.2, strength, 0];

const BONE = 0xe6dcc2;
const GUM = 0x4a1c1c;
const TONGUE = 0x9a4644;
const CLAW = 0x1c1816;

/** Four toes and their claws in front of a paw at x, y, z. */
function toes(j: string, x: number, y: number, z: number, r: number, c: number, claw: number, hair = 0.008): { balls: Ball[]; spikes: Spike[] } {
  const balls: Ball[] = [];
  const spikes: Spike[] = [];
  for (const [dx, dz] of [[-1.35, -0.55], [-0.48, 0], [0.48, 0], [1.35, -0.55]] as const) {
    const tx = x + dx * r * 1.05;
    const tz = z + dz * r;
    balls.push({ j, at: [tx, y, tz], r, s: [0.82, 0.86, 1.3], c, surf: fur(hair), m: true, fine: true });
    if (claw > 0) spikes.push({ j, path: [[tx, y + r * 0.25, tz + r * 0.9], [tx, y + r * 0.1, tz + r * 1.1 + claw * 0.6], [tx, y - r * 0.62, tz + r * 1.1 + claw]], r: r * 0.34, c: CLAW, c2: 0x6a6052, sides: 4, m: true, fine: true });
  }
  return { balls, spikes };
}

/** Teeth along both sides of a jaw: a long canine in front, smaller ones behind. */
function teeth(j: string, x: number, y: number, z: number, back: number, size: number, up: number, spread = 1.25): Spike[] {
  const row: Spike[] = [{ j, path: [[x, y, z], [x * 1.04, y + up * size * 0.55, z + size * 0.12], [x, y + up * size, z + size * 0.02]], r: size * 0.2, c: BONE, sides: 5, m: true }];
  row.push({ j, path: [[x * 0.4, y, z + size * 0.22], [x * 0.4, y + up * size * 0.4, z + size * 0.24]], r: size * 0.13, c: BONE, sides: 4, m: true, fine: true });
  for (let i = 1; i <= 3; i++) {
    const t = i / 3;
    row.push({ j, path: [[x * (1 + (spread - 1) * t), y, z - back * t], [x * (1 + (spread - 1) * t), y + up * size * 0.42, z - back * t]], r: size * 0.2, c: BONE, sides: 4, m: true, fine: true });
  }
  return row;
}

const mottle = (x: number, y: number, z: number, f: number) => smoothNoise(x * f + 30, y * f + 30, z * f + 30);
const step = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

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

const W = { back: 0x3d3834, side: 0x857a6a, leg: 0xb09c7c, pale: 0xd2c7b2, dark: 0x1f1c1b, warm: 0x8f7350 };
const wolfFore = toes('pawL', 0.125, 0.03, 0.345, 0.024, W.leg, 0.022);
const wolfHind = toes('footL', 0.125, 0.028, -0.365, 0.022, W.leg, 0.02);

export const wolf: FigureShape = {
  joints: joints({
    pelvis: [0, 0.84, -0.4], spine: [0, 0.84, -0.14], chest: [0, 0.84, 0.14], neck: [0, 0.92, 0.36], head: [0, 1.07, 0.6], jaw: [0, 1.015, 0.7],
    tail: [[0, 0.86, -0.56], [0, 0.7, -0.76], [0, 0.52, -0.9]],
    shoulder: [0.1, 0.76, 0.28], elbow: [0.125, 0.47, 0.17], wrist: [0.125, 0.17, 0.23],
    hip: [0.1, 0.8, -0.4], knee: [0.13, 0.5, -0.27], hock: [0.125, 0.25, -0.54],
  }),
  groups: [
    {
      cell: 0.031,
      prims: [
        { j: 'pelvis', a: [0, 0.84, -0.47], b: [0, 0.86, -0.22], r: 0.125, r2: 0.12, s: [0.92, 1, 1], c: W.side, surf: fur(0.05) },
        // Tucked waist behind a deep, narrow chest.
        { j: 'spine', a: [0, 0.85, -0.22], b: [0, 0.82, 0.06], r: 0.115, r2: 0.155, s: [0.86, 1.02, 1], c: W.side, surf: fur(0.055), k: 0.08 },
        { j: 'chest', a: [0, 0.78, 0.06], b: [0, 0.79, 0.3], r: 0.19, r2: 0.165, s: [0.76, 1.16, 1], c: W.side, surf: fur(0.06), k: 0.1 },
        { j: 'chest', a: [0.055, 0.96, 0.25], b: [0.04, 0.95, 0.05], r: 0.06, r2: 0.045, c: W.back, surf: fur(0.08), k: 0.09, m: true },
        { j: 'chest', a: [0, 0.68, 0.34], b: [0, 0.82, 0.43], r: 0.1, r2: 0.105, c: W.pale, surf: fur(0.08), k: 0.1 },
        // Ruff: the neck looks as thick as the head.
        { j: 'neck', a: [0, 0.88, 0.32], b: [0, 1.04, 0.55], r: 0.158, r2: 0.122, s: [0.94, 1.06, 1], c: W.side, surf: fur(0.09), k: 0.1 },
        { j: 'tail1', a: [0, 0.87, -0.55], b: [0, 0.7, -0.76], r: 0.04, r2: 0.055, c: W.side, surf: fur(0.07), k: 0.05 },
        { j: 'tail2', a: [0, 0.7, -0.76], b: [0, 0.52, -0.9], r: 0.057, r2: 0.055, c: W.side, surf: fur(0.085) },
        { j: 'tail3', a: [0, 0.52, -0.9], b: [0, 0.37, -0.97], r: 0.052, r2: 0.014, c: W.dark, surf: fur(0.07) },
        // Shoulder blade and upper arm, forearm, pastern.
        { j: 'foreUL', a: [0.088, 0.83, 0.25], b: [0.112, 0.64, 0.3], r: 0.088, r2: 0.08, s: [0.72, 1, 1], c: W.side, surf: fur(0.04), k: 0.06, m: true },
        { j: 'foreUL', a: [0.112, 0.64, 0.3], b: [0.125, 0.47, 0.17], r: 0.075, r2: 0.055, c: W.side, surf: fur(0.03), k: 0.06, m: true },
        { j: 'foreLL', a: [0.125, 0.46, 0.18], b: [0.125, 0.3, 0.215], r: 0.056, r2: 0.041, c: W.leg, surf: fur(0.02), k: 0.03, m: true },
        { j: 'foreLL', a: [0.125, 0.3, 0.215], b: [0.125, 0.16, 0.235], r: 0.041, r2: 0.04, c: W.leg, surf: fur(0.012), k: 0.03, m: true },
        { j: 'pawL', a: [0.125, 0.16, 0.235], b: [0.125, 0.06, 0.265], r: 0.039, r2: 0.04, c: W.leg, surf: fur(0.012), k: 0.03, m: true },
        { j: 'pawL', a: [0.125, 0.04, 0.27], b: [0.125, 0.036, 0.325], r: 0.05, r2: 0.042, s: [1.1, 0.8, 1], c: W.leg, surf: fur(0.012), k: 0.03, m: true },
        // Haunch, gaskin, hock.
        { j: 'thighL', a: [0.075, 0.8, -0.42], b: [0.11, 0.64, -0.37], r: 0.13, r2: 0.105, s: [0.78, 1, 1.06], c: W.side, surf: fur(0.045), k: 0.08, m: true },
        { j: 'thighL', a: [0.11, 0.64, -0.36], b: [0.13, 0.49, -0.29], r: 0.1, r2: 0.062, s: [0.85, 1, 1], c: W.side, surf: fur(0.03), k: 0.06, m: true },
        { j: 'shinL', a: [0.13, 0.49, -0.29], b: [0.126, 0.34, -0.44], r: 0.062, r2: 0.043, c: W.leg, surf: fur(0.022), k: 0.04, m: true },
        { j: 'shinL', a: [0.126, 0.34, -0.44], b: [0.125, 0.25, -0.545], r: 0.041, r2: 0.036, c: W.leg, surf: fur(0.015), k: 0.03, m: true },
        { j: 'footL', a: [0.125, 0.25, -0.54], b: [0.125, 0.065, -0.47], r: 0.036, r2: 0.036, c: W.leg, surf: fur(0.012), k: 0.03, m: true },
        { j: 'footL', a: [0.125, 0.04, -0.455], b: [0.125, 0.035, -0.385], r: 0.046, r2: 0.04, s: [1.1, 0.8, 1], c: W.leg, surf: fur(0.012), k: 0.03, m: true },
      ],
      tufts: [
        { count: 150, length: 0.11, width: 0.016, flow: [0, -0.5, -1], lay: 0.72, where: (_x, y, z, ny, j) => (j === 'neck' ? 1 : j === 'chest' && (y > 0.92 || z > 0.32) ? 0.9 : j.startsWith('tail') ? 0.9 : ny < -0.3 && y > 0.6 ? 0.6 : 0) },
      ],
    },
    {
      cell: 0.0165,
      prims: [
        { j: 'head', a: [0, 1.1, 0.6], b: [0, 1.1, 0.7], r: 0.118, r2: 0.096, s: [1.08, 0.86, 1], c: W.side, surf: fur(0.024) },
        // Cheek ruff.
        { j: 'head', a: [0.085, 1.05, 0.58], b: [0.05, 1.03, 0.7], r: 0.06, r2: 0.04, c: W.pale, surf: fur(0.05), k: 0.04, m: true },
        { j: 'head', a: [0, 1.075, 0.74], b: [0, 1.05, 0.885], r: 0.066, r2: 0.045, s: [0.92, 0.86, 1], c: W.warm, surf: fur(0.009), k: 0.045 },
        // Upper lips over the canines.
        { j: 'head', a: [0.032, 1.032, 0.75], b: [0.024, 1.024, 0.875], r: 0.032, r2: 0.026, c: W.pale, surf: fur(0.006), k: 0.018, m: true },
        { j: 'head', a: [0.034, 1.142, 0.715], b: [0.066, 1.134, 0.66], r: 0.021, c: W.back, surf: fur(0.014), k: 0.025, m: true },
        { j: 'head', a: [0.056, 1.107, 0.756], r: 0.021, c: W.dark, surf: PLAIN, k: 0.014, cut: true, m: true },
        { j: 'jaw', a: [0, 0.982, 0.67], b: [0, 0.972, 0.845], r: 0.04, r2: 0.027, s: [0.95, 0.8, 1], c: W.pale, surf: fur(0.012), k: 0.006 },
      ],
      tufts: [{ count: 70, length: 0.075, width: 0.011, flow: [0, -0.35, -1], lay: 0.7, where: (x, y, z) => (z < 0.68 && Math.abs(x) > 0.055 && y < 1.1 ? 1 : 0) }],
    },
  ],
  spikes: [
    { j: 'head', path: [[0.074, 1.155, 0.6], [0.092, 1.21, 0.592], [0.104, 1.258, 0.588], [0.108, 1.29, 0.588]], r: 0.05, tip: 0.004, c: W.warm, c2: W.dark, flat: 0.62, sides: 7, surf: fur(0.014), m: true },
    ...teeth('head', 0.026, 1.01, 0.87, 0.1, 0.036, -1),
    ...teeth('jaw', 0.02, 0.988, 0.852, 0.09, 0.031, 1),
    ...wolfFore.spikes,
    ...wolfHind.spikes,
  ],
  balls: [
    { j: 'head', at: [0, 1.064, 0.925], r: 0.027, s: [1.05, 0.82, 0.8], c: 0x0b0909 },
    { j: 'head', at: [0, 1.008, 0.79], r: 0.03, s: [0.85, 0.2, 2.6], c: GUM },
    { j: 'jaw', at: [0, 0.996, 0.77], r: 0.028, s: [0.8, 0.3, 2.6], c: TONGUE },
    ...wolfFore.balls,
    ...wolfHind.balls,
  ],
  eyes: [{ j: 'head', at: [0.054, 1.107, 0.744], r: 0.019, dir: [0.5, 0.1, 0.85], iris: 0xc98a1e, lid: 0x2a2320, pupil: 0.5, m: true }],
  tint(c, x, y, z, _nx, ny, _nz, surf) {
    if (surf[1] < 0.01) return;
    // Dark saddle with ragged edges, pale belly and throat, banded guard hairs.
    const n = mottle(x, y, z, 17);
    const m = mottle(x, y, z, 7);
    const back = step(0.8, 0.97, y + (n - 0.5) * 0.14 + (m - 0.5) * 0.12) * (z < 0.52 ? 1 : 0.35);
    c.lerp(WOLF_BACK, back * 0.85);
    if (ny < -0.2 && y > 0.5) c.lerp(WOLF_PALE, Math.min(0.7, -ny) * (1 - back));
    c.multiplyScalar(0.82 + 0.36 * n);
  },
};

// ---------------------------------------------------------------- snow leopard

const L = { coat: 0xc2bbad, pale: 0xeae6dc, dark: 0x2a2727 };
const leopardFore = toes('pawL', 0.135, 0.036, 0.378, 0.03, L.pale, 0.02);
const leopardHind = toes('footL', 0.14, 0.034, -0.405, 0.028, L.pale, 0.018);

export const leopard: FigureShape = {
  joints: joints({
    pelvis: [0, 0.66, -0.46], spine: [0, 0.66, -0.16], chest: [0, 0.64, 0.18], neck: [0, 0.7, 0.42], head: [0, 0.8, 0.62], jaw: [0, 0.745, 0.7],
    tail: [[0, 0.68, -0.62], [0, 0.46, -0.92], [0, 0.36, -1.28]],
    shoulder: [0.11, 0.58, 0.3], elbow: [0.135, 0.34, 0.19], wrist: [0.135, 0.12, 0.26],
    hip: [0.11, 0.62, -0.46], knee: [0.145, 0.37, -0.31], hock: [0.14, 0.19, -0.58],
  }),
  groups: [
    {
      cell: 0.031,
      prims: [
        { j: 'pelvis', a: [0, 0.65, -0.54], b: [0, 0.67, -0.24], r: 0.135, r2: 0.12, s: [0.94, 1, 1], c: L.coat, surf: spots(0.035) },
        { j: 'spine', a: [0, 0.66, -0.24], b: [0, 0.63, 0.1], r: 0.12, r2: 0.145, s: [0.92, 1, 1], c: L.coat, surf: spots(0.035), k: 0.1 },
        { j: 'chest', a: [0, 0.6, 0.1], b: [0, 0.61, 0.36], r: 0.16, r2: 0.145, s: [0.88, 1.08, 1], c: L.coat, surf: spots(0.035), k: 0.1 },
        // Shoulder blades that stand above the spine when it stalks.
        { j: 'foreUL', a: [0.075, 0.755, 0.25], b: [0.11, 0.55, 0.3], r: 0.066, r2: 0.09, s: [0.8, 1, 1.05], c: L.coat, surf: spots(0.03), k: 0.06, m: true },
        { j: 'neck', a: [0, 0.68, 0.37], b: [0, 0.79, 0.58], r: 0.122, r2: 0.11, c: L.coat, surf: spots(0.045), k: 0.1 },
        { j: 'chest', a: [0, 0.55, 0.36], b: [0, 0.68, 0.46], r: 0.095, c: L.pale, surf: fur(0.045), k: 0.08 },
        // The great tail, as thick as a leg.
        { j: 'tail1', a: [0, 0.69, -0.6], b: [0, 0.46, -0.92], r: 0.05, r2: 0.058, c: L.coat, surf: spots(0.045) },
        { j: 'tail2', a: [0, 0.46, -0.92], b: [0, 0.36, -1.28], r: 0.058, r2: 0.064, c: L.coat, surf: spots(0.055) },
        { j: 'tail3', a: [0, 0.36, -1.28], b: [0, 0.46, -1.6], r: 0.064, r2: 0.044, c: L.coat, surf: spots(0.055) },
        { j: 'foreUL', a: [0.118, 0.52, 0.28], b: [0.135, 0.34, 0.195], r: 0.088, r2: 0.064, c: L.coat, surf: spots(0.025), k: 0.06, m: true },
        { j: 'foreLL', a: [0.135, 0.34, 0.2], b: [0.135, 0.12, 0.265], r: 0.066, r2: 0.05, c: L.coat, surf: spots(0.02, 0.9), k: 0.03, m: true },
        { j: 'pawL', a: [0.135, 0.12, 0.265], b: [0.135, 0.055, 0.29], r: 0.05, r2: 0.055, c: L.pale, surf: fur(0.018), k: 0.03, m: true },
        { j: 'pawL', a: [0.135, 0.048, 0.29], b: [0.135, 0.042, 0.355], r: 0.066, r2: 0.056, s: [1.15, 0.78, 1], c: L.pale, surf: fur(0.018), k: 0.03, m: true },
        { j: 'thighL', a: [0.08, 0.63, -0.47], b: [0.125, 0.47, -0.39], r: 0.138, r2: 0.105, s: [0.82, 1, 1.05], c: L.coat, surf: spots(0.03), k: 0.08, m: true },
        { j: 'thighL', a: [0.125, 0.47, -0.39], b: [0.145, 0.37, -0.32], r: 0.1, r2: 0.074, c: L.coat, surf: spots(0.025), k: 0.06, m: true },
        { j: 'shinL', a: [0.145, 0.37, -0.32], b: [0.14, 0.19, -0.575], r: 0.07, r2: 0.045, c: L.coat, surf: spots(0.02, 0.9), k: 0.03, m: true },
        { j: 'footL', a: [0.14, 0.19, -0.575], b: [0.14, 0.06, -0.52], r: 0.045, r2: 0.048, c: L.pale, surf: fur(0.016), k: 0.03, m: true },
        { j: 'footL', a: [0.14, 0.046, -0.5], b: [0.14, 0.04, -0.425], r: 0.06, r2: 0.052, s: [1.15, 0.78, 1], c: L.pale, surf: fur(0.016), k: 0.03, m: true },
      ],
    },
    {
      cell: 0.0165,
      prims: [
        { j: 'head', a: [0, 0.835, 0.61], b: [0, 0.83, 0.695], r: 0.112, r2: 0.096, s: [1.04, 0.88, 1], c: L.coat, surf: spots(0.02, 0.75) },
        { j: 'head', a: [0.075, 0.79, 0.62], b: [0.056, 0.785, 0.71], r: 0.056, r2: 0.045, c: L.pale, surf: fur(0.032), k: 0.04, m: true },
        // Short broad muzzle with full whisker pads.
        { j: 'head', a: [0, 0.812, 0.74], b: [0, 0.8, 0.822], r: 0.052, r2: 0.042, s: [1, 0.9, 1], c: L.coat, surf: fur(0.008), k: 0.04 },
        { j: 'head', a: [0.03, 0.778, 0.808], r: 0.037, s: [1, 0.85, 1.05], c: L.pale, surf: fur(0.008), k: 0.018, m: true },
        { j: 'head', a: [0.03, 0.872, 0.752], b: [0.078, 0.871, 0.71], r: 0.022, c: L.coat, surf: fur(0.01), k: 0.022, m: true },
        { j: 'head', a: [0.056, 0.841, 0.772], r: 0.019, c: L.dark, surf: PLAIN, k: 0.014, cut: true, m: true },
        { j: 'jaw', a: [0, 0.722, 0.69], b: [0, 0.717, 0.8], r: 0.04, r2: 0.03, s: [1.05, 0.8, 1], c: L.pale, surf: fur(0.012), k: 0.006 },
      ],
    },
  ],
  spikes: [
    // Small round ears set wide.
    { j: 'head', path: [[0.085, 0.905, 0.61], [0.1, 0.935, 0.604], [0.105, 0.957, 0.602]], r: 0.036, tip: 0.018, c: L.coat, c2: L.dark, flat: 0.75, sides: 7, surf: fur(0.014), m: true },
    ...teeth('head', 0.024, 0.758, 0.83, 0.07, 0.036, -1),
    ...teeth('jaw', 0.019, 0.735, 0.81, 0.07, 0.03, 1),
    // Whiskers.
    ...[0, 1, 2].map((i): Spike => ({ j: 'head', path: [[0.052, 0.778 - i * 0.009, 0.822], [0.11, 0.782 - i * 0.02, 0.83], [0.16, 0.77 - i * 0.032, 0.815]], r: 0.0016, tip: 0.0004, c: 0xffffff, sides: 3, m: true, fine: true })),
    ...leopardFore.spikes,
    ...leopardHind.spikes,
  ],
  balls: [
    { j: 'head', at: [0, 0.81, 0.864], r: 0.019, s: [1.15, 0.8, 0.7], c: 0x4a2a2a },
    { j: 'head', at: [0, 0.757, 0.76], r: 0.03, s: [0.9, 0.25, 2], c: GUM },
    { j: 'jaw', at: [0, 0.738, 0.745], r: 0.026, s: [0.9, 0.35, 2.2], c: TONGUE },
    ...leopardFore.balls,
    ...leopardHind.balls,
  ],
  eyes: [{ j: 'head', at: [0.052, 0.841, 0.757], r: 0.0195, dir: [0.42, 0.08, 0.9], iris: 0x7f9a72, lid: 0x2c2726, pupil: 0.62, m: true }],
  tint(c, x, y, z, _nx, ny, _nz, surf) {
    if (surf[1] < 0.01) return;
    if (ny < -0.15) c.lerp(PALE, Math.min(0.85, -ny * 1.2));
    else if (ny > 0.3 && y > 0.5) c.lerp(LEOPARD_BACK, (ny - 0.3) * 0.7);
    // Rings towards the end of the tail.
    if (z < -0.85) {
      const ring = step(0.1, 0.5, Math.sin(z * 34));
      c.lerp(LEOPARD_DARK, 0.75 * ring * (z < -1.5 ? 1.2 : 1));
    }
    if (z > 0.66 && y > 0.8) {
      // Dark lines from the eyes to the cheeks, rows of spots over the brow.
      const eyeLine = 1 - step(0.007, 0.016, Math.abs(Math.abs(x) - 0.056 - (0.75 - z) * 0.35) + Math.abs(y - 0.838 + (0.75 - z) * 0.1) * 0.35);
      const brow = y > 0.87 ? step(0.35, 0.8, Math.sin(x * 210) * Math.sin(z * 190)) : 0;
      c.lerp(LEOPARD_DARK, Math.max(eyeLine, brow) * 0.8);
    }
    c.multiplyScalar(0.9 + 0.2 * mottle(x, y, z, 14));
  },
};

// ---------------------------------------------------------------- bear

const B = { coat: 0x7d5836, light: 0xb98e5c, dark: 0x4a3220, muzzle: 0xb08a5e };
const bearFore = toes('pawL', 0.28, 0.075, 0.585, 0.05, B.dark, 0.085, 0.02);
const bearHind = toes('footL', 0.28, 0.07, -0.44, 0.046, B.dark, 0.05, 0.02);

export const bear: FigureShape = {
  joints: joints({
    pelvis: [0, 1.05, -0.62], spine: [0, 1.06, -0.2], chest: [0, 1.08, 0.24], neck: [0, 1.1, 0.6], head: [0, 1.12, 0.92], jaw: [0, 1.04, 1.06],
    tail: [[0, 1.1, -0.92], [0, 1.02, -1.0], [0, 0.96, -1.04]],
    shoulder: [0.24, 0.92, 0.42], elbow: [0.29, 0.54, 0.3], wrist: [0.28, 0.17, 0.4],
    hip: [0.24, 0.95, -0.6], knee: [0.29, 0.54, -0.42], hock: [0.28, 0.2, -0.68],
  }),
  groups: [
    {
      cell: 0.055,
      prims: [
        { j: 'pelvis', a: [0, 0.99, -0.68], b: [0, 1.0, -0.32], r: 0.32, r2: 0.33, s: [1, 1, 1], c: B.coat, surf: fur(0.09) },
        { j: 'spine', a: [0, 0.97, -0.3], b: [0, 0.98, 0.14], r: 0.34, r2: 0.35, s: [1, 1, 1], c: B.coat, surf: fur(0.09), k: 0.15 },
        { j: 'chest', a: [0, 0.98, 0.16], b: [0, 0.98, 0.42], r: 0.35, r2: 0.3, s: [0.98, 1.05, 1], c: B.coat, surf: fur(0.09), k: 0.15 },
        // The shoulder hump that sets a brown bear apart.
        { j: 'chest', a: [0, 1.31, 0.32], b: [0, 1.22, 0.1], r: 0.17, r2: 0.14, c: B.light, surf: fur(0.13), k: 0.18 },
        { j: 'neck', a: [0, 1.06, 0.52], b: [0, 1.12, 0.84], r: 0.265, r2: 0.2, c: B.coat, surf: fur(0.11), k: 0.15 },
        { j: 'tail1', a: [0, 1.08, -0.98], r: 0.07, c: B.coat, surf: fur(0.08), k: 0.05 },
        { j: 'foreUL', a: [0.19, 1.05, 0.38], b: [0.26, 0.76, 0.42], r: 0.2, r2: 0.18, s: [0.85, 1, 1], c: B.coat, surf: fur(0.07), k: 0.1, m: true },
        { j: 'foreUL', a: [0.26, 0.76, 0.42], b: [0.29, 0.54, 0.32], r: 0.175, r2: 0.135, c: B.dark, surf: fur(0.07), k: 0.1, m: true },
        { j: 'foreLL', a: [0.29, 0.54, 0.32], b: [0.28, 0.17, 0.41], r: 0.135, r2: 0.108, c: B.dark, surf: fur(0.065), k: 0.06, m: true },
        { j: 'pawL', a: [0.28, 0.12, 0.42], b: [0.28, 0.085, 0.55], r: 0.12, r2: 0.095, s: [1.12, 0.82, 1], c: B.dark, surf: fur(0.035), k: 0.06, m: true },
        { j: 'thighL', a: [0.17, 0.95, -0.66], b: [0.26, 0.7, -0.55], r: 0.255, r2: 0.2, s: [0.85, 1, 1], c: B.coat, surf: fur(0.08), k: 0.12, m: true },
        { j: 'thighL', a: [0.26, 0.7, -0.55], b: [0.29, 0.54, -0.44], r: 0.195, r2: 0.145, c: B.coat, surf: fur(0.07), k: 0.1, m: true },
        { j: 'shinL', a: [0.29, 0.54, -0.44], b: [0.28, 0.2, -0.66], r: 0.14, r2: 0.105, c: B.dark, surf: fur(0.06), k: 0.06, m: true },
        { j: 'footL', a: [0.28, 0.12, -0.68], b: [0.28, 0.085, -0.47], r: 0.11, r2: 0.09, s: [1.12, 0.82, 1], c: B.dark, surf: fur(0.03), k: 0.06, m: true },
      ],
      tufts: [
        { count: 200, length: 0.16, width: 0.024, flow: [0, -0.8, -0.9], lay: 0.75, where: (_x, y, _z, ny, j) => (y < 0.35 ? 0 : j === 'neck' || (j === 'chest' && y > 1.2) ? 1 : ny < -0.2 ? 0.9 : j.startsWith('fore') ? 0.6 : 0.4) },
      ],
    },
    {
      cell: 0.027,
      prims: [
        // Broad dished skull, long straight muzzle.
        { j: 'head', a: [0, 1.16, 0.9], b: [0, 1.17, 1.03], r: 0.195, r2: 0.155, s: [1.1, 0.92, 1], c: B.coat, surf: fur(0.05) },
        { j: 'head', a: [0.13, 1.09, 0.92], b: [0.085, 1.07, 1.05], r: 0.105, r2: 0.075, c: B.light, surf: fur(0.07), k: 0.08, m: true },
        { j: 'head', a: [0, 1.125, 1.12], b: [0, 1.095, 1.34], r: 0.09, r2: 0.066, s: [0.98, 0.9, 1], c: B.muzzle, surf: fur(0.014), k: 0.07 },
        { j: 'head', a: [0.04, 1.06, 1.14], b: [0.034, 1.045, 1.32], r: 0.047, r2: 0.036, c: B.muzzle, surf: fur(0.012), k: 0.03, m: true },
        { j: 'head', a: [0.055, 1.25, 1.09], b: [0.12, 1.24, 1.02], r: 0.038, c: B.coat, surf: fur(0.03), k: 0.045, m: true },
        { j: 'head', a: [0.088, 1.192, 1.15], r: 0.032, c: B.dark, surf: PLAIN, k: 0.02, cut: true, m: true },
        // Round furry ears.
        { j: 'head', a: [0.165, 1.33, 0.9], r: 0.062, s: [1, 1, 0.62], c: B.dark, surf: fur(0.04), k: 0.03, m: true },
        { j: 'jaw', a: [0, 0.985, 1.06], b: [0, 0.97, 1.28], r: 0.062, r2: 0.043, s: [1.05, 0.85, 1], c: B.coat, surf: fur(0.022), k: 0.01 },
      ],
      tufts: [{ count: 60, length: 0.12, width: 0.02, flow: [0, -0.6, -1], lay: 0.7, where: (x, _y, z) => (z < 1 && Math.abs(x) > 0.1 ? 1 : 0) }],
    },
  ],
  spikes: [
    ...teeth('head', 0.04, 1.025, 1.33, 0.17, 0.07, -1),
    ...teeth('jaw', 0.032, 1.0, 1.29, 0.16, 0.06, 1),
    ...bearFore.spikes,
    ...bearHind.spikes,
  ],
  balls: [
    { j: 'head', at: [0, 1.125, 1.395], r: 0.042, s: [1.12, 0.85, 0.75], c: 0x0d0a09 },
    { j: 'head', at: [0, 1.02, 1.2], r: 0.05, s: [0.8, 0.25, 2.6], c: GUM },
    { j: 'jaw', at: [0, 1.004, 1.16], r: 0.045, s: [0.75, 0.35, 2.8], c: TONGUE },
    ...bearFore.balls,
    ...bearHind.balls,
  ],
  eyes: [{ j: 'head', at: [0.084, 1.192, 1.14], r: 0.026, dir: [0.45, 0.08, 0.88], iris: 0xb8681c, lid: 0x3a2618, pupil: 0.55, m: true }],
  tint(c, x, y, z, _nx, ny, _nz, surf) {
    if (surf[1] < 0.02) return;
    // Sun-bleached along the top line, a pale collar, darker legs.
    const n = mottle(x, y, z, 6);
    const m = mottle(x, y, z, 15);
    c.lerp(LIGHT, Math.min(0.75, step(0.95, 1.4, y + (n - 0.5) * 0.35) * (0.4 + 0.6 * Math.max(0, ny))));
    if (z > 0.38 && z < 0.72) c.lerp(LIGHT, 0.5 * step(0.38, 0.5, z) * (1 - step(0.58, 0.72, z)) * (0.5 + n));
    c.multiplyScalar(0.8 + 0.4 * m);
  },
};

// ---------------------------------------------------------------- yak

const Y = { coat: 0x3a2b22, warm: 0x5c4433, pale: 0xcfc4b2, horn: 0x8d8272 };

export const yak: FigureShape = {
  joints: joints({
    pelvis: [0, 1.22, -0.68], spine: [0, 1.22, -0.2], chest: [0, 1.24, 0.3], neck: [0, 1.16, 0.7], head: [0, 1.02, 1.0], jaw: [0, 0.89, 1.12],
    tail: [[0, 1.26, -1.04], [0, 0.98, -1.16], [0, 0.7, -1.2]],
    shoulder: [0.22, 0.9, 0.46], elbow: [0.24, 0.56, 0.37], wrist: [0.24, 0.2, 0.42],
    hip: [0.22, 0.95, -0.7], knee: [0.25, 0.6, -0.56], hock: [0.24, 0.28, -0.76],
  }),
  groups: [
    {
      cell: 0.058,
      prims: [
        { j: 'pelvis', a: [0, 1.14, -0.76], b: [0, 1.16, -0.4], r: 0.34, r2: 0.35, s: [0.92, 1, 1], c: Y.coat, surf: fur(0.09) },
        { j: 'spine', a: [0, 1.12, -0.4], b: [0, 1.14, 0.1], r: 0.36, r2: 0.4, s: [0.92, 1, 1], c: Y.coat, surf: fur(0.09), k: 0.16 },
        { j: 'chest', a: [0, 1.14, 0.1], b: [0, 1.12, 0.46], r: 0.41, r2: 0.35, s: [0.9, 1.05, 1], c: Y.coat, surf: fur(0.11), k: 0.16 },
        { j: 'chest', a: [0, 1.54, 0.32], b: [0, 1.4, -0.02], r: 0.2, r2: 0.16, c: Y.warm, surf: fur(0.14), k: 0.22 },
        // Skirt of long hair hanging from the flanks to below the knees.
        { j: 'pelvis', a: [0.24, 0.84, -0.7], b: [0.27, 0.8, -0.3], r: 0.12, s: [0.6, 1.9, 1], c: Y.coat, surf: fur(0.2), k: 0.16, m: true },
        { j: 'spine', a: [0.28, 0.8, -0.28], b: [0.28, 0.78, 0.2], r: 0.12, s: [0.6, 2.1, 1], c: Y.coat, surf: fur(0.2), k: 0.16, m: true },
        { j: 'chest', a: [0.26, 0.82, 0.24], b: [0.2, 0.82, 0.5], r: 0.12, s: [0.7, 1.8, 1], c: Y.coat, surf: fur(0.19), k: 0.16, m: true },
        { j: 'neck', a: [0, 1.14, 0.62], b: [0, 1.06, 0.94], r: 0.29, r2: 0.18, c: Y.coat, surf: fur(0.12), k: 0.16 },
        { j: 'neck', a: [0, 0.86, 0.62], b: [0, 0.84, 0.84], r: 0.15, r2: 0.09, s: [0.7, 1.4, 1], c: Y.coat, surf: fur(0.18), k: 0.12 },
        // A tail like a horse's.
        { j: 'tail1', a: [0, 1.24, -1.06], b: [0, 0.98, -1.16], r: 0.06, r2: 0.08, c: Y.warm, surf: fur(0.1) },
        { j: 'tail2', a: [0, 0.98, -1.16], b: [0, 0.7, -1.2], r: 0.09, r2: 0.12, c: Y.pale, surf: fur(0.16) },
        { j: 'tail3', a: [0, 0.7, -1.2], b: [0, 0.46, -1.2], r: 0.12, r2: 0.045, c: Y.pale, surf: fur(0.18) },
        { j: 'foreUL', a: [0.2, 0.94, 0.44], b: [0.24, 0.56, 0.37], r: 0.17, r2: 0.11, c: Y.coat, surf: fur(0.08), k: 0.12, m: true },
        { j: 'foreLL', a: [0.24, 0.56, 0.37], b: [0.24, 0.2, 0.42], r: 0.095, r2: 0.066, c: Y.coat, surf: fur(0.05), k: 0.05, m: true },
        { j: 'pawL', a: [0.24, 0.2, 0.42], b: [0.24, 0.1, 0.44], r: 0.066, r2: 0.072, c: Y.warm, surf: fur(0.05), k: 0.03, m: true },
        { j: 'thighL', a: [0.2, 0.98, -0.74], b: [0.25, 0.6, -0.58], r: 0.21, r2: 0.12, c: Y.coat, surf: fur(0.09), k: 0.12, m: true },
        { j: 'shinL', a: [0.25, 0.6, -0.58], b: [0.24, 0.28, -0.76], r: 0.105, r2: 0.068, c: Y.coat, surf: fur(0.05), k: 0.05, m: true },
        { j: 'footL', a: [0.24, 0.28, -0.76], b: [0.24, 0.1, -0.72], r: 0.066, r2: 0.07, c: Y.warm, surf: fur(0.05), k: 0.03, m: true },
      ],
      tufts: [
        { count: 300, length: 0.36, width: 0.028, flow: [0, -1, -0.12], lay: 0.92, where: (x, y, _z, ny, j) => (/^(foreL|paw|foot|shin)/.test(j) ? 0 : j.startsWith('tail') ? 0.8 : y < 1.05 && Math.abs(x) > 0.1 ? 1 : j === 'neck' ? 0.8 : ny > 0.5 ? 0.3 : 0.6) },
      ],
    },
    {
      cell: 0.03,
      prims: [
        { j: 'head', a: [0, 1.08, 0.97], b: [0, 1.0, 1.12], r: 0.17, r2: 0.13, c: Y.coat, surf: fur(0.05) },
        { j: 'head', a: [0, 0.98, 1.13], b: [0, 0.84, 1.33], r: 0.118, r2: 0.095, s: [1, 1, 1], c: Y.warm, surf: fur(0.02), k: 0.08 },
        { j: 'head', a: [0.085, 1.045, 1.1], b: [0.11, 1.03, 1.05], r: 0.04, c: Y.coat, surf: fur(0.025), k: 0.05, m: true },
        { j: 'head', a: [0.04, 0.815, 1.365], r: 0.075, s: [1.05, 0.9, 0.9], c: Y.pale, surf: fur(0.008), k: 0.05, m: true },
        { j: 'head', a: [0.123, 0.99, 1.155], r: 0.03, c: Y.coat, surf: PLAIN, k: 0.02, cut: true, m: true },
        { j: 'jaw', a: [0, 0.82, 1.14], b: [0, 0.735, 1.31], r: 0.066, r2: 0.056, c: Y.pale, surf: fur(0.03), k: 0.012 },
      ],
      tufts: [
        // Fringe between the horns and a beard.
        { count: 70, length: 0.2, width: 0.02, flow: [0, -0.9, 0.5], lay: 0.8, where: (_x, y, z) => (y > 1.06 && z < 1.15 ? 1 : 0) },
        { count: 30, length: 0.17, width: 0.02, flow: [0, -1, -0.1], lay: 0.9, where: (_x, y, _z, ny, j) => (j === 'jaw' && ny < 0 && y < 0.8 ? 1 : 0) },
      ],
    },
  ],
  spikes: [
    { j: 'head', path: [[0.09, 1.19, 0.96], [0.2, 1.22, 0.95], [0.32, 1.25, 0.97], [0.43, 1.33, 1.02], [0.49, 1.45, 1.06], [0.48, 1.58, 1.06], [0.42, 1.69, 1.02]], r: 0.062, tip: 0.006, c: 0x2c2723, c2: 0xd8cdb6, sides: 8, m: true },
    { j: 'head', path: [[0.14, 1.09, 0.95], [0.24, 1.06, 0.93], [0.33, 1.0, 0.92]], r: 0.052, tip: 0.01, c: Y.coat, flat: 0.5, sides: 6, surf: fur(0.05), m: true },
    // Split hooves.
    ...[-1, 1].map((s): Spike => ({ j: 'pawL', path: [[0.24 + s * 0.03, 0.1, 0.44], [0.24 + s * 0.036, 0.05, 0.47], [0.24 + s * 0.036, 0.0, 0.485]], r: 0.048, tip: 0.058, c: 0x1a1614, c2: 0x3a332c, sides: 6, m: true })),
    ...[-1, 1].map((s): Spike => ({ j: 'footL', path: [[0.24 + s * 0.03, 0.1, -0.71], [0.24 + s * 0.036, 0.05, -0.68], [0.24 + s * 0.036, 0.0, -0.665]], r: 0.046, tip: 0.056, c: 0x1a1614, c2: 0x3a332c, sides: 6, m: true })),
  ],
  balls: [
    { j: 'head', at: [0.045, 0.845, 1.42], r: 0.02, s: [0.8, 1.2, 0.7], c: 0x120c0b, m: true },
    { j: 'jaw', at: [0, 0.79, 1.22], r: 0.05, s: [0.8, 0.3, 2], c: TONGUE },
  ],
  eyes: [{ j: 'head', at: [0.118, 0.99, 1.15], r: 0.029, dir: [0.85, 0.05, 0.5], iris: 0x3a2010, lid: 0x241a15, pupil: 0.75, m: true }],
  tint(c, x, y, z, _nx, ny, _nz, surf) {
    if (surf[1] < 0.02) return;
    const n = mottle(x, y, z, 3.1);
    const m = mottle(x, y, z, 13);
    // Rusty where the sun reaches, a pale blaze down the face.
    c.lerp(WARM, Math.min(0.75, step(1.0, 1.6, y + (n - 0.5) * 0.4) + ny * 0.12));
    if (z > 0.9 && y > 0.86 && Math.abs(x) < 0.055 + (m - 0.5) * 0.05) c.lerp(YAK_PALE, 0.75);
    c.multiplyScalar(0.72 + 0.56 * m);
  },
};

const WOLF_BACK = new THREE.Color(W.back);
const WOLF_PALE = new THREE.Color(W.pale);
const PALE = new THREE.Color(L.pale);
const LEOPARD_BACK = new THREE.Color(0x958f86);
const LEOPARD_DARK = new THREE.Color(L.dark);
const LIGHT = new THREE.Color(B.light);
const WARM = new THREE.Color(0x7a573c);
const YAK_PALE = new THREE.Color(Y.pale);
