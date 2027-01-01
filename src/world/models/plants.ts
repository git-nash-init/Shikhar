/**
 * Himalayan plants. Foliage is built from cards cut out of the plant atlas,
 * bent and shaded so a crown reads as one soft volume: normals lean away from
 * the trunk and up, and the inside is darker than the tips.
 */
import { Rng } from '../../core/rng';
import { cellUv, type Cell } from './atlas';
import { BARK_GAIN, WOOD_GAIN, MeshBuilder, type P2, type P3 } from './builder';

const unit = (x: number, y: number, z: number): P3 => {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
};

interface BoughOptions {
  origin: P3;
  /** Heading around Y and the starting pitch (up is positive). */
  yaw: number;
  pitch: number;
  length: number;
  width: number;
  /** How much the pitch falls (or rises, negative) from base to tip, radians. */
  bend: number;
  /** Fold along the spine, radians: 0 is flat. */
  fold: number;
  segments: number;
  cell: Cell;
  /** Shade at the trunk and at the tip. */
  inner: number;
  outer: number;
  roll?: number;
}

/** One bough: a bent strip, folded along its spine when there are triangles to spare. */
function bough(mb: MeshBuilder, o: BoughOptions): void {
  const sx = Math.sin(o.yaw);
  const sz = Math.cos(o.yaw);
  const roll = o.roll ?? 0;
  const spine: P3[] = [];
  const pitches: number[] = [];
  let [x, y, z] = o.origin;
  const step = o.length / o.segments;
  for (let i = 0; i <= o.segments; i++) {
    const pitch = o.pitch - (o.bend * i) / o.segments;
    spine.push([x, y, z]);
    pitches.push(pitch);
    x += sx * Math.cos(pitch) * step;
    y += Math.sin(pitch) * step;
    z += sz * Math.cos(pitch) * step;
  }
  const position: number[] = [];
  const normal: number[] = [];
  const color: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const across = o.fold > 0 ? [-1, 0, 1] : [-1, 1];
  const n = across.length;
  for (let i = 0; i <= o.segments; i++) {
    const t = i / o.segments;
    const p = spine[i];
    const cp = Math.cos(pitches[i]);
    const sp = Math.sin(pitches[i]);
    for (const k of across) {
      const side = (k * o.width) / 2;
      const down = -Math.abs(side) * Math.sin(o.fold) + side * Math.sin(roll);
      const out = side * Math.cos(o.fold) * Math.cos(roll);
      // Right-hand direction of the heading is (sz, 0, -sx); "down" is the bough's own underside.
      position.push(p[0] + sz * out - sx * sp * down, p[1] + cp * down, p[2] - sx * out - sz * sp * down);
      const v = unit(sx * (0.35 + 0.45 * t) + sz * k * 0.32, 0.72, sz * (0.35 + 0.45 * t) - sx * k * 0.32);
      normal.push(v[0], v[1], v[2]);
      const shade = o.inner + (o.outer - o.inner) * Math.min(1, t * 1.3) * (1 - 0.12 * Math.abs(k));
      color.push(shade, shade, shade);
      uv.push(...cellUv(o.cell, 0.5 + k * 0.5, t));
    }
  }
  for (let i = 0; i < o.segments; i++) {
    for (let k = 0; k + 1 < n; k++) {
      const a = i * n + k;
      index.push(a, a + 1, a + n, a + 1, a + n + 1, a + n);
    }
  }
  mb.mesh(position, normal, index, color, uv);
}

/** Tapered, slightly crooked trunk with a flared foot. Textured from the atlas, or bare for the bark material. */
function trunk(mb: MeshBuilder, height: number, radius: number, sides: number, rings: number, crook: number, seed: number, cell?: Cell, tone = 1): (y: number) => P3 {
  const rng = new Rng(seed);
  const a = rng.range(0, 6.283);
  const b = rng.range(0, 6.283);
  const centre = (y: number): P3 => {
    const t = Math.max(0, y / height);
    return [crook * (Math.sin(t * 2.4 + a) - Math.sin(a)) + 0, y, crook * (Math.sin(t * 3.1 + b) - Math.sin(b))];
  };
  const position: number[] = [];
  const normal: number[] = [];
  const color: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= rings; i++) {
    const t = Math.pow(i / rings, 1.6);
    const y = -0.5 + t * (height + 0.5);
    const c = centre(y);
    const flare = 1 + 0.75 * Math.max(0, 1 - (y + 0.5) / 1.3) ** 2;
    const r = radius * (1 - 0.93 * t) * flare + 0.01;
    for (let k = 0; k <= sides; k++) {
      const w = (k / sides) * 6.2832;
      const root = 1 + (flare - 1) * 0.35 * Math.sin(w * 5 + a);
      position.push(c[0] + Math.sin(w) * r * root, y, c[2] + Math.cos(w) * r * root);
      normal.push(Math.sin(w), 0.08, Math.cos(w));
      const shade = tone * (y < 0.6 ? 0.55 + 0.45 * Math.max(0, y + 0.4) : 1) * (1 - 0.35 * t);
      color.push(shade, shade, shade);
      uv.push(...(cell ? cellUv(cell, 0.15 + 0.7 * Math.abs(((k / sides) * 2) % 2 - 1), 0.05 + 0.9 * Math.abs(((y * 0.55) % 2 + 2) % 2 - 1)) : ([k / sides, y * 0.4] as P2)));
    }
  }
  const n = sides + 1;
  for (let i = 0; i < rings; i++) for (let k = 0; k < sides; k++) {
    const p = i * n + k;
    index.push(p, p + 1, p + n, p + 1, p + n + 1, p + n);
  }
  mb.mesh(position, normal, index, color, uv);
  return centre;
}

/** Snapped dead branches on the shaded lower trunk. */
function stubs(mb: MeshBuilder, rng: Rng, centre: (y: number) => P3, from: number, to: number, count: number, length: number): void {
  for (let i = 0; i < count; i++) {
    const y = rng.range(from, to);
    const a = rng.range(0, 6.283);
    const l = length * rng.range(0.4, 1.2);
    const c = centre(y);
    mb.tube(c, [c[0] + Math.sin(a) * l, y - l * rng.range(-0.05, 0.35), c[2] + Math.cos(a) * l], 0.045, 0.012, 3);
  }
}

export interface ConiferShape {
  height: number;
  reach: number;
  trunk: number;
  cell: Cell;
  far: Cell;
  /** Width of a bough as a share of its length. */
  wide: number;
  /** Crown starts at this share of the height. */
  base: number;
  /** Boughs lie flat in tiers (deodar) or sweep down and curl up (spruce). */
  tiered: boolean;
}

export const SPRUCE: ConiferShape = { height: 15, reach: 3.0, trunk: 0.27, cell: 'spruceBough', far: 'spruceFar', wide: 0.7, base: 0.055, tiered: false };
export const DEODAR: ConiferShape = { height: 13.5, reach: 3.9, trunk: 0.33, cell: 'deodarBough', far: 'deodarFar', wide: 0.92, base: 0.085, tiered: true };

/** Bark parts of a near conifer: trunk and dead wood. */
export function coniferTrunk(shape: ConiferShape, seed: number): MeshBuilder {
  const mb = new MeshBuilder(BARK_GAIN).paint(0xb9a898);
  const centre = trunk(mb, shape.height * 0.98, shape.trunk * 0.86, 8, 7, 0.16, seed, undefined, 0.72);
  mb.paint(0x8f8478);
  stubs(mb, new Rng(seed + 5), centre, 0.7, shape.height * (shape.base + 0.06), 9, shape.reach * 0.32);
  return mb;
}

/** The crown. `count` boughs; fewer and wider ones for the middle distance. */
export function coniferCrown(shape: ConiferShape, seed: number, count: number, segments: number, fold: number, width: number): MeshBuilder {
  const mb = new MeshBuilder();
  const rng = new Rng(seed);
  const { height: H, reach } = shape;
  const crook = new MeshBuilder();
  const centre = trunk(crook, H * 0.98, shape.trunk, 3, 1, 0.16, seed);
  const tiers = Math.max(6, Math.round(count / 5.2));
  for (let i = 0; i < count; i++) {
    let t = (i + rng.range(0.1, 0.9)) / count;
    if (shape.tiered) t = (Math.floor(t * tiers) + rng.range(0.1, 0.45)) / tiers;
    t = Math.pow(Math.min(0.985, t), 0.93);
    const y = H * (shape.base + (0.97 - shape.base) * t);
    const profile = shape.tiered ? Math.pow(1 - t * 0.94, 0.72) : Math.pow(1 - t, 0.8) * 0.97 + 0.05;
    const lower = t < 0.12 ? 0.62 + t * 3.1 : 1;
    const length = reach * profile * lower * rng.range(0.68, 1.16);
    const pitch = shape.tiered ? rng.range(-0.08, 0.2) + t * 0.35 : -0.42 + t * 1.15 + rng.range(-0.12, 0.12);
    const bend = shape.tiered ? rng.range(0.15, 0.45) : -0.35 - 0.2 * (1 - t) + rng.range(-0.12, 0.12) + t * 0.5;
    const tone = rng.range(0.84, 1.12);
    const warm = rng.range(-0.05, 0.05);
    mb.tone(1 + warm, 1, 1 - warm);
    bough(mb, {
      origin: centre(y), yaw: i * 2.39996 + rng.range(-0.3, 0.3), pitch, length, width: Math.max(0.42, length * shape.wide * width), bend, fold: fold * rng.range(0.6, 1.2),
      segments, cell: shape.cell, inner: 0.42 * tone, outer: (0.86 + 0.26 * t) * tone, roll: rng.range(-0.22, 0.22),
    });
  }
  // A dark heart: the whole tree in outline, hiding the trunk behind far boughs.
  mb.append(crossed(shape.far, H * 0.96, reach * 1.6, 3).shaded(count > 40 ? 0.3 : 0.46), 0, 0, 0);
  // The leader: two crossed upright sprays.
  mb.paint(0xffffff);
  const c = centre(H * 0.9);
  for (const yaw of [0.4, 1.97]) {
    bough(mb, { origin: [c[0], H * 0.86, c[2]], yaw, pitch: 1.5, length: H * (shape.tiered ? 0.13 : 0.16), width: H * 0.05, bend: shape.tiered ? 0.55 : 0, fold: 0, segments: shape.tiered ? 2 : 1, cell: shape.cell, inner: 0.9, outer: 1.12 });
  }
  return mb;
}

/** Middle distance: crown and trunk in one part, drawn with the atlas. */
export function coniferMid(shape: ConiferShape, seed: number, count: number): MeshBuilder {
  const mb = coniferCrown(shape, seed, count, 1, shape.tiered ? 0.55 : 0.9, 1.5);
  mb.paint(0xffffff);
  trunk(mb, shape.height * 0.9, shape.trunk, 4, 2, 0.16, seed, 'bark');
  return mb;
}

/** Two crossed pictures of the whole plant. */
export function crossed(cell: Cell, height: number, width: number, planes = 2): MeshBuilder {
  const mb = new MeshBuilder();
  for (let k = 0; k < planes; k++) {
    const a = (k / planes) * Math.PI + 0.3;
    const sx = Math.sin(a);
    const sz = Math.cos(a);
    const w = width / 2;
    const n = (side: number, up: number): P3 => unit(sx * side * 0.7 + sz * 0.12, up, sz * side * 0.7 - sx * 0.12);
    mb.card(
      [[-sx * w, -0.25, -sz * w], [sx * w, -0.25, sz * w], [sx * w, height, sz * w], [-sx * w, height, -sz * w]],
      [n(-1, 0.35), n(1, 0.35), n(1, 0.85), n(-1, 0.85)],
      [cellUv(cell, 0, 0), cellUv(cell, 1, 0), cellUv(cell, 1, 1), cellUv(cell, 0, 1)],
      [0.72, 0.72, 1.12, 1.12],
    );
  }
  return mb;
}

/** Himalayan birch: several pale stems and an open crown. One part, all from the atlas. */
export function birch(seed: number, clusters: number, detail: number): MeshBuilder {
  const mb = new MeshBuilder();
  const rng = new Rng(seed);
  const tips: P3[] = [];
  const limb = (from: P3, yaw: number, pitch: number, length: number, r: number, depth: number): void => {
    const to: P3 = [from[0] + Math.sin(yaw) * Math.cos(pitch) * length, from[1] + Math.sin(pitch) * length, from[2] + Math.cos(yaw) * Math.cos(pitch) * length];
    barkTube(mb, from, to, r, r * 0.62, depth > 1 ? detail : 3, 'birchBark');
    if (depth <= 1) tips.push(to, [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2]);
    if (depth === 0) return;
    const n = depth === 3 ? 3 : 2;
    for (let k = 0; k < n; k++) limb(to, yaw + (k - (n - 1) / 2) * 1.9 + rng.range(-0.5, 0.5), Math.min(1.4, pitch * 0.8 + rng.range(-0.25, 0.3)), length * rng.range(0.62, 0.82), r * 0.6, depth - 1);
  };
  mb.paint(0xffffff);
  limb([0, -0.3, 0], 0.4, 1.42, 2.7, 0.15, detail > 3 ? 3 : 2);
  limb([0.15, -0.3, 0.1], 2.6, 1.12, 2.3, 0.1, 2);
  limb([-0.1, -0.3, 0.05], 4.6, 1.2, 2.5, 0.11, 2);
  let low = 9;
  let high = 0;
  for (const t of tips) {
    low = Math.min(low, t[1]);
    high = Math.max(high, t[1]);
  }
  for (let i = 0; i < clusters; i++) {
    const t = tips[i % tips.length];
    const size = rng.range(1.15, 1.8) * (detail > 3 ? 1 : 1.45);
    const x = t[0] + rng.range(-0.35, 0.35);
    const y = t[1] + rng.range(-0.3, 0.35);
    const z = t[2] + rng.range(-0.35, 0.35);
    const light = 0.62 + 0.5 * ((y - low) / Math.max(1, high - low));
    leafCard(mb, 'leaves', [x, y, z], size, rng, light * rng.range(0.88, 1.1), [0, 2.6, 0]);
  }
  return mb;
}

function barkTube(mb: MeshBuilder, a: P3, b: P3, ra: number, rb: number, sides: number, cell: Cell): void {
  const axis = unit(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const u = Math.abs(axis[1]) > 0.9 ? unit(1, 0, 0) : unit(axis[2], 0, -axis[0]);
  const v: P3 = [axis[1] * u[2] - axis[2] * u[1], axis[2] * u[0] - axis[0] * u[2], axis[0] * u[1] - axis[1] * u[0]];
  const position: number[] = [];
  const normal: number[] = [];
  const color: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  for (let k = 0; k <= sides; k++) {
    const w = (k / sides) * 6.2832;
    const n: P3 = [u[0] * Math.cos(w) + v[0] * Math.sin(w), u[1] * Math.cos(w) + v[1] * Math.sin(w), u[2] * Math.cos(w) + v[2] * Math.sin(w)];
    for (const [o, r, t] of [[a, ra, 0], [b, rb, 1]] as const) {
      position.push(o[0] + n[0] * r, o[1] + n[1] * r, o[2] + n[2] * r);
      normal.push(...n);
      const shade = 0.82 + 0.18 * t;
      color.push(shade, shade, shade);
      uv.push(...cellUv(cell, 0.15 + 0.7 * Math.abs(((k / sides) * 2) % 2 - 1), 0.05 + 0.9 * t));
    }
  }
  for (let k = 0; k < sides; k++) index.push(k * 2, k * 2 + 1, k * 2 + 2, k * 2 + 2, k * 2 + 1, k * 2 + 3);
  mb.mesh(position, normal, index, color, uv);
}

/** A freely turned square of leaves; normals point away from `heart` and up. */
function leafCard(mb: MeshBuilder, cell: Cell, at: P3, size: number, rng: Rng, shade: number, heart: P3, face?: P3): void {
  // With `face` the card looks that way (rosettes); otherwise it stands at any angle.
  const f = face ?? unit(rng.range(-1, 1), rng.range(-0.5, 0.7), rng.range(-1, 1));
  const spin = rng.range(0, 6.283);
  const side = Math.abs(f[1]) > 0.95 ? unit(1, 0, 0) : unit(f[2], 0, -f[0]);
  const up: P3 = [f[1] * side[2] - f[2] * side[1], f[2] * side[0] - f[0] * side[2], f[0] * side[1] - f[1] * side[0]];
  const cos = (Math.cos(spin) * size) / 2;
  const sin = (Math.sin(spin) * size) / 2;
  const a: P3 = [side[0] * cos + up[0] * sin, side[1] * cos + up[1] * sin, side[2] * cos + up[2] * sin];
  const b: P3 = [up[0] * cos - side[0] * sin, up[1] * cos - side[1] * sin, up[2] * cos - side[2] * sin];
  const corner = (i: number, j: number): P3 => [at[0] + a[0] * i + b[0] * j, at[1] + a[1] * i + b[1] * j, at[2] + a[2] * i + b[2] * j];
  const p = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)] as const;
  const n = p.map((q) => unit(q[0] - heart[0], Math.max(0.1, q[1] - heart[1]) + 0.5, q[2] - heart[2])) as unknown as readonly [P3, P3, P3, P3];
  mb.card(p, n, [cellUv(cell, 0, 0), cellUv(cell, 1, 0), cellUv(cell, 1, 1), cellUv(cell, 0, 1)], [shade, shade, shade, shade]);
}

/** Rhododendron: rosettes of leathery leaves over crooked stems, some carrying a truss of flowers. */
export function rhododendron(seed: number, rosettes: number, size: number): MeshBuilder {
  const mb = new MeshBuilder();
  const rng = new Rng(seed);
  mb.paint(0xffffff);
  const dome = (i: number, k: number): P3 => {
    const a = i * 2.39996;
    const v = (i + 0.5) / rosettes;
    const flat = Math.sqrt(1 - v * v * 0.96);
    const lobes = 1 + 0.22 * Math.sin(a * 3 + seed) + 0.1 * Math.sin(a * 7);
    return [Math.sin(a) * flat * 1.32 * lobes * k, 0.12 + v * 1.55 * k * (0.9 + 0.2 * Math.sin(a * 2)), Math.cos(a) * flat * 1.12 * lobes * k];
  };
  if (rosettes > 30) for (let i = 0; i < 6; i++) {
    const t = dome(i * 7 + 3, 0.78);
    barkTube(mb, [rng.range(-0.12, 0.12), -0.15, rng.range(-0.12, 0.12)], t, 0.05, 0.02, 3, 'bark');
  }
  // A darker inner layer closes the gaps.
  const inner = Math.round(rosettes * 0.45);
  for (let i = 0; i < inner; i++) {
    const at = dome(Math.floor((i / inner) * rosettes), 0.72);
    leafCard(mb, 'rosette', at, size * 1.5, rng, 0.36, [0, 0.2, 0], unit(at[0], at[1] * 0.6, at[2]));
  }
  for (let i = 0; i < rosettes; i++) {
    const at = dome(i, rng.range(0.92, 1.06));
    const lit = 0.62 + 0.45 * (at[1] / 1.7);
    const face = unit(at[0] + rng.range(-0.4, 0.4), at[1] * 0.7 + 0.35, at[2] + rng.range(-0.4, 0.4));
    leafCard(mb, 'rosette', at, size * rng.range(0.85, 1.2), rng, lit * rng.range(0.85, 1.12), [0, 0.2, 0], face);
    if (i % 3 === 1 && at[1] > 0.45) leafCard(mb, 'blossom', [at[0] * 1.05, at[1] * 1.05 + 0.04, at[2] * 1.05], size * rng.range(0.5, 0.68), rng, rng.range(0.9, 1.1), [0, 0.2, 0], face);
  }
  return mb;
}

/** Juniper scrub: sprays fanning low from one root. */
export function juniper(seed: number, sprays: number): MeshBuilder {
  const mb = new MeshBuilder();
  const rng = new Rng(seed);
  for (let i = 0; i < sprays; i++) {
    const t = i / sprays;
    const pitch = 0.15 + 1.05 * t + rng.range(-0.15, 0.15);
    const length = (1.5 - 0.55 * t) * rng.range(0.7, 1.15);
    const tone = rng.range(0.8, 1.1);
    mb.tone(0.94, 1, 1.02);
    bough(mb, { origin: [rng.range(-0.15, 0.15), 0.02, rng.range(-0.15, 0.15)], yaw: i * 2.39996, pitch, length, width: length * 0.66, bend: rng.range(0.1, 0.6), fold: sprays > 14 ? 0.35 : 0, segments: 2, cell: 'spruceBough', inner: 0.4 * tone, outer: (0.85 + 0.25 * t) * tone, roll: rng.range(-0.4, 0.4) });
  }
  return mb;
}

/** Standing dead tree: weathered trunk, snapped top, bare limbs. */
export function snag(seed: number): MeshBuilder {
  const mb = new MeshBuilder(WOOD_GAIN).paint(0xc9bfb2);
  const rng = new Rng(seed);
  const centre = trunk(mb, 7.5, 0.26, 7, 6, 0.3, seed);
  for (let i = 0; i < 16; i++) {
    const y = rng.range(1.6, 7);
    const a = i * 2.4;
    const l = rng.range(0.4, 1.5) * (1.15 - y / 9);
    const c = centre(y);
    const mid: P3 = [c[0] + Math.sin(a) * l * 0.6, y + rng.range(-0.1, 0.15), c[2] + Math.cos(a) * l * 0.6];
    mb.tube(c, mid, 0.055, 0.032, 4).tube(mid, [c[0] + Math.sin(a + 0.3) * l, y - rng.range(0.05, 0.5), c[2] + Math.cos(a + 0.3) * l], 0.032, 0.008, 3);
  }
  return mb;
}

/** Splintered end grain: a ring of uneven spikes around pale wood. Axis along +X or -X (`dir`). */
function brokenEnd(mb: MeshBuilder, rng: Rng, x: number, y: number, z: number, r: number, dir: number, bark: number, wood: number): void {
  const n = 11;
  const rim: P3[] = [];
  const spikes: P3[] = [];
  for (let k = 0; k < n; k++) {
    const a = (k / n) * 6.283;
    rim.push([x, y + Math.cos(a) * r, z + Math.sin(a) * r * dir]);
    spikes.push([x + dir * rng.range(-0.1, 0.32), y + Math.cos(a) * r * 0.86, z + Math.sin(a) * r * 0.86 * dir]);
  }
  const heart: P3 = [x + dir * rng.range(-0.06, 0.08), y, z];
  for (let k = 0; k < n; k++) {
    const j = (k + 1) % n;
    mb.paint(bark, 0.9).tri(rim[k], rim[j], spikes[k]).tri(rim[j], spikes[j], spikes[k]);
    mb.paint(wood, k % 2 ? 1 : 0.8).tri(spikes[k], spikes[j], heart);
  }
}

/** Fallen trunk about 5 m long along X: bent, hollow-ended, with snapped limbs and moss on top. */
export function fallenLog(seed: number, sides: number): MeshBuilder {
  const rng = new Rng(seed);
  const mb = new MeshBuilder();
  const rings = sides > 7 ? 9 : 4;
  const position: number[] = [];
  const normal: number[] = [];
  const color: number[] = [];
  const index: number[] = [];
  const at = (t: number): [number, number, number, number] => [-2.55 + 5.1 * t, 0.2 + 0.1 * Math.sin(t * 3 + 0.4), 0.16 * Math.sin(t * 4), 0.35 - 0.13 * t];
  for (let i = 0; i <= rings; i++) {
    const [x, y, z, r] = at(i / rings);
    for (let k = 0; k <= sides; k++) {
      const a = (k / sides) * 6.2832;
      const bump = 1 + 0.07 * Math.sin(a * 3 + i * 1.7) + 0.04 * Math.sin(a * 7 + i);
      position.push(x, y + Math.cos(a) * r * bump, z + Math.sin(a) * r * bump);
      normal.push(-0.02, Math.cos(a), Math.sin(a));
      // Moss gathers on the upper side.
      const moss = Math.max(0, Math.cos(a) - 0.35) * (0.6 + 0.4 * Math.sin(i * 2.3));
      const dark = 0.62 + 0.38 * Math.max(0, Math.cos(a) * 0.5 + 0.5);
      color.push(dark * (1 - moss * 0.45), dark * (1 + moss * 0.35), dark * (1 - moss * 0.6));
    }
  }
  const n = sides + 1;
  for (let i = 0; i < rings; i++) for (let k = 0; k < sides; k++) {
    const p = i * n + k;
    index.push(p, p + 1, p + n, p + 1, p + n + 1, p + n);
  }
  mb.paint(0xb5a08a).mesh(position, normal, index, color);
  const a = at(0);
  const b = at(1);
  brokenEnd(mb, rng, a[0], a[1], a[2], a[3], -1, 0x9b8772, 0xf2d7a8);
  brokenEnd(mb, rng, b[0], b[1], b[2], b[3], 1, 0x9b8772, 0xf2d7a8);
  mb.paint(0xa08c78);
  for (let i = 0; i < (sides > 7 ? 8 : 4); i++) {
    const [x, y, z, r] = at(rng.range(0.15, 0.95));
    const w = rng.range(-1.5, 1.5);
    const l = rng.range(0.25, 0.95);
    mb.tube([x, y + Math.cos(w) * r * 0.7, z + Math.sin(w) * r * 0.7], [x + 0.35 * l, y + Math.cos(w) * (r + l), z + Math.sin(w) * (r + l)], 0.065, 0.016, 4);
  }
  return mb;
}

/** What the axe or the wind left: a low stump with roots and a splintered top. */
export function stump(seed: number): MeshBuilder {
  const rng = new Rng(seed);
  const mb = new MeshBuilder(BARK_GAIN).paint(0xa8937e);
  const sides = 11;
  const top: P3[] = [];
  const mid: P3[] = [];
  const foot: P3[] = [];
  const n: P3[] = [];
  for (let k = 0; k < sides; k++) {
    const a = (k / sides) * 6.2832;
    const root = 1 + 0.5 * Math.max(0, Math.sin(a * 5)) ** 2;
    top.push([Math.sin(a) * 0.3, 0.5 + rng.range(-0.06, 0.26), Math.cos(a) * 0.3]);
    mid.push([Math.sin(a) * 0.35, 0.22, Math.cos(a) * 0.35]);
    foot.push([Math.sin(a) * 0.55 * root, -0.12, Math.cos(a) * 0.55 * root]);
    n.push(unit(Math.sin(a), 0.25, Math.cos(a)));
  }
  for (let k = 0; k < sides; k++) {
    const j = (k + 1) % sides;
    mb.paint(0xa8937e).tri(mid[k], mid[j], top[j], n[k], n[j], n[j]).tri(mid[k], top[j], top[k], n[k], n[j], n[k]);
    mb.paint(0x7d6b5a).tri(foot[k], foot[j], mid[j], n[k], n[j], n[j]).tri(foot[k], mid[j], mid[k], n[k], n[j], n[k]);
    mb.paint(0xe6cb9c, k % 2 ? 1 : 0.8).tri(top[k], top[j], [0.02, 0.46, 0]);
  }
  for (let i = 0; i < 5; i++) {
    const a = i * 1.257 + 0.3;
    mb.paint(0x86735f).tube([Math.sin(a) * 0.4, 0.06, Math.cos(a) * 0.4], [Math.sin(a + 0.2) * rng.range(0.9, 1.3), -0.1, Math.cos(a + 0.2) * rng.range(0.9, 1.3)], 0.09, 0.03, 5);
  }
  return mb;
}

/** Height, left and right edge of what is painted in the cells of grasses and flowers. */
const TUFT_OUTLINE = [[0, 0.12, 0.86], [0.4, -0.02, 1.02], [0.95, 0.16, 0.88]] as const;

/** Ground cover: `planes` crossed cards leaning out from the middle, one metre wide and tall, showing a whole picture. */
export function tuft(planes: number, lean = 0.2): MeshBuilder {
  const height = 1;
  const width = 1;
  const mb = new MeshBuilder();
  for (let k = 0; k < planes; k++) {
    const a = (k / planes) * Math.PI + 0.2;
    const sx = (Math.sin(a) * width) / 2;
    const sz = (Math.cos(a) * width) / 2;
    const ox = Math.cos(a) * width * 0.1 * (k % 2 ? 1 : -1);
    const oz = -Math.sin(a) * width * 0.1 * (k % 2 ? 1 : -1);
    const lx = ox * (1 + lean * 12);
    const lz = oz * (1 + lean * 12);
    const up: P3 = unit(ox * 0.8, 1, oz * 0.8);
    // The pictures leave the corners of their cell empty: a card cut to them costs a fifth less to fill.
    const at = (across: number, v: number): P3 => {
      const e = across * 2 - 1;
      return [ox + (lx - ox) * v + sx * e, -0.04 + (height + 0.04) * v, oz + (lz - oz) * v + sz * e];
    };
    // Dark where the blades crowd together at the root, so a clump sits in the ground.
    const shade = (v: number) => 0.55 + 0.51 * v;
    for (let b = 0; b + 1 < TUFT_OUTLINE.length; b++) {
      const [v0, l0, r0] = TUFT_OUTLINE[b];
      const [v1, l1, r1] = TUFT_OUTLINE[b + 1];
      mb.card(
        [at(l0, v0), at(r0, v0), at(r1, v1), at(l1, v1)],
        [up, up, up, up],
        [[Math.max(0, l0), v0], [Math.min(1, r0), v0], [Math.min(1, r1), v1], [Math.max(0, l1), v1]],
        [shade(v0), shade(v0), shade(v1), shade(v1)],
      );
    }
  }
  return mb;
}

/** Ferns: fronds arching out of a crown. */
export function fernClump(seed: number, fronds: number): MeshBuilder {
  const mb = new MeshBuilder();
  const rng = new Rng(seed);
  mb.paint(0xffffff);
  for (let i = 0; i < fronds; i++) {
    bough(mb, { origin: [0, -0.02, 0], yaw: i * 2.39996 + rng.range(-0.2, 0.2), pitch: rng.range(0.75, 1.2), length: rng.range(0.6, 0.95), width: 0.34, bend: rng.range(0.9, 1.5), fold: 0, segments: 2, cell: 'fern', inner: 0.6, outer: 1.08 });
  }
  return mb;
}

/** Fallen twigs and cones lying on the forest floor. */
export function litter(seed: number): MeshBuilder {
  const mb = new MeshBuilder();
  const rng = new Rng(seed);
  mb.paint(0xffffff);
  for (let i = 0; i < 3; i++) {
    const a = rng.range(0, 6.283);
    const s = rng.range(0.4, 0.7);
    const x = rng.range(-0.3, 0.3);
    const z = rng.range(-0.3, 0.3);
    const c = Math.cos(a) * s;
    const n = Math.sin(a) * s;
    const up: P3 = [0, 1, 0];
    mb.card([[x - c - n, 0.03, z + n - c], [x + c - n, 0.035, z - n - c], [x + c + n, 0.05, z - n + c], [x - c + n, 0.04, z + n + c]], [up, up, up, up], [cellUv('twigs', 0, 0), cellUv('twigs', 1, 0), cellUv('twigs', 1, 1), cellUv('twigs', 0, 1)], [0.8, 0.8, 0.95, 0.95]);
  }
  return mb;
}
