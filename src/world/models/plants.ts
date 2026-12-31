/** Himalayan plants: deodar and blue pine, rhododendron, dead wood, grass and flowers. */
import { Rng } from '../../core/rng';
import { MeshBuilder, type P3 } from './builder';

export interface ConiferShape {
  height: number;
  reach: number;
  whorls: number;
  boughs: number;
  /** How far bough tips hang, as a share of their length. */
  droop: number;
  dark: number;
  light: number;
}

export const DEODAR: ConiferShape = { height: 11, reach: 3.1, whorls: 11, boughs: 7, droop: 0.42, dark: 0x1f3a26, light: 0x4f7350 };
export const PINE: ConiferShape = { height: 13.5, reach: 2.3, whorls: 13, boughs: 6, droop: 0.62, dark: 0x1c3520, light: 0x47683a };

/** Boughs one by one: each a drooping blade with a raised spine. */
export function coniferNear(shape: ConiferShape, seed: number): MeshBuilder {
  const mb = new MeshBuilder();
  const rng = new Rng(seed);
  for (let w = 0; w < shape.whorls; w++) {
    const t = w / (shape.whorls - 1);
    const y = shape.height * (0.17 + 0.76 * Math.pow(t, 0.92));
    const whorlReach = shape.reach * (0.1 + 0.9 * Math.pow(1 - t, 0.85)) * (w === 0 ? 0.82 : 1);
    const count = Math.max(4, Math.round(shape.boughs * (1 - t * 0.45)));
    const turn = rng.range(0, Math.PI * 2);
    // Shadowed underside so the crown is solid from below.
    mb.paint(shape.dark, 0.55);
    for (let k = 0; k < 7; k++) {
      const a0 = (k / 7) * Math.PI * 2;
      const a1 = ((k + 1) / 7) * Math.PI * 2;
      const r = whorlReach * 0.62;
      const yy = y - r * shape.droop * 0.75;
      mb.tri([0, y - 0.05, 0], [Math.sin(a1) * r, yy, Math.cos(a1) * r], [Math.sin(a0) * r, yy, Math.cos(a0) * r]);
    }
    for (let b = 0; b < count; b++) {
      const angle = turn + ((b + rng.range(-0.22, 0.22)) / count) * Math.PI * 2;
      const length = whorlReach * rng.range(0.8, 1.14);
      const sx = Math.sin(angle);
      const sz = Math.cos(angle);
      const drop = shape.droop * rng.range(0.8, 1.2);
      const y0 = y + rng.range(-0.12, 0.12);
      // Spine rises a little, then hangs.
      const spine = (f: number): P3 => [sx * length * f, y0 + length * (0.1 * f - drop * f * f), sz * length * f];
      const width = length * 0.34;
      const edge = (f: number, half: number, side: number): P3 => {
        const s = spine(f);
        return [s[0] + sz * half * side, s[1] - half * 0.55, s[2] - sx * half * side];
      };
      const up: P3 = [sx * 0.45, 0.85, sz * 0.45];
      const left: P3 = [sx * 0.4 + sz * 0.6, 0.6, sz * 0.4 - sx * 0.6];
      const right: P3 = [sx * 0.4 - sz * 0.6, 0.6, sz * 0.4 + sx * 0.6];
      const s0 = spine(0.04);
      const s1 = spine(0.55);
      const s2 = spine(1);
      const shade = rng.range(0.85, 1.12);
      mb.paint(shape.dark, shade);
      mb.tri(s0, s1, edge(0.5, width, 1), up, up, left);
      mb.tri(s0, edge(0.5, width, -1), s1, up, right, up);
      mb.paint(shape.light, shade);
      mb.tri(s1, s2, edge(0.5, width, 1), up, up, left);
      mb.tri(s1, edge(0.5, width, -1), s2, up, right, up);
      // A side spray breaks up the outline.
      mb.paint(shape.light, shade * 0.85);
      const e = edge(0.72, width * 1.35, b % 2 ? 1 : -1);
      if (b % 2) mb.tri(spine(0.38), spine(0.8), e, up, up, left);
      else mb.tri(spine(0.38), e, spine(0.8), up, right, up);
    }
  }
  // Leader shoot.
  mb.paint(shape.light).tube([0, shape.height * 0.9, 0], [0, shape.height * 1.03, 0], 0.22, 0, 5);
  return mb;
}

export function coniferTrunk(shape: ConiferShape): MeshBuilder {
  const mb = new MeshBuilder().paint(0x5a4635);
  mb.tube([0, -0.6, 0], [0, 0.5, 0], 0.42, 0.27, 7);
  mb.tube([0, 0.5, 0], [0.05, shape.height * 0.5, 0.03], 0.27, 0.16, 6);
  mb.tube([0.05, shape.height * 0.5, 0.03], [0, shape.height * 0.93, 0], 0.16, 0.04, 5);
  return mb;
}

/** Zig-zag skirts; `rings` tiers of `points` tips each, trunk included. */
export function coniferFar(shape: ConiferShape, seed: number, rings: number, points: number): MeshBuilder {
  const mb = new MeshBuilder();
  const rng = new Rng(seed);
  mb.paint(0x4a3a2c).tube([0, -0.6, 0], [0, shape.height * 0.35, 0], 0.34, 0.24, 3);
  for (let i = 0; i < rings; i++) {
    const t = i / rings;
    const top = shape.height * (0.17 + 0.86 * (t + 1.35 / rings));
    const bottom = shape.height * (0.17 + 0.76 * t) - 0.4;
    const reach = shape.reach * (0.14 + 0.88 * Math.pow(1 - t, 0.85));
    const turn = rng.range(0, 6);
    const tips = points * 2;
    const rim: P3[] = [];
    for (let k = 0; k < tips; k++) {
      const a = turn + (k / tips) * Math.PI * 2;
      const long = k % 2 === 0;
      const r = reach * (long ? rng.range(0.9, 1.12) : 0.62);
      rim.push([Math.sin(a) * r, bottom + (long ? -reach * shape.droop * 0.3 : reach * 0.12), Math.cos(a) * r]);
    }
    const peak: P3 = [0, Math.min(top, shape.height * 1.02), 0];
    for (let k = 0; k < tips; k++) {
      const p = rim[k];
      const q = rim[(k + 1) % tips];
      const np: P3 = [p[0] / reach, 0.7, p[2] / reach];
      const nq: P3 = [q[0] / reach, 0.7, q[2] / reach];
      mb.paint(k % 3 ? shape.dark : shape.light, k % 3 ? 1.35 : 0.8);
      mb.tri(peak, p, q, [(np[0] + nq[0]) / 2, 0.8, (np[2] + nq[2]) / 2], np, nq);
    }
    if (i === 0 && rings > 3) {
      mb.paint(shape.dark, 0.5);
      for (let k = 0; k < tips; k++) mb.tri([0, bottom + 0.6, 0], rim[(k + 1) % tips], rim[k]);
    }
  }
  return mb;
}

const BLOSSOM = [0xc2314f, 0xd95a78, 0xe88aa0, 0xb82743];

/** Rhododendron: rosettes of leathery leaves around a dark heart, with blossom heads. */
export function rhododendron(seed: number, rosettes: number): MeshBuilder {
  const mb = new MeshBuilder();
  const rng = new Rng(seed);
  mb.paint(0x16240f);
  for (const [x, y, z, r] of [[0, 0.75, 0, 0.85], [0.7, 0.55, 0.25, 0.62], [-0.6, 0.6, -0.35, 0.65]] as const) {
    mb.at(x, y, z, 0, [r, r * 0.85, r]).rock(seed + Math.round(x * 10), 0, 2, 0.2, 1);
  }
  for (let i = 0; i < rosettes; i++) {
    const a = i * 2.39996;
    const v = 0.05 + 0.95 * ((i + 0.5) / rosettes);
    const up = Math.sqrt(v);
    const flat = Math.sqrt(1 - v * 0.92);
    const lobes = 1 + 0.2 * Math.sin(a * 3);
    const px = Math.sin(a) * flat * 1.38 * lobes;
    const pz = Math.cos(a) * flat * 1.1 * lobes;
    const py = 0.3 + up * 1.25;
    const size = rng.range(0.3, 0.44);
    mb.at(px, py, pz, a, size, 0.95 * flat, 0);
    if (i % 3 === 0 && v > 0.2) {
      mb.paint(BLOSSOM[rng.int(0, 3)]);
      for (let k = 0; k < 5; k++) {
        const b0 = (k / 5) * Math.PI * 2;
        const b1 = ((k + 1) / 5) * Math.PI * 2;
        mb.tri([0, 0.55, 0], [Math.sin(b0) * 0.5, 0.14, Math.cos(b0) * 0.5], [Math.sin(b1) * 0.5, 0.14, Math.cos(b1) * 0.5], [0, 1, 0]);
      }
    }
    for (let k = 0; k < 6; k++) {
      const b = (k / 6) * Math.PI * 2 + a;
      const s = Math.sin(b);
      const c = Math.cos(b);
      mb.paint(k % 2 ? 0x3a5a28 : 0x4d7034, rng.range(0.8, 1.1));
      mb.tri([0, 0.1, 0], [s * 1.15, -0.12, c * 1.15], [s * 0.6 + c * 0.24, 0.1, c * 0.6 - s * 0.24], [s * 0.3, 0.9, c * 0.3]);
      mb.tri([0, 0.1, 0], [s * 0.6 - c * 0.24, 0.1, c * 0.6 + s * 0.24], [s * 1.15, -0.12, c * 1.15], [s * 0.3, 0.9, c * 0.3]);
    }
  }
  return mb;
}

/** Fallen trunk with snapped branches. Lies along X, about 5 m long. */
export function fallenLog(seed: number): MeshBuilder {
  const rng = new Rng(seed);
  const mb = new MeshBuilder().paint(0x5d4a39);
  mb.tube([-2.6, 0.22, 0], [0, 0.3, 0.12], 0.36, 0.3, 8);
  mb.tube([0, 0.3, 0.12], [2.7, 0.2, -0.1], 0.3, 0.18, 8, true);
  mb.paint(0x9a8260).tube([-2.6, 0.22, 0], [-2.75, 0.22, 0], 0.36, 0.05, 8);
  mb.paint(0x5d4a39);
  for (let i = 0; i < 6; i++) {
    const x = rng.range(-1.8, 2.3);
    const a = rng.range(-1.3, 1.3);
    mb.tube([x, 0.35, 0], [x + 0.3, 0.45 + Math.cos(a) * 0.7, Math.sin(a) * 0.8], 0.07, 0.015, 4);
  }
  return mb;
}

/** A clump of blades about 40 cm tall; both faces, so it works with any material side. */
export function grassClump(seed: number, blades: number, flower?: number): MeshBuilder {
  const rng = new Rng(seed);
  const mb = new MeshBuilder();
  for (let i = 0; i < blades; i++) {
    const a = rng.range(0, Math.PI * 2);
    const r = rng.range(0.02, 0.3);
    const x = Math.sin(a) * r;
    const z = Math.cos(a) * r;
    const face = rng.range(0, Math.PI);
    const w = rng.range(0.016, 0.03);
    const h = rng.range(0.16, 0.36);
    const lean = rng.range(0.05, 0.2);
    const dx = Math.cos(face) * w;
    const dz = Math.sin(face) * w;
    const tip: P3 = [x + Math.sin(a) * lean, h, z + Math.cos(a) * lean];
    mb.paint([0x6f8a3c, 0x87964a, 0x5b7a34, 0xa09a58][i % 4], rng.range(0.85, 1.1));
    const l: P3 = [x - dx, -0.05, z - dz];
    const q: P3 = [x + dx, -0.05, z + dz];
    const n: P3 = [Math.sin(a) * 0.3, 1, Math.cos(a) * 0.3];
    // Two faces a hair apart: correct from both sides whatever side mode the material uses.
    const ox = -Math.sin(face) * 0.002;
    const oz = Math.cos(face) * 0.002;
    const move = (p: P3, k: number): P3 => [p[0] + ox * k, p[1], p[2] + oz * k];
    mb.tri(move(l, 1), move(q, 1), move(tip, 1), n).tri(move(q, -1), move(l, -1), move(tip, -1), n);
  }
  if (flower !== undefined) {
    for (let i = 0; i < 4; i++) {
      const x = rng.range(-0.26, 0.26);
      const z = rng.range(-0.26, 0.26);
      const y = rng.range(0.22, 0.4);
      mb.paint(flower, rng.range(0.85, 1.15));
      for (let k = 0; k < 5; k++) {
        const b0 = (k / 5) * Math.PI * 2;
        const b1 = ((k + 0.85) / 5) * Math.PI * 2;
        mb.tri([x, y, z], [x + Math.sin(b0) * 0.075, y + 0.03, z + Math.cos(b0) * 0.075], [x + Math.sin(b1) * 0.075, y + 0.03, z + Math.cos(b1) * 0.075], [0, 1, 0]);
      }
    }
  }
  return mb;
}
