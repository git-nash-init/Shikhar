/** Anatomy of the yeti, the stone guardian, the frost wraith and the ice crawler. */
import * as THREE from 'three';
import { Rng } from '../../core/rng';
import { smoothNoise, type FigureShape, type JointDef, type Ribbon, type Spike, type Surf, type V3 } from './sculpt';

const PLAIN: Surf = [0, 0, 0, 0];
const STONE: Surf = [0, 0, 0, 1];
const ICE: Surf = [0, 0, 2, 0];
const fur = (length: number): Surf => [0, length / 0.2, 0, 0];
const mottle = (x: number, y: number, z: number, f: number) => smoothNoise(x * f + 30, y * f + 30, z * f + 30);
const step = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

interface BipedJoints {
  pelvis: V3; spine: V3; chest: V3; neck: V3; head: V3; jaw: V3;
  arm: V3; forearm: V3; hand: V3; thigh: V3; shin: V3; foot: V3;
}

/** Shared by the yeti and the guardian so one routine animates both. */
export const BIPED_JOINTS = [
  'pelvis', 'spine', 'chest', 'neck', 'head', 'jaw',
  'armL', 'forearmL', 'handL', 'armR', 'forearmR', 'handR',
  'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR',
] as const;

function biped(q: BipedJoints): JointDef[] {
  const m = (v: V3): V3 => [-v[0], v[1], v[2]];
  const at: Record<string, [string | null, V3]> = {
    pelvis: [null, q.pelvis], spine: ['pelvis', q.spine], chest: ['spine', q.chest], neck: ['chest', q.neck], head: ['neck', q.head], jaw: ['head', q.jaw],
    armL: ['chest', q.arm], forearmL: ['armL', q.forearm], handL: ['forearmL', q.hand],
    armR: ['chest', m(q.arm)], forearmR: ['armR', m(q.forearm)], handR: ['forearmR', m(q.hand)],
    thighL: ['pelvis', q.thigh], shinL: ['thighL', q.shin], footL: ['shinL', q.foot],
    thighR: ['pelvis', m(q.thigh)], shinR: ['thighR', m(q.shin)], footR: ['shinR', m(q.foot)],
  };
  return BIPED_JOINTS.map((name) => ({ name, parent: at[name][0], at: at[name][1] }));
}

// ---------------------------------------------------------------- yeti

const H = { fur: 0xe4e6e6, shade: 0xa9b3bd, skin: 0x3d4852, skinLight: 0x65747f, dark: 0x161b20, tooth: 0xe8dec4 };

export const yeti: FigureShape = {
  joints: biped({
    pelvis: [0, 1.14, -0.05], spine: [0, 1.42, -0.05], chest: [0, 1.95, 0.02], neck: [0, 2.3, 0.26], head: [0, 2.4, 0.46], jaw: [0, 2.31, 0.56],
    arm: [0.66, 2.16, 0.08], forearm: [0.94, 1.46, 0.02], hand: [0.98, 0.76, 0.18],
    thigh: [0.29, 1.08, -0.03], shin: [0.35, 0.6, 0.07], foot: [0.35, 0.16, -0.06],
  }),
  groups: [
    {
      cell: 0.074,
      prims: [
        { j: 'pelvis', a: [0, 1.08, -0.04], b: [0, 1.32, -0.05], r: 0.35, r2: 0.37, s: [1.12, 1, 0.92], c: H.shade, surf: fur(0.14) },
        { j: 'spine', a: [0, 1.38, -0.02], b: [0, 1.74, 0], r: 0.4, r2: 0.5, s: [1.12, 1, 0.9], c: H.fur, surf: fur(0.12), k: 0.2 },
        // Barrel chest, slabs of muscle, a hump of shoulder that rises behind the head.
        { j: 'chest', a: [0, 1.84, 0], b: [0, 2.12, 0.0], r: 0.56, r2: 0.5, s: [1.26, 1, 0.88], c: H.fur, surf: fur(0.12), k: 0.2 },
        { j: 'chest', a: [0.5, 2.24, 0.02], b: [0.18, 2.44, -0.04], r: 0.31, r2: 0.28, c: H.fur, surf: fur(0.14), k: 0.2, m: true },
        { j: 'chest', a: [0.25, 1.98, 0.4], r: 0.24, s: [1.15, 0.85, 0.55], c: H.shade, surf: fur(0.05), k: 0.12, m: true },
        { j: 'neck', a: [0, 2.32, 0.14], b: [0, 2.42, 0.36], r: 0.3, r2: 0.25, c: H.fur, surf: fur(0.15), k: 0.16 },
        { j: 'armL', a: [0.66, 2.18, 0.05], b: [0.8, 1.84, 0.03], r: 0.27, r2: 0.235, c: H.fur, surf: fur(0.14), k: 0.16, m: true },
        { j: 'armL', a: [0.8, 1.84, 0.04], b: [0.93, 1.5, 0.01], r: 0.23, r2: 0.175, c: H.fur, surf: fur(0.14), k: 0.12, m: true },
        // Forearms thicker than the upper arms.
        { j: 'forearmL', a: [0.94, 1.48, 0.02], b: [0.97, 1.2, 0.08], r: 0.19, r2: 0.23, c: H.fur, surf: fur(0.17), k: 0.08, m: true },
        { j: 'forearmL', a: [0.97, 1.2, 0.08], b: [0.98, 0.86, 0.15], r: 0.23, r2: 0.155, c: H.fur, surf: fur(0.18), k: 0.08, m: true },
        { j: 'handL', a: [0.98, 0.76, 0.18], b: [0.97, 0.6, 0.22], r: 0.145, r2: 0.13, s: [0.8, 1, 1.2], c: H.skin, k: 0.05, surf: PLAIN, m: true },
        { j: 'thighL', a: [0.25, 1.1, -0.02], b: [0.35, 0.62, 0.06], r: 0.29, r2: 0.21, c: H.shade, surf: fur(0.14), k: 0.14, m: true },
        { j: 'shinL', a: [0.35, 0.6, 0.06], b: [0.35, 0.2, -0.05], r: 0.2, r2: 0.17, c: H.fur, surf: fur(0.16), k: 0.08, m: true },
        { j: 'footL', a: [0.35, 0.1, -0.08], b: [0.37, 0.085, 0.26], r: 0.14, r2: 0.14, s: [1.2, 0.7, 1], c: H.skin, k: 0.06, surf: PLAIN, m: true },
      ],
      tufts: [
        { count: 420, length: 0.34, width: 0.034, flow: [0, -1, -0.12], lay: 0.84, where: (_x, y, _z, _ny, j) => (j.startsWith('hand') || j.startsWith('foot') ? 0 : j.startsWith('forearm') ? 1.15 : j === 'neck' || y > 2.2 ? 0.9 : j.startsWith('shin') ? 0.8 : 0.75) },
      ],
    },
    {
      cell: 0.0265,
      prims: [
        // Low sloping skull with a crest, sunk between the shoulders.
        { j: 'head', a: [0, 2.56, 0.44], b: [0, 2.6, 0.32], r: 0.215, r2: 0.22, s: [1, 1, 1], c: H.fur, surf: fur(0.08) },
        { j: 'head', a: [0, 2.77, 0.3], r: 0.11, c: H.fur, surf: fur(0.12), k: 0.14 },
        { j: 'head', a: [0.19, 2.46, 0.44], b: [0.14, 2.36, 0.52], r: 0.09, r2: 0.07, c: H.fur, surf: fur(0.12), k: 0.06, m: true },
        // Bare face: a brow like a shelf that drops towards the nose.
        { j: 'head', a: [0.03, 2.585, 0.655], b: [0.15, 2.63, 0.6], r: 0.052, r2: 0.05, c: H.skin, k: 0.035, surf: PLAIN, m: true },
        { j: 'head', a: [0.13, 2.49, 0.6], r: 0.068, c: H.skinLight, k: 0.04, surf: PLAIN, m: true },
        // Broad muzzle, wrinkled nose, flared nostrils.
        { j: 'head', a: [0, 2.46, 0.62], b: [0, 2.43, 0.7], r: 0.115, r2: 0.09, s: [1.3, 0.72, 1], c: H.skinLight, k: 0.05, surf: PLAIN },
        { j: 'head', a: [0, 2.56, 0.66], b: [0, 2.49, 0.745], r: 0.036, r2: 0.05, c: H.skin, k: 0.03, surf: PLAIN },
        { j: 'head', a: [0.048, 2.48, 0.74], r: 0.036, c: H.skin, k: 0.02, surf: PLAIN, m: true },
        { j: 'head', a: [0.034, 2.47, 0.782], r: 0.016, c: H.dark, k: 0.01, cut: true, m: true },
        // Lip drawn back from the teeth.
        { j: 'head', a: [0.03, 2.405, 0.755], b: [0.12, 2.395, 0.66], r: 0.024, c: H.skin, k: 0.015, surf: PLAIN, m: true },
        { j: 'head', a: [0.082, 2.552, 0.695], r: 0.036, c: H.dark, k: 0.02, cut: true, m: true },
        // Heavy underbite.
        { j: 'jaw', a: [0.09, 2.26, 0.55], b: [0.055, 2.245, 0.7], r: 0.066, r2: 0.056, c: H.skin, k: 0.05, surf: PLAIN, m: true },
        { j: 'jaw', a: [0, 2.25, 0.7], r: 0.06, c: H.skinLight, k: 0.04, surf: PLAIN },
        { j: 'jaw', a: [0, 2.2, 0.56], b: [0, 2.17, 0.66], r: 0.09, r2: 0.06, c: H.fur, surf: fur(0.16), k: 0.03 },
      ],
      tufts: [{ count: 130, length: 0.2, width: 0.022, flow: [0, -0.8, -0.5], lay: 0.72, where: (x, y, z, ny, j) => (j === 'jaw' ? (y < 2.2 && ny < 0.2 ? 1 : 0) : z < 0.5 && (Math.abs(x) > 0.12 || y > 2.65) ? 1 : 0) }],
    },
  ],
  spikes: [
    // Tusks from below, fangs from above, a full row between.
    { j: 'jaw', path: [[0.09, 2.29, 0.71], [0.105, 2.37, 0.742], [0.098, 2.45, 0.745]], r: 0.026, tip: 0.003, c: H.tooth, sides: 6, m: true },
    { j: 'head', path: [[0.062, 2.4, 0.76], [0.066, 2.34, 0.772], [0.063, 2.285, 0.76]], r: 0.021, tip: 0.002, c: H.tooth, sides: 6, m: true },
    ...[0.014, 0.038].map((x): Spike => ({ j: 'head', path: [[x, 2.395, 0.775], [x, 2.355, 0.777]], r: 0.012, tip: 0.007, c: H.tooth, sides: 4, m: true })),
    ...[0, 1, 2].map((i): Spike => ({ j: 'head', path: [[0.085 + i * 0.014, 2.39, 0.735 - i * 0.032], [0.085 + i * 0.014, 2.345, 0.735 - i * 0.032]], r: 0.013, tip: 0.004, c: H.tooth, sides: 4, m: true, fine: true })),
    ...[0.013, 0.037, 0.06].map((x): Spike => ({ j: 'jaw', path: [[x, 2.285, 0.752 - x * 0.25], [x, 2.33, 0.757 - x * 0.25]], r: 0.011, tip: 0.006, c: H.tooth, sides: 4, m: true })),
    // Knuckles and claws.
    ...[-0.105, -0.035, 0.035, 0.105].map((dx, i): Spike => ({ j: 'handL', path: [[0.97 + dx, 0.64, 0.28 + (i === 1 || i === 2 ? 0.02 : 0)], [0.97 + dx, 0.5, 0.33], [0.965 + dx, 0.4, 0.31]], r: 0.05, tip: 0.036, c: H.skin, c2: H.skin, sides: 6, m: true })),
    ...[-0.105, -0.035, 0.035, 0.105].map((dx): Spike => ({ j: 'handL', path: [[0.965 + dx, 0.42, 0.32], [0.96 + dx, 0.32, 0.31], [0.95 + dx, 0.24, 0.25]], r: 0.034, tip: 0.003, c: 0x2a2a2a, c2: 0x0c0d0e, sides: 5, m: true })),
    { j: 'handL', path: [[0.86, 0.72, 0.28], [0.8, 0.6, 0.36], [0.79, 0.5, 0.35]], r: 0.05, tip: 0.006, c: H.skin, c2: 0x0f1012, sides: 6, m: true },
    ...[0.25, 0.33, 0.41, 0.48].map((x): Spike => ({ j: 'footL', path: [[x, 0.08, 0.34], [x + 0.01, 0.07, 0.45], [x + 0.01, 0.01, 0.52]], r: 0.05, tip: 0.006, c: H.skin, c2: 0x0f1012, sides: 5, m: true })),
    // Icicles frozen into the coat.
    ...([[0.93, 1.12, 0.22], [1.08, 1.05, 0.1], [0.9, 1.0, 0.0]] as const).map(([x, y, z], i): Spike => ({ j: 'forearmL', path: [[x, y, z], [x + 0.01, y - 0.14, z + 0.02], [x + 0.01, y - 0.3 - i * 0.04, z + 0.03]], r: 0.026, tip: 0.002, c: 0xb7dcf0, c2: 0xf4fbff, sides: 5, surf: ICE, m: true, fine: true })),
    ...([[0.05, 2.14, 0.66], [0.0, 2.12, 0.7]] as const).map(([x, y, z]): Spike => ({ j: 'jaw', path: [[x, y, z], [x, y - 0.12, z + 0.01], [x, y - 0.22, z]], r: 0.018, tip: 0.002, c: 0xb7dcf0, c2: 0xf4fbff, sides: 5, surf: ICE, m: x > 0, fine: true })),
  ],
  balls: [
    { j: 'head', at: [0, 2.385, 0.67], r: 0.1, s: [1.05, 0.3, 0.8], c: 0x3a1214 },
    { j: 'jaw', at: [0, 2.3, 0.65], r: 0.07, s: [0.95, 0.35, 1.3], c: 0x8a3538 },
  ],
  eyes: [{ j: 'head', at: [0.082, 2.55, 0.672], r: 0.034, dir: [0.18, 0.02, 0.98], iris: 0x63d6ff, lid: 0x2f3942, pupil: 0.3, burns: true, m: true }],
  tint(c, x, y, z, _nx, ny, _nz, surf) {
    if (surf[1] < 0.05) {
      // Weathered skin, creased and mottled.
      c.multiplyScalar(0.75 + 0.5 * mottle(x, y, z, 26));
      return;
    }
    // Yellowed and blue-grey clumps, dirty towards the ground and under the arms.
    const n = mottle(x, y, z, 5);
    const m = mottle(x, y, z, 16);
    c.lerp(GRUBBY, Math.min(0.75, Math.max(0, (1.35 - y) * 0.4) + Math.max(0, -ny) * 0.35 + step(0.5, 0.8, n) * 0.3));
    c.lerp(AGED, 0.35 * step(0.45, 0.8, m));
    c.multiplyScalar(0.82 + 0.3 * m);
  },
};

// ---------------------------------------------------------------- stone guardian

const G = { stone: 0x8a857b, light: 0xa39d90, dark: 0x5d5a54, moss: 0x56663a };

export const guardian: FigureShape = {
  joints: biped({
    pelvis: [0, 1.0, 0], spine: [0, 1.22, 0], chest: [0, 1.6, 0], neck: [0, 2.0, 0.02], head: [0, 2.1, 0.05], jaw: [0, 2.1, 0.14],
    arm: [0.58, 1.86, 0], forearm: [0.7, 1.34, 0.02], hand: [0.72, 0.86, 0.08],
    thigh: [0.24, 0.98, 0], shin: [0.27, 0.54, 0.03], foot: [0.27, 0.14, -0.02],
  }),
  groups: [
    {
      cell: 0.056,
      rough: { amp: 0.032, freq: 6 },
      prims: [
        { j: 'pelvis', a: [0, 0.98, 0], box: [0.36, 0.17, 0.27], r: 0.07, c: G.dark, surf: STONE },
        // Carved kilt: overlapping slabs from a heavy belt.
        { j: 'pelvis', a: [0, 1.1, 0], box: [0.38, 0.06, 0.3], r: 0.03, c: G.light, k: 0.012, surf: STONE },
        { j: 'pelvis', a: [0, 0.7, 0.26], box: [0.13, 0.3, 0.055], r: 0.03, c: G.light, k: 0.012, surf: STONE },
        { j: 'pelvis', a: [0.24, 0.8, 0.22], box: [0.1, 0.2, 0.06], r: 0.03, c: G.stone, k: 0.012, surf: STONE, m: true },
        { j: 'pelvis', a: [0, 0.72, -0.26], box: [0.25, 0.28, 0.055], r: 0.03, c: G.stone, k: 0.012, surf: STONE },
        // Waist, then a massive chest with a breastplate in relief.
        { j: 'spine', a: [0, 1.3, 0], b: [0, 1.42, 0], r: 0.29, r2: 0.33, s: [1.1, 1, 0.85], c: G.stone, k: 0.03, surf: STONE },
        { j: 'chest', a: [0.2, 1.72, 0.0], b: [-0.2, 1.72, 0.0], r: 0.33, s: [1, 0.92, 0.98], c: G.stone, k: 0.05, surf: STONE },
        { j: 'chest', a: [0.19, 1.76, 0.24], r: 0.19, s: [1.05, 0.9, 0.55], c: G.stone, k: 0.02, surf: STONE, m: true },
        { j: 'chest', a: [0, 1.56, 0.32], r: 0.085, s: [1, 1, 0.55], c: G.light, k: 0.01, surf: STONE },
        { j: 'chest', a: [0.32, 1.98, 0.1], b: [0, 1.62, 0.345], r: 0.032, c: G.light, k: 0.01, surf: STONE, m: true },
        { j: 'neck', a: [0, 1.98, 0], r: 0.2, s: [1.1, 0.8, 1], c: G.dark, k: 0.03, surf: STONE },
        // Two-tiered shoulder guards.
        { j: 'armL', a: [0.6, 1.92, 0], r: 0.25, s: [1, 0.82, 1.05], c: G.light, k: 0.015, surf: STONE, m: true },
        { j: 'armL', a: [0.66, 1.76, 0], r: 0.21, s: [1, 0.75, 1.05], c: G.stone, k: 0.012, surf: STONE, m: true },
        { j: 'armL', a: [0.63, 1.72, 0], b: [0.69, 1.4, 0.02], r: 0.15, r2: 0.135, c: G.stone, k: 0.02, surf: STONE, m: true },
        { j: 'forearmL', a: [0.7, 1.32, 0.03], b: [0.72, 1.0, 0.07], r: 0.145, r2: 0.175, c: G.stone, k: 0.02, surf: STONE, m: true },
        { j: 'forearmL', a: [0.72, 1.0, 0.07], box: [0.19, 0.055, 0.19], r: 0.03, c: G.light, k: 0.012, surf: STONE, m: true },
        { j: 'forearmL', a: [0.705, 1.24, 0.04], box: [0.165, 0.035, 0.165], r: 0.025, c: G.light, k: 0.012, surf: STONE, m: true },
        { j: 'handL', a: [0.72, 0.8, 0.08], box: [0.165, 0.17, 0.19], r: 0.09, c: G.dark, k: 0.02, surf: STONE, m: true },
        { j: 'thighL', a: [0.24, 0.94, 0], b: [0.27, 0.58, 0.02], r: 0.19, r2: 0.165, c: G.stone, k: 0.02, surf: STONE, m: true },
        { j: 'shinL', a: [0.27, 0.56, 0.08], r: 0.13, s: [1, 1, 0.7], c: G.light, k: 0.015, surf: STONE, m: true },
        { j: 'shinL', a: [0.27, 0.5, 0.01], b: [0.27, 0.2, 0], r: 0.16, r2: 0.185, c: G.stone, k: 0.02, surf: STONE, m: true },
        { j: 'footL', a: [0.27, 0.09, 0.08], box: [0.19, 0.09, 0.28], r: 0.06, c: G.dark, k: 0.02, surf: STONE, m: true },
      ],
    },
    {
      cell: 0.0245,
      rough: { amp: 0.009, freq: 18 },
      prims: [
        { j: 'head', a: [0, 2.26, 0.03], b: [0, 2.2, 0.06], r: 0.205, r2: 0.175, s: [0.94, 1.08, 1], c: G.light, surf: STONE },
        { j: 'jaw', a: [0, 2.095, 0.14], r: 0.105, s: [1.15, 0.72, 1], c: G.light, k: 0.05, surf: STONE },
        // Crown: a band, three points and a tall knot.
        { j: 'head', a: [0, 2.395, 0.02], b: [0, 2.42, 0.02], r: 0.2, s: [1, 0.25, 1.02], c: G.dark, k: 0.012, surf: STONE },
        { j: 'head', a: [0, 2.42, 0.2], b: [0, 2.52, 0.2], r: 0.06, r2: 0.014, c: G.light, k: 0.012, surf: STONE },
        { j: 'head', a: [0.14, 2.42, 0.14], b: [0.16, 2.5, 0.14], r: 0.052, r2: 0.01, c: G.light, k: 0.012, surf: STONE, m: true },
        { j: 'head', a: [0, 2.44, -0.02], b: [0, 2.53, -0.04], r: 0.15, r2: 0.085, c: G.stone, k: 0.02, surf: STONE },
        // Long ears of a temple figure.
        { j: 'head', a: [0.2, 2.28, 0.02], b: [0.205, 2.1, 0.03], r: 0.034, r2: 0.045, s: [0.7, 1, 1], c: G.stone, k: 0.015, surf: STONE, m: true },
        // Angry carved face: arched brow, bulging lids, broad nose, bared mouth.
        { j: 'head', a: [0.025, 2.275, 0.232], b: [0.14, 2.335, 0.17], r: 0.026, r2: 0.022, c: G.dark, k: 0.014, surf: STONE, m: true },
        { j: 'head', a: [0.078, 2.245, 0.215], r: 0.047, s: [1.25, 0.8, 0.8], c: G.dark, k: 0.012, cut: true, m: true },
        { j: 'head', a: [0, 2.27, 0.23], b: [0, 2.185, 0.258], r: 0.022, r2: 0.036, c: G.light, k: 0.02, surf: STONE },
        { j: 'head', a: [0.036, 2.18, 0.24], r: 0.028, c: G.light, k: 0.014, surf: STONE, m: true },
        { j: 'head', a: [0.025, 2.142, 0.245], b: [0.12, 2.12, 0.175], r: 0.018, c: G.dark, k: 0.012, surf: STONE, m: true },
        { j: 'jaw', a: [0.06, 2.103, 0.232], b: [-0.06, 2.103, 0.232], r: 0.022, c: G.dark, k: 0.01, cut: true },
      ],
    },
  ],
  spikes: [
    { j: 'jaw', path: [[0.045, 2.09, 0.225], [0.05, 2.12, 0.24], [0.05, 2.145, 0.238]], r: 0.012, tip: 0.002, c: G.light, sides: 4, surf: STONE, m: true },
    ...[-0.1, 0, 0.1].map((dx): Spike => ({ j: 'handL', path: [[0.72 + dx, 0.86, 0.27], [0.72 + dx, 0.76, 0.3], [0.72 + dx, 0.68, 0.27]], r: 0.056, tip: 0.045, c: G.stone, sides: 6, surf: STONE, m: true, fine: true })),
  ],
  balls: [{ j: 'head', at: [0.078, 2.244, 0.192], r: 0.036, s: [1.15, 0.7, 0.75], c: 0xff8a30, surf: [1, 0, 0, 0], m: true }],
  tint(c, x, y, z, _nx, ny, _nz, surf) {
    if (surf[0] > 0.5) return;
    // Moss and lichen where rain settles; darker streaks below.
    const n = mottle(x, y, z, 7);
    const m = mottle(x, y, z, 19);
    if (ny > 0.25) c.lerp(MOSS, Math.min(0.85, (ny - 0.25) * 1.5) * step(0.4, 0.65, n * 0.7 + m * 0.3));
    c.lerp(LICHEN, 0.4 * step(0.72, 0.8, m));
    c.multiplyScalar((0.8 + 0.2 * Math.min(1, y / 2)) * (0.85 + 0.25 * n));
  },
};

// ---------------------------------------------------------------- frost wraith

const R = { mist: 0x8fbfe0, pale: 0xdff2ff, deep: 0x2f5f8c };
export const WRAITH_JOINTS = [
  'root', 'spine', 'chest', 'head', 'armL', 'forearmL', 'handL', 'armR', 'forearmR', 'handR', 'veil1', 'veil2', 'veil3',
] as const;

/** Long strips of rotten cloth: two rings round the body, a cape, sleeves and shreds from the cowl. */
function shroud(): Ribbon[] {
  const rng = new Rng(4711);
  const list: Ribbon[] = [];
  const ring = (count: number, top: number, bottom: number, r0: number, r1: number, width: number, c: number) => {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + rng.range(-0.15, 0.15);
      const end = bottom + rng.range(-0.05, 0.4);
      const drift = rng.range(-0.25, 0.25);
      const path = [];
      const rows = 7;
      for (let k = 0; k < rows; k++) {
        const t = k / (rows - 1);
        const y = top + (end - top) * t;
        const r = r0 + (r1 - r0) * Math.sin(t * 1.7) + Math.sin(t * 7 + i) * 0.02;
        const at: V3 = [Math.sin(a + drift * t) * r * 1.15, y, Math.cos(a + drift * t) * r * 0.85 - t * t * 0.24];
        path.push({ j: y > 1.75 ? 'chest' : y > 1.42 ? 'spine' : y > 1.12 ? 'root' : y > 0.78 ? 'veil1' : y > 0.4 ? 'veil2' : 'veil3', at });
      }
      list.push({ path, width: width * rng.range(0.8, 1.25), taper: rng.range(0.35, 0.8), side: [Math.cos(a), 0, -Math.sin(a)], c, c2: R.deep, worn: [0.05, rng.range(0.6, 0.95)], fold: rng.range(0.15, 0.4) });
    }
  };
  ring(10, 2.0, 0.25, 0.2, 0.42, 0.15, R.mist);
  ring(8, 1.66, -0.05, 0.15, 0.32, 0.13, R.pale);
  for (const s of [1, -1]) {
    const side = s > 0 ? 'L' : 'R';
    for (let i = 0; i < 3; i++) {
      const z = -0.05 + i * 0.05;
      const drop = 0.55 + rng.range(0, 0.3);
      list.push({ path: [0, 0.33, 0.66, 1].map((t) => ({ j: `forearm${side}`, at: [s * (0.44 + 0.03 * t), 1.62 - i * 0.12 - drop * t, 0.04 + z - 0.1 * t] as V3 })), width: 0.085, taper: 0.4, side: [0.25, 0, 1], c: R.pale, c2: R.deep, worn: [0.1, 0.95], fold: 0.3 });
    }
    list.push({ path: [0, 0.3, 0.6, 1].map((t) => ({ j: 'chest', at: [s * (0.2 + 0.16 * t), 2.14 - 0.75 * t, -0.13 - 0.16 * t] as V3 })), width: 0.13, taper: 0.6, side: [1, 0, 0.3 * s], c: R.mist, c2: R.deep, worn: [0, 0.95], fold: 0.3 });
    list.push({ path: [0, 0.35, 0.7, 1].map((t) => ({ j: t > 0.5 ? 'chest' : 'head', at: [s * (0.13 + 0.05 * t), 2.36 - 0.55 * t, 0.1 - 0.02 * t] as V3 })), width: 0.055, taper: 0.4, side: [0.4, 0, -s], c: R.pale, c2: R.deep, worn: [0.1, 0.95], fold: 0.3 });
  }
  return list;
}
const cloth = (worn: number): Surf => [0, worn, 0, 0];

export const wraith: FigureShape = {
  joints: [
    { name: 'root', parent: null, at: [0, 1.4, 0] },
    { name: 'spine', parent: 'root', at: [0, 1.6, 0] },
    { name: 'chest', parent: 'spine', at: [0, 1.9, 0] },
    { name: 'head', parent: 'chest', at: [0, 2.24, 0.06] },
    { name: 'armL', parent: 'chest', at: [0.26, 2.08, 0.02] },
    { name: 'forearmL', parent: 'armL', at: [0.42, 1.68, 0.02] },
    { name: 'handL', parent: 'forearmL', at: [0.46, 1.26, 0.12] },
    { name: 'armR', parent: 'chest', at: [-0.26, 2.08, 0.02] },
    { name: 'forearmR', parent: 'armR', at: [-0.42, 1.68, 0.02] },
    { name: 'handR', parent: 'forearmR', at: [-0.46, 1.26, 0.12] },
    { name: 'veil1', parent: 'root', at: [0, 1.25, 0] },
    { name: 'veil2', parent: 'veil1', at: [0, 0.85, -0.05] },
    { name: 'veil3', parent: 'veil2', at: [0, 0.45, -0.12] },
  ],
  groups: [
    {
      cell: 0.04,
      rough: { amp: 0.03, freq: 9 },
      prims: [
        // Deep cowl with a hollow where a face would be.
        { j: 'head', a: [0, 2.42, -0.01], b: [0, 2.28, 0.05], r: 0.19, r2: 0.205, s: [0.94, 1.14, 1.12], c: R.mist, surf: cloth(0.05) },
        { j: 'head', a: [0, 2.56, -0.1], b: [0, 2.6, -0.2], r: 0.07, r2: 0.03, c: R.mist, k: 0.12, surf: cloth(0.2) },
        { j: 'head', a: [0, 2.36, 0.24], b: [0, 2.2, 0.24], r: 0.145, r2: 0.12, c: R.deep, k: 0.02, cut: true },
        // Gaunt ribs under narrow shoulders.
        { j: 'chest', a: [0, 2.04, 0], b: [0, 1.86, 0], r: 0.15, r2: 0.155, s: [1.3, 1, 0.8], c: R.deep, k: 0.1, surf: cloth(0.1) },
        { j: 'chest', a: [0.24, 2.1, 0], b: [0.09, 2.15, 0], r: 0.09, c: R.pale, k: 0.1, surf: cloth(0.1), m: true },
        { j: 'spine', a: [0, 1.82, 0], b: [0, 1.52, 0], r: 0.13, r2: 0.09, s: [1.1, 1, 0.8], c: R.deep, k: 0.1, surf: cloth(0.3) },
        { j: 'root', a: [0, 1.5, 0], b: [0, 1.25, 0], r: 0.09, r2: 0.05, c: R.deep, k: 0.08, surf: cloth(0.6) },
        { j: 'armL', a: [0.27, 2.08, 0.02], b: [0.42, 1.7, 0.02], r: 0.07, r2: 0.045, c: R.mist, k: 0.06, surf: cloth(0.15), m: true },
        { j: 'forearmL', a: [0.42, 1.68, 0.02], b: [0.46, 1.3, 0.11], r: 0.045, r2: 0.034, c: R.pale, k: 0.04, surf: cloth(0), m: true },
        { j: 'handL', a: [0.46, 1.25, 0.12], b: [0.46, 1.17, 0.14], r: 0.044, r2: 0.034, s: [1.2, 1, 0.8], c: R.pale, k: 0.03, surf: cloth(0), m: true },
      ],
    },
  ],
  ribbons: shroud(),
  spikes: [
    // Long jointed fingers ending in needles of ice.
    ...([[0.425, 0.15], [0.45, 0.175], [0.475, 0.175], [0.5, 0.15]] as const).map(([x, z]): Spike => ({ j: 'handL', path: [[x, 1.17, z - 0.02], [x + (x - 0.46) * 0.8, 1.05, z + 0.06], [x + (x - 0.46) * 1.1, 0.94, z + 0.05], [x + (x - 0.46), 0.8, z - 0.02]], r: 0.0165, tip: 0.0015, c: R.pale, c2: 0xffffff, sides: 4, surf: [0.4, 0, 0, 0], m: true })),
    { j: 'handL', path: [[0.41, 1.21, 0.17], [0.36, 1.12, 0.24], [0.34, 1.0, 0.24]], r: 0.017, tip: 0.0015, c: R.pale, c2: 0xffffff, sides: 4, surf: [0.4, 0, 0, 0], m: true },
    // Crown of rime.
    ...([[0.05, 2.55, 0.0, 0.3], [0.1, 2.51, -0.02, 0.36], [0.145, 2.43, -0.03, 0.3]] as const).map(([x, y, z, l]): Spike => ({ j: 'head', path: [[x, y, z], [x * 1.45, y + l * 0.45, z - 0.05], [x * 1.65, y + l, z - 0.13]], r: 0.026, tip: 0.0015, c: R.pale, c2: 0xffffff, sides: 4, surf: [0.35, 0, 0, 0], m: true })),
    // Teeth of ice in the dark of the cowl.
    ...[0.018, 0.05].map((x): Spike => ({ j: 'head', path: [[x, 2.265, 0.165], [x, 2.21, 0.17]], r: 0.01, tip: 0.001, c: R.pale, sides: 4, surf: [0.6, 0, 0, 0], m: true, fine: true })),
  ],
  balls: [
    // The dark inside the hood.
    { j: 'head', at: [0, 2.31, 0.075], r: 0.13, s: [0.98, 1.2, 0.7], c: 0x02070c, surf: [0, 0, 1, 0] },
    { j: 'head', at: [0.052, 2.34, 0.155], r: 0.026, s: [1.45, 0.62, 0.8], c: 0xd8fbff, surf: [1, 0, 0, 0], m: true },
    { j: 'chest', at: [0, 1.93, 0.02], r: 0.085, s: [0.8, 1.4, 0.7], c: 0x6fd4ff, surf: [0.7, 0, 0, 0] },
  ],
  alpha: (_x, y) => Math.min(1, Math.max(0, (y + 0.05) / 1.1)) ** 1.1,
};

// ---------------------------------------------------------------- ice crawler

const C = { shell: 0x7fb6d2, pale: 0xcfe9f4, deep: 0x2c5f80, joint: 0x3f7391 };
const EYE: Surf = [1, 0, 0, 0];
/** z offset and splay of the four leg pairs. */
const LEGS: readonly { z: number; out: number; fwd: number }[] = [
  { z: 0.2, out: 0.5, fwd: 0.38 },
  { z: 0.08, out: 0.62, fwd: 0.13 },
  { z: -0.05, out: 0.62, fwd: -0.15 },
  { z: -0.17, out: 0.54, fwd: -0.4 },
];
export const CRAWLER_JOINTS: string[] = ['body', 'rear', 'head', 'fangL', 'fangR'];
const crawlerJoints: JointDef[] = [
  { name: 'body', parent: null, at: [0, 0.3, 0] },
  { name: 'rear', parent: 'body', at: [0, 0.32, -0.2] },
  { name: 'head', parent: 'body', at: [0, 0.31, 0.24] },
  { name: 'fangL', parent: 'head', at: [0.05, 0.27, 0.38] },
  { name: 'fangR', parent: 'head', at: [-0.05, 0.27, 0.38] },
];
const crawlerSpikes: Spike[] = [];
for (const side of ['L', 'R'] as const) {
  const s = side === 'L' ? 1 : -1;
  LEGS.forEach((leg, i) => {
    const hip: V3 = [0.13 * s, 0.3, leg.z];
    const knee: V3 = [(0.13 + leg.out * 0.5) * s, 0.55, leg.z + leg.fwd * 0.55];
    const tip: V3 = [(0.13 + leg.out) * s, 0, leg.z + leg.fwd];
    const at = (t: number, up: number): V3 => [knee[0] + (tip[0] - knee[0]) * t, knee[1] * (1 - t) + up, knee[2] + (tip[2] - knee[2]) * t];
    CRAWLER_JOINTS.push(`hip${i}${side}`, `knee${i}${side}`);
    crawlerJoints.push({ name: `hip${i}${side}`, parent: 'body', at: hip }, { name: `knee${i}${side}`, parent: `hip${i}${side}`, at: knee });
    crawlerSpikes.push(
      { j: `hip${i}${side}`, path: [hip, [hip[0] + (knee[0] - hip[0]) * 0.3, 0.41, hip[2] + (knee[2] - hip[2]) * 0.3], [hip[0] + (knee[0] - hip[0]) * 0.75, 0.52, hip[2] + (knee[2] - hip[2]) * 0.75], knee], r: 0.03, tip: 0.036, c: C.deep, c2: C.shell, sides: 6, surf: ICE },
      // Knee plate, then a blade of a shin that ends in a point.
      { j: `knee${i}${side}`, path: [at(-0.16, 0.06), at(0.06, 0.03), at(0.4, 0.035), at(0.75, 0.01), tip], r: 0.05, tip: 0.002, c: C.shell, c2: C.pale, sides: 6, flat: 0.75, bud: true, surf: ICE },
      { j: `knee${i}${side}`, path: [at(0, 0.02), [knee[0] + 0.05 * s, knee[1] + 0.1, knee[2]]], r: 0.03, c: C.shell, c2: 0xffffff, sides: 4, surf: ICE, fine: true },
      { j: `knee${i}${side}`, path: [at(0.35, 0.02), [at(0.35, 0)[0] + 0.07 * s, at(0.35, 0)[1] + 0.05, at(0.35, 0)[2]]], r: 0.018, c: C.shell, c2: 0xffffff, sides: 4, surf: ICE, fine: true },
    );
  });
}
/** Overlapping plates of the abdomen, each with a raised rear edge. */
const plates = [0, 1, 2, 3].map((i) => ({ z: -0.2 - i * 0.085, y: 0.38 + Math.sin(i * 0.8 + 0.4) * 0.035, r: 0.165 - Math.abs(i - 1) * 0.02 - (i === 3 ? 0.03 : 0) }));

export const crawler: FigureShape = {
  joints: crawlerJoints,
  groups: [
    {
      cell: 0.0225,
      rough: { amp: 0.014, freq: 15, chisel: true },
      prims: [
        // Shield over the forebody with a keel down the middle.
        { j: 'body', a: [0, 0.33, 0.17], b: [0, 0.35, -0.08], r: 0.135, r2: 0.15, s: [1.2, 0.68, 1], c: C.shell, surf: ICE },
        { j: 'body', a: [0, 0.415, 0.16], b: [0, 0.44, -0.08], r: 0.028, c: C.pale, k: 0.04, surf: ICE },
        { j: 'body', a: [0.085, 0.39, 0.15], b: [0.11, 0.41, -0.08], r: 0.026, c: C.pale, k: 0.03, surf: ICE, m: true },
        { j: 'body', a: [0, 0.27, 0.12], b: [0, 0.27, -0.12], r: 0.09, c: C.deep, k: 0.03, surf: ICE },
        ...plates.map((p) => ({ j: 'rear', a: [0, p.y, p.z] as V3, b: [0, p.y + 0.035, p.z - 0.05] as V3, r: p.r * 0.86, r2: p.r, s: [1.15, 0.85, 0.62] as V3, c: C.shell, k: 0.008, surf: ICE })),
        { j: 'rear', a: [0, 0.34, -0.22], b: [0, 0.37, -0.42], r: 0.12, r2: 0.08, c: C.deep, k: 0.02, surf: ICE },
        { j: 'head', a: [0, 0.325, 0.27], b: [0, 0.3, 0.38], r: 0.095, r2: 0.068, s: [1.25, 0.8, 1], c: C.shell, k: 0.015, surf: ICE },
        { j: 'head', a: [0.075, 0.36, 0.33], b: [0.03, 0.355, 0.41], r: 0.024, c: C.pale, k: 0.02, surf: ICE, m: true },
        { j: 'head', a: [0, 0.255, 0.4], r: 0.045, c: 0x10222e, k: 0.012, cut: true },
      ],
    },
  ],
  spikes: [
    ...crawlerSpikes,
    // Curved mandibles with a serrated inner edge.
    { j: 'fangL', path: [[0.05, 0.275, 0.39], [0.105, 0.25, 0.48], [0.085, 0.225, 0.57], [0.02, 0.205, 0.6]], r: 0.032, tip: 0.002, c: C.deep, c2: 0xf4fbff, sides: 6, surf: ICE, m: true },
    { j: 'fangL', path: [[0.095, 0.24, 0.5], [0.05, 0.232, 0.52]], r: 0.012, c: C.pale, sides: 4, surf: ICE, m: true, fine: true },
    ...[0.015, 0.04].map((x): Spike => ({ j: 'head', path: [[x, 0.27, 0.425], [x, 0.225, 0.44]], r: 0.01, c: 0xf4fbff, sides: 4, m: true, fine: true })),
    // Icicle spines along the back, raked to the rear.
    { j: 'body', path: [[0, 0.44, 0.06], [0, 0.55, 0.0], [0, 0.64, -0.09]], r: 0.034, tip: 0.002, c: C.shell, c2: 0xffffff, sides: 5, flat: 0.7, surf: ICE },
    ...plates.map((p, i): Spike => ({ j: 'rear', path: [[0, p.y + p.r * 0.72, p.z - 0.04], [0, p.y + p.r * 0.72 + 0.13 - i * 0.012, p.z - 0.11], [0, p.y + p.r * 0.72 + 0.23 - i * 0.03, p.z - 0.22]], r: 0.042 - i * 0.005, tip: 0.002, c: C.shell, c2: 0xffffff, sides: 5, flat: 0.7, surf: ICE })),
    ...plates.slice(0, 3).map((p, i): Spike => ({ j: 'rear', path: [[p.r * 0.72, p.y + p.r * 0.5, p.z - 0.04], [p.r * 0.72 + 0.06, p.y + p.r * 0.5 + 0.09, p.z - 0.1], [p.r * 0.72 + 0.09, p.y + p.r * 0.5 + 0.15 - i * 0.02, p.z - 0.19]], r: 0.03, tip: 0.002, c: C.shell, c2: 0xffffff, sides: 5, flat: 0.7, surf: ICE, m: true })),
    { j: 'body', path: [[0.1, 0.42, 0.04], [0.15, 0.5, -0.01], [0.18, 0.56, -0.08]], r: 0.026, tip: 0.002, c: C.shell, c2: 0xffffff, sides: 5, surf: ICE, m: true },
  ],
  balls: [
    { j: 'head', at: [0.05, 0.338, 0.425], r: 0.018, c: 0xcafcff, surf: EYE, m: true },
    { j: 'head', at: [0.092, 0.33, 0.38], r: 0.012, c: 0xcafcff, surf: EYE, m: true },
    { j: 'head', at: [0.022, 0.365, 0.415], r: 0.01, c: 0xcafcff, surf: EYE, m: true },
    // A cold heart showing through the belly plates.
    { j: 'rear', at: [0, 0.3, -0.28], r: 0.06, s: [1.2, 0.7, 1.8], c: 0x38c4ff, surf: [0.45, 0, 0, 0] },
  ],
  tint(c, _x, _y, _z, _nx, ny) {
    if (ny < 0) c.lerp(DEEP, 0.6 * -ny);
  },
};

const GRUBBY = new THREE.Color(0x74808c);
const AGED = new THREE.Color(0xcdc3a8);
const MOSS = new THREE.Color(G.moss);
const LICHEN = new THREE.Color(0xb9b48c);
const DEEP = new THREE.Color(C.deep);
