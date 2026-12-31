/** Anatomy of the yeti, the stone guardian, the frost wraith and the ice crawler. */
import * as THREE from 'three';
import type { FigureShape, JointDef, Spike, Surf, V3 } from './sculpt';

const PLAIN: Surf = [0, 0, 0, 0];
const EYE: Surf = [1, 0, 0, 0];
const STONE: Surf = [0, 0.35, 0, 1];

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

const H = { fur: 0xc9cdd2, shade: 0x8f98a3, skin: 0x4a5560, skinLight: 0x6a7884, dark: 0x20262c };

export const yeti: FigureShape = {
  joints: biped({
    pelvis: [0, 1.18, -0.05], spine: [0, 1.45, -0.05], chest: [0, 1.95, 0.02], neck: [0, 2.32, 0.2], head: [0, 2.44, 0.36], jaw: [0, 2.32, 0.46],
    arm: [0.56, 2.18, 0.08], forearm: [0.78, 1.5, 0.02], hand: [0.8, 0.86, 0.16],
    thigh: [0.27, 1.12, -0.03], shin: [0.32, 0.62, 0.06], foot: [0.32, 0.16, -0.06],
  }),
  groups: [
    {
      cell: 0.082,
      rough: { amp: 0.11, freq: 6.5 },
      prims: [
        { j: 'pelvis', a: [0, 1.12, -0.04], b: [0, 1.36, -0.05], r: 0.36, r2: 0.38, s: [1.12, 1, 0.92], c: H.shade },
        { j: 'spine', a: [0, 1.4, -0.03], b: [0, 1.76, 0], r: 0.4, r2: 0.48, s: [1.12, 1, 0.88], c: H.fur, k: 0.2 },
        { j: 'chest', a: [0, 1.82, -0.02], b: [0, 2.12, 0.02], r: 0.53, r2: 0.46, s: [1.22, 1, 0.86], c: H.fur, k: 0.2 },
        { j: 'chest', a: [0.42, 2.24, 0.04], b: [0.16, 2.36, 0.0], r: 0.27, r2: 0.25, c: H.fur, k: 0.2, m: true },
        { j: 'chest', a: [0.2, 1.95, 0.36], r: 0.2, s: [1.1, 0.9, 0.6], c: H.shade, k: 0.12, m: true },
        { j: 'neck', a: [0, 2.3, 0.12], b: [0, 2.42, 0.3], r: 0.27, r2: 0.22, c: H.fur, k: 0.16 },
        { j: 'armL', a: [0.56, 2.2, 0.06], b: [0.76, 1.54, 0.01], r: 0.25, r2: 0.18, c: H.fur, k: 0.16, m: true },
        { j: 'forearmL', a: [0.78, 1.52, 0.02], b: [0.8, 0.94, 0.14], r: 0.18, r2: 0.2, c: H.fur, k: 0.08, m: true },
        { j: 'handL', a: [0.8, 0.84, 0.17], b: [0.79, 0.7, 0.2], r: 0.135, r2: 0.12, s: [0.85, 1, 1.15], c: H.skin, k: 0.05, surf: PLAIN, m: true },
        { j: 'thighL', a: [0.24, 1.12, -0.02], b: [0.32, 0.64, 0.05], r: 0.27, r2: 0.2, c: H.shade, k: 0.14, m: true },
        { j: 'shinL', a: [0.32, 0.62, 0.05], b: [0.32, 0.2, -0.05], r: 0.2, r2: 0.17, c: H.fur, k: 0.08, m: true },
        { j: 'footL', a: [0.32, 0.1, -0.08], b: [0.34, 0.085, 0.24], r: 0.13, r2: 0.13, s: [1.15, 0.75, 1], c: H.skin, k: 0.06, surf: PLAIN, m: true },
      ],
      tufts: [
        { count: 620, length: 0.32, width: 0.062, flow: [0, -1, -0.1], lay: 0.84, where: (_x, y, _z, _ny, j) => (j.startsWith('hand') || j.startsWith('foot') ? 0 : j.startsWith('forearm') ? 1.15 : j === 'neck' || y > 2.2 ? 1 : j.startsWith('shin') ? 0.8 : 0.85) },
      ],
    },
    {
      cell: 0.043,
      prims: [
        { j: 'head', a: [0, 2.54, 0.34], b: [0, 2.6, 0.24], r: 0.21, r2: 0.2, s: [1, 1.05, 1], c: H.fur },
        { j: 'head', a: [0, 2.72, 0.24], r: 0.12, c: H.fur, k: 0.12 },
        // Bare face: heavy brow shelf, broad muzzle, cheekbones.
        { j: 'head', a: [0.11, 2.58, 0.5], b: [-0.11, 2.58, 0.5], r: 0.07, c: H.skin, k: 0.05, surf: PLAIN },
        { j: 'head', a: [0.17, 2.54, 0.44], r: 0.06, c: H.skin, k: 0.05, surf: PLAIN, m: true },
        { j: 'head', a: [0.11, 2.44, 0.46], r: 0.085, c: H.skinLight, k: 0.05, surf: PLAIN, m: true },
        { j: 'head', a: [0, 2.44, 0.5], b: [0, 2.39, 0.57], r: 0.1, r2: 0.085, s: [1.25, 0.85, 1], c: H.skinLight, k: 0.05, surf: PLAIN },
        { j: 'jaw', a: [0, 2.3, 0.44], b: [0, 2.27, 0.54], r: 0.1, r2: 0.08, s: [1.4, 0.8, 1], c: H.skin, k: 0.015, surf: PLAIN },
        { j: 'head', a: [0.082, 2.505, 0.56], r: 0.042, c: H.dark, k: 0.03, cut: true, m: true },
      ],
      tufts: [{ count: 130, length: 0.22, width: 0.045, flow: [0, -0.75, -0.6], lay: 0.75, where: (_x, y, z) => (z < 0.42 ? 1 : y < 2.3 ? 0.8 : 0) }],
    },
  ],
  spikes: [
    { j: 'jaw', path: [[0.085, 2.31, 0.6], [0.095, 2.38, 0.635], [0.09, 2.45, 0.64]], r: 0.026, c: 0xe9e2cf, sides: 5, m: true },
    { j: 'head', path: [[0.05, 2.35, 0.635], [0.05, 2.3, 0.645]], r: 0.016, c: 0xe9e2cf, sides: 4, m: true },
    ...[0.68, 0.76, 0.84].map((x, i): Spike => ({ j: 'handL', path: [[x + 0.03, 0.72, 0.25 + (i === 1 ? 0.02 : 0)], [x + 0.03, 0.6, 0.29], [x + 0.02, 0.47, 0.25]], r: 0.05, tip: 0.012, c: H.skin, c2: 0x15181b, sides: 5, m: true })),
    { j: 'handL', path: [[0.7, 0.8, 0.26], [0.65, 0.7, 0.33], [0.64, 0.62, 0.33]], r: 0.045, tip: 0.012, c: H.skin, c2: 0x15181b, sides: 5, m: true },
    ...[0.22, 0.32, 0.42].map((x): Spike => ({ j: 'footL', path: [[x, 0.08, 0.32], [x + 0.01, 0.06, 0.42], [x + 0.01, 0.01, 0.46]], r: 0.045, tip: 0.01, c: H.skin, c2: 0x15181b, sides: 5, m: true })),
  ],
  balls: [
    { j: 'head', at: [0.085, 2.505, 0.548], r: 0.024, c: 0x7fe0ff, surf: EYE, m: true },
    { j: 'head', at: [0.03, 2.455, 0.605], r: 0.018, c: 0x14181c, m: true },
  ],
  tint(c, _x, y, _z, _nx, ny, _nz, surf) {
    if (surf[1] < 0.5) return;
    // Grubby, blue-grey towards the ground and under the arms.
    c.lerp(GRUBBY, Math.min(0.55, Math.max(0, (1.5 - y) * 0.35) + Math.max(0, -ny) * 0.3));
  },
};

// ---------------------------------------------------------------- stone guardian

const G = { stone: 0x77756e, light: 0x8f8c82, dark: 0x4b4a47, moss: 0x5c6a3e };

export const guardian: FigureShape = {
  joints: biped({
    pelvis: [0, 1.0, 0], spine: [0, 1.22, 0], chest: [0, 1.6, 0], neck: [0, 2.0, 0.02], head: [0, 2.12, 0.04], jaw: [0, 2.12, 0.14],
    arm: [0.56, 1.86, 0], forearm: [0.66, 1.34, 0.02], hand: [0.68, 0.86, 0.08],
    thigh: [0.24, 0.98, 0], shin: [0.26, 0.54, 0.03], foot: [0.26, 0.14, -0.02],
  }),
  groups: [
    {
      cell: 0.066,
      rough: { amp: 0.07, freq: 5.5, chisel: true },
      prims: [
        { j: 'pelvis', a: [0, 0.98, 0], box: [0.36, 0.2, 0.26], r: 0.06, c: G.dark, surf: STONE },
        // Slab skirt, front and back, hanging from the belt.
        { j: 'pelvis', a: [0, 0.68, 0.24], box: [0.15, 0.3, 0.06], r: 0.03, c: G.light, k: 0.02, surf: STONE },
        { j: 'pelvis', a: [0, 0.68, -0.24], box: [0.2, 0.3, 0.06], r: 0.03, c: G.stone, k: 0.02, surf: STONE },
        { j: 'spine', a: [0, 1.32, 0], box: [0.3, 0.22, 0.22], r: 0.08, c: G.stone, k: 0.03, surf: STONE },
        { j: 'chest', a: [0, 1.7, 0], box: [0.48, 0.28, 0.3], r: 0.12, c: G.stone, k: 0.03, surf: STONE },
        { j: 'chest', a: [0, 1.7, 0.29], r: 0.17, s: [1, 1, 0.45], c: G.light, k: 0.02, surf: STONE },
        { j: 'armL', a: [0.58, 1.9, 0], box: [0.23, 0.18, 0.25], r: 0.1, c: G.light, k: 0.02, surf: STONE, m: true },
        { j: 'armL', a: [0.62, 1.78, 0], b: [0.66, 1.4, 0.02], r: 0.155, r2: 0.13, c: G.stone, k: 0.02, surf: STONE, m: true },
        { j: 'forearmL', a: [0.67, 1.12, 0.05], box: [0.165, 0.23, 0.17], r: 0.06, c: G.stone, k: 0.02, surf: STONE, m: true },
        { j: 'handL', a: [0.68, 0.76, 0.08], box: [0.2, 0.17, 0.21], r: 0.08, c: G.dark, k: 0.02, surf: STONE, m: true },
        { j: 'thighL', a: [0.24, 0.78, 0], box: [0.17, 0.25, 0.18], r: 0.07, c: G.stone, k: 0.02, surf: STONE, m: true },
        { j: 'shinL', a: [0.26, 0.36, 0.01], box: [0.18, 0.22, 0.19], r: 0.06, c: G.light, k: 0.02, surf: STONE, m: true },
        { j: 'footL', a: [0.26, 0.09, 0.08], box: [0.2, 0.09, 0.28], r: 0.04, c: G.dark, k: 0.02, surf: STONE, m: true },
      ],
    },
    {
      cell: 0.043,
      rough: { amp: 0.025, freq: 11, chisel: true },
      prims: [
        { j: 'neck', a: [0, 2.0, 0.0], r: 0.17, c: G.dark, surf: STONE },
        { j: 'head', a: [0, 2.24, 0.04], box: [0.19, 0.23, 0.2], r: 0.12, c: G.light, k: 0.03, surf: STONE },
        // Helm band and crest.
        { j: 'head', a: [0, 2.36, 0.03], box: [0.225, 0.055, 0.235], r: 0.03, c: G.dark, k: 0.015, surf: STONE },
        { j: 'head', a: [0, 2.5, 0.0], box: [0.05, 0.12, 0.18], r: 0.035, c: G.stone, k: 0.03, surf: STONE },
        { j: 'head', a: [0.25, 2.2, 0], box: [0.045, 0.14, 0.08], r: 0.03, c: G.stone, k: 0.02, surf: STONE, m: true },
        // Nose ridge, brow and a stern mouth.
        { j: 'head', a: [0, 2.28, 0.25], b: [0, 2.17, 0.275], r: 0.028, r2: 0.04, c: G.light, k: 0.02, surf: STONE },
        { j: 'head', a: [0.09, 2.255, 0.265], r: 0.045, s: [1.3, 0.7, 1], c: G.dark, k: 0.015, cut: true, m: true },
        { j: 'head', a: [0.08, 2.095, 0.26], b: [-0.08, 2.095, 0.26], r: 0.02, c: G.dark, k: 0.01, cut: true },
      ],
    },
  ],
  balls: [{ j: 'head', at: [0.09, 2.255, 0.225], r: 0.03, s: [1.3, 0.75, 0.7], c: 0xff9a40, surf: [1, 0, 0, 1], m: true }],
  tint(c, x, y, z, _nx, ny, _nz, surf) {
    if (surf[0] > 0.5) return;
    // Moss and lichen where rain settles; darker streaks below.
    const patch = Math.sin(x * 9 + 1) * Math.sin(z * 11 + 2) * 0.5 + 0.5;
    if (ny > 0.35) c.lerp(MOSS, Math.min(0.75, (ny - 0.35) * 1.3) * (0.4 + 0.6 * patch));
    c.multiplyScalar(0.88 + 0.12 * Math.min(1, y / 2));
  },
};

// ---------------------------------------------------------------- frost wraith

const R = { mist: 0x9fc6e0, pale: 0xdff2ff, deep: 0x3f6f98 };
export const WRAITH_JOINTS = [
  'root', 'spine', 'chest', 'head', 'armL', 'forearmL', 'handL', 'armR', 'forearmR', 'handR', 'veil1', 'veil2', 'veil3',
] as const;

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
      cell: 0.05,
      rough: { amp: 0.06, freq: 9 },
      prims: [
        // Cowl with a hollow where a face would be.
        { j: 'head', a: [0, 2.38, 0.02], b: [0, 2.3, 0.04], r: 0.17, r2: 0.185, s: [0.95, 1.1, 1.05], c: R.mist, surf: PLAIN },
        { j: 'head', a: [0, 2.56, -0.08], r: 0.06, c: R.mist, k: 0.12, surf: PLAIN },
        { j: 'head', a: [0, 2.32, 0.2], b: [0, 2.24, 0.2], r: 0.115, r2: 0.09, c: R.deep, k: 0.03, cut: true },
        { j: 'chest', a: [0, 2.06, 0], b: [0, 1.86, 0], r: 0.17, r2: 0.2, s: [1.25, 1, 0.8], c: R.mist, k: 0.12, surf: PLAIN },
        { j: 'chest', a: [0.24, 2.1, 0], b: [0.1, 2.16, 0], r: 0.11, c: R.pale, k: 0.1, surf: PLAIN, m: true },
        { j: 'spine', a: [0, 1.82, 0], b: [0, 1.56, 0], r: 0.18, r2: 0.15, s: [1.1, 1, 0.8], c: R.mist, k: 0.1, surf: PLAIN },
        { j: 'root', a: [0, 1.52, 0], b: [0, 1.28, 0], r: 0.16, r2: 0.2, s: [1.15, 1, 0.9], c: R.mist, k: 0.1, surf: PLAIN },
        { j: 'veil1', a: [0, 1.24, 0], b: [0, 0.88, -0.05], r: 0.22, r2: 0.2, s: [1.15, 1, 0.9], c: R.mist, k: 0.1, surf: PLAIN },
        { j: 'veil2', a: [0, 0.84, -0.05], b: [0, 0.48, -0.12], r: 0.19, r2: 0.12, c: R.mist, k: 0.1, surf: PLAIN },
        { j: 'veil3', a: [0, 0.44, -0.12], b: [0, 0.12, -0.2], r: 0.11, r2: 0.03, c: R.mist, k: 0.08, surf: PLAIN },
        { j: 'armL', a: [0.27, 2.08, 0.02], b: [0.42, 1.7, 0.02], r: 0.085, r2: 0.055, c: R.mist, k: 0.06, surf: PLAIN, m: true },
        // Hanging sleeves.
        { j: 'forearmL', a: [0.42, 1.68, 0.02], b: [0.46, 1.3, 0.11], r: 0.055, r2: 0.09, s: [0.7, 1, 1.2], c: R.pale, k: 0.05, surf: PLAIN, m: true },
        { j: 'handL', a: [0.46, 1.24, 0.12], b: [0.46, 1.16, 0.14], r: 0.05, r2: 0.035, c: R.pale, k: 0.03, surf: PLAIN, m: true },
      ],
      tufts: [
        // Torn strips of cloth and mist.
        { count: 130, length: 0.5, width: 0.055, flow: [0, -1, -0.25], lay: 0.93, where: (_x, y, _z, _ny, j) => (j.startsWith('veil') ? 1 : j.startsWith('forearm') ? 0.6 : j === 'root' || j === 'spine' ? 0.8 : y > 1.9 && j === 'chest' ? 0.5 : j === 'head' ? 0.3 : 0) },
      ],
    },
  ],
  spikes: [
    ...([[0.43, 0.17], [0.46, 0.2], [0.49, 0.17]] as const).map(([x, z]): Spike => ({ j: 'handL', path: [[x, 1.17, z - 0.02], [x + 0.01, 1.04, z + 0.05], [x, 0.88, z + 0.04]], r: 0.02, tip: 0.002, c: R.pale, c2: 0xffffff, sides: 4, surf: [0.35, 0, 0, 0], m: true })),
    { j: 'handL', path: [[0.42, 1.21, 0.18], [0.37, 1.12, 0.24], [0.35, 1.02, 0.24]], r: 0.018, tip: 0.002, c: R.pale, c2: 0xffffff, sides: 4, surf: [0.35, 0, 0, 0], m: true },
    // Crown of rime on the cowl.
    { j: 'head', path: [[0.08, 2.5, 0], [0.13, 2.62, -0.05], [0.15, 2.76, -0.12]], r: 0.03, tip: 0.002, c: R.pale, c2: 0xffffff, sides: 4, surf: [0.3, 0, 0, 0], m: true },
    { j: 'head', path: [[0.14, 2.42, -0.02], [0.23, 2.52, -0.08], [0.28, 2.64, -0.16]], r: 0.026, tip: 0.002, c: R.pale, c2: 0xffffff, sides: 4, surf: [0.3, 0, 0, 0], m: true },
  ],
  balls: [
    { j: 'head', at: [0.052, 2.31, 0.115], r: 0.026, s: [1.35, 0.7, 0.8], c: 0xbff4ff, surf: EYE, m: true },
    { j: 'chest', at: [0, 1.93, 0.02], r: 0.09, s: [0.9, 1.3, 0.8], c: 0x58c8ff, surf: [0.55, 0, 0, 0] },
  ],
  alpha: (_x, y) => Math.min(1, Math.max(0, (y + 0.05) / 1.15)) ** 1.3,
};

// ---------------------------------------------------------------- ice crawler

const C = { shell: 0xa9c8d8, pale: 0xe2f0f6, deep: 0x4f7f9e, joint: 0x6f9db6 };
/** z offset and splay of the four leg pairs. */
const LEGS: readonly { z: number; out: number; fwd: number }[] = [
  { z: 0.2, out: 0.5, fwd: 0.34 },
  { z: 0.08, out: 0.6, fwd: 0.12 },
  { z: -0.05, out: 0.6, fwd: -0.14 },
  { z: -0.17, out: 0.52, fwd: -0.36 },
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
    const knee: V3 = [(0.13 + leg.out * 0.5) * s, 0.52, leg.z + leg.fwd * 0.55];
    const tip: V3 = [(0.13 + leg.out) * s, 0, leg.z + leg.fwd];
    CRAWLER_JOINTS.push(`hip${i}${side}`, `knee${i}${side}`);
    crawlerJoints.push({ name: `hip${i}${side}`, parent: 'body', at: hip }, { name: `knee${i}${side}`, parent: `hip${i}${side}`, at: knee });
    crawlerSpikes.push(
      { j: `hip${i}${side}`, path: [hip, [(hip[0] + knee[0]) / 2, 0.44, (hip[2] + knee[2]) / 2], knee], r: 0.042, tip: 0.034, c: C.joint, c2: C.shell, sides: 5 },
      // Blade-like shins that end in a point.
      { j: `knee${i}${side}`, path: [[knee[0], knee[1] + 0.03, knee[2]], [knee[0] + (tip[0] - knee[0]) * 0.35, 0.36, knee[2] + (tip[2] - knee[2]) * 0.3], tip], r: 0.046, tip: 0.003, c: C.shell, c2: C.pale, sides: 5 },
    );
  });
}

export const crawler: FigureShape = {
  joints: crawlerJoints,
  groups: [
    {
      cell: 0.031,
      rough: { amp: 0.035, freq: 13, chisel: true },
      prims: [
        { j: 'body', a: [0, 0.31, 0.16], b: [0, 0.33, -0.1], r: 0.13, r2: 0.14, s: [1.1, 0.8, 1], c: C.shell, surf: PLAIN },
        { j: 'body', a: [0, 0.4, 0.06], b: [0, 0.41, -0.08], r: 0.05, c: C.pale, k: 0.05, surf: PLAIN },
        { j: 'rear', a: [0, 0.36, -0.24], b: [0, 0.4, -0.42], r: 0.17, r2: 0.11, s: [1.1, 0.85, 1], c: C.shell, k: 0.05, surf: PLAIN },
        { j: 'head', a: [0, 0.31, 0.27], b: [0, 0.295, 0.37], r: 0.095, r2: 0.065, s: [1.2, 0.8, 1], c: C.pale, k: 0.03, surf: PLAIN },
        { j: 'body', a: [0.12, 0.3, 0.1], b: [0.12, 0.3, -0.1], r: 0.05, c: C.deep, k: 0.04, surf: PLAIN, m: true },
      ],
    },
  ],
  spikes: [
    ...crawlerSpikes,
    { j: 'fangL', path: [[0.045, 0.27, 0.4], [0.075, 0.24, 0.49], [0.025, 0.2, 0.55]], r: 0.026, tip: 0.003, c: C.deep, c2: 0xf4fbff, sides: 5, m: true },
    // Icicle spines along the back.
    { j: 'body', path: [[0, 0.42, 0.04], [0, 0.54, -0.02], [0, 0.63, -0.1]], r: 0.04, tip: 0.002, c: C.shell, c2: 0xffffff, sides: 4 },
    { j: 'rear', path: [[0, 0.47, -0.2], [0, 0.62, -0.28], [0, 0.74, -0.4]], r: 0.05, tip: 0.002, c: C.shell, c2: 0xffffff, sides: 4 },
    { j: 'rear', path: [[0, 0.47, -0.36], [0, 0.58, -0.47], [0, 0.65, -0.6]], r: 0.042, tip: 0.002, c: C.shell, c2: 0xffffff, sides: 4 },
    { j: 'rear', path: [[0.09, 0.44, -0.26], [0.16, 0.55, -0.34], [0.2, 0.62, -0.45]], r: 0.036, tip: 0.002, c: C.shell, c2: 0xffffff, sides: 4, m: true },
    { j: 'body', path: [[0.08, 0.4, 0.0], [0.13, 0.49, -0.05], [0.16, 0.55, -0.12]], r: 0.03, tip: 0.002, c: C.shell, c2: 0xffffff, sides: 4, m: true },
  ],
  balls: [
    { j: 'head', at: [0.05, 0.335, 0.41], r: 0.021, c: 0x66e6ff, surf: EYE, m: true },
    { j: 'head', at: [0.085, 0.33, 0.37], r: 0.014, c: 0x66e6ff, surf: EYE, m: true },
    { j: 'head', at: [0.025, 0.36, 0.4], r: 0.012, c: 0x66e6ff, surf: EYE, m: true },
  ],
  tint(c, _x, _y, _z, _nx, ny) {
    if (ny < 0) c.lerp(DEEP, 0.55 * -ny);
  },
};

const GRUBBY = new THREE.Color(0x7d8894);
const MOSS = new THREE.Color(G.moss);
const DEEP = new THREE.Color(C.deep);
