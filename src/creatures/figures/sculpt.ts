/**
 * Turns a list of rounded "muscle" shapes attached to joints into one smooth,
 * skinned mesh. Shapes are blended as a distance field and meshed with surface
 * nets, so limbs flow into the body; fur tufts, claws, horns and teeth are then
 * added as hard geometry. Pure arrays, no WebGL.
 */
import * as THREE from 'three';
import { Rng } from '../../core/rng';

export type V3 = readonly [number, number, number];
/** glow (eyes), hair length (1 = 20 cm), rosettes (leopard; 2 = ice), stone (guardian). */
export type Surf = readonly [number, number, number, number];

export interface JointDef {
  name: string;
  parent: string | null;
  at: V3;
}

export interface Prim {
  j: string;
  a: V3;
  /** Omitted: a single ball. */
  b?: V3;
  r: number;
  r2?: number;
  c: number;
  /** Cross-section scale. */
  s?: V3;
  /** Rounded box half-size around `a` instead of a capsule. */
  box?: V3;
  /** Blend radius with everything before it. */
  k?: number;
  /** Carves instead of adding. */
  cut?: boolean;
  surf?: Surf;
  /** Also create the mirrored copy; joint names ending in L become R. */
  m?: boolean;
}

export interface Spike {
  j: string;
  /** Path of the centre line from base to tip. */
  path: readonly V3[];
  r: number;
  /** Radius at the tip. */
  tip?: number;
  c: number;
  c2?: number;
  /** Starts narrow instead of cut off: for pieces whose base stands free. */
  bud?: boolean;
  /** Cross-section flattening along X. */
  flat?: number;
  sides?: number;
  surf?: Surf;
  m?: boolean;
  /** Left out of the simpler builds (low tier and distant bodies). */
  fine?: boolean;
}

export interface Ball {
  j: string;
  at: V3;
  r: number;
  s?: V3;
  c: number;
  surf?: Surf;
  m?: boolean;
  fine?: boolean;
}

/** An eyeball: dark pupil, coloured iris, dark rim, looking along `dir`. */
export interface Eye {
  j: string;
  at: V3;
  r: number;
  dir: V3;
  iris: number;
  /** Colour of the upper lid, which hangs lower towards the nose. */
  lid: number;
  /** Burns by day too (monsters). */
  burns?: boolean;
  /** Pupil size, 0..1 of the visible ball. */
  pupil?: number;
  m?: boolean;
}

/** A hanging strip of cloth: joints and places along its middle line. */
export interface Ribbon {
  path: readonly { j: string; at: V3 }[];
  width: number;
  /** Width at the end, as a share of `width`. */
  taper?: number;
  /** Direction of the strip's width. */
  side: V3;
  c: number;
  c2?: number;
  /** How torn it is at the start and at the end, 0..1. */
  worn?: readonly [number, number];
  /** Depth of the fold down its middle. */
  fold?: number;
}

export interface Tufts {
  count: number;
  length: number;
  width: number;
  /** Direction the hair is combed. */
  flow: V3;
  /** 0 = stands off along the surface, 1 = lies along `flow`. */
  lay: number;
  /** Relative hair length at a surface point; 0 = none. */
  where: (x: number, y: number, z: number, ny: number, joint: string) => number;
  tint?: number;
}

export interface SculptGroup {
  cell: number;
  prims: Prim[];
  tufts?: Tufts[];
  /** Displaces the surface along its normal. */
  rough?: { amp: number; freq: number; chisel?: boolean };
}

export interface FigureShape {
  joints: JointDef[];
  groups: SculptGroup[];
  spikes?: Spike[];
  balls?: Ball[];
  eyes?: Eye[];
  ribbons?: Ribbon[];
  /** Final colour adjustment: receives the base colour in place. */
  tint?: (color: THREE.Color, x: number, y: number, z: number, nx: number, ny: number, nz: number, surf: Surf) => void;
  /** Per-vertex opacity; only for transparent figures. */
  alpha?: (x: number, y: number, z: number) => number;
}

export interface FigureData {
  joints: JointDef[];
  position: Float32Array;
  normal: Float32Array;
  color: Float32Array;
  colorSize: 3 | 4;
  surf: Float32Array;
  skinIndex: Uint8Array;
  skinWeight: Float32Array;
  index: Uint32Array;
}

const flipName = (name: string) => (name.endsWith('L') ? `${name.slice(0, -1)}R` : name);
const flip = (v: V3): V3 => [-v[0], v[1], v[2]];

const FUR: Surf = [0, 0.25, 0, 0];

export function smoothNoise(x: number, y: number, z: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const fx = x - xi;
  const fy = y - yi;
  const fz = z - zi;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const w = fz * fz * (3 - 2 * fz);
  const h = (a: number, b: number, c: number) => {
    let n = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(c, 1274126177);
    n = Math.imul(n ^ (n >>> 13), 1103515245);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  const mix = (a: number, b: number, t: number) => a + (b - a) * t;
  return mix(
    mix(mix(h(xi, yi, zi), h(xi + 1, yi, zi), u), mix(h(xi, yi + 1, zi), h(xi + 1, yi + 1, zi), u), v),
    mix(mix(h(xi, yi, zi + 1), h(xi + 1, yi, zi + 1), u), mix(h(xi, yi + 1, zi + 1), h(xi + 1, yi + 1, zi + 1), u), v),
    w,
  );
}

interface Solid {
  joint: number;
  ax: number; ay: number; az: number;
  bx: number; by: number; bz: number;
  r: number; r2: number;
  sx: number; sy: number; sz: number;
  smin: number;
  box: V3 | null;
  k: number;
  cut: boolean;
  color: THREE.Color;
  surf: Surf;
}

function distanceTo(p: Solid, x: number, y: number, z: number): number {
  if (p.box) {
    const qx = Math.abs(x - p.ax) - p.box[0] + p.r;
    const qy = Math.abs(y - p.ay) - p.box[1] + p.r;
    const qz = Math.abs(z - p.az) - p.box[2] + p.r;
    const ox = Math.max(qx, 0);
    const oy = Math.max(qy, 0);
    const oz = Math.max(qz, 0);
    return Math.sqrt(ox * ox + oy * oy + oz * oz) + Math.min(Math.max(qx, qy, qz), 0) - p.r;
  }
  const px = (x - p.ax) / p.sx;
  const py = (y - p.ay) / p.sy;
  const pz = (z - p.az) / p.sz;
  const len2 = p.bx * p.bx + p.by * p.by + p.bz * p.bz;
  const t = len2 > 0 ? Math.min(1, Math.max(0, (px * p.bx + py * p.by + pz * p.bz) / len2)) : 0;
  const dx = px - p.bx * t;
  const dy = py - p.by * t;
  const dz = pz - p.bz * t;
  return (Math.sqrt(dx * dx + dy * dy + dz * dz) - (p.r + (p.r2 - p.r) * t)) * p.smin;
}

class Buffers {
  position: number[] = [];
  normal: number[] = [];
  color: number[] = [];
  surf: number[] = [];
  skinIndex: number[] = [];
  skinWeight: number[] = [];
  index: number[] = [];
  get count(): number {
    return this.position.length / 3;
  }
  push(x: number, y: number, z: number, nx: number, ny: number, nz: number, c: THREE.Color, s: Surf, joint: number): number {
    this.position.push(x, y, z);
    this.normal.push(nx, ny, nz);
    this.color.push(c.r, c.g, c.b);
    this.surf.push(s[0], s[1], s[2], s[3]);
    this.skinIndex.push(joint, 0, 0, 0);
    this.skinWeight.push(1, 0, 0, 0);
    return this.count - 1;
  }
}

/** `detail` multiplies the mesh cell size; `hair` scales the number of tufts. */
/** From this cell size on, eyes and balls are simplified as well. */
const COARSE = 2.2;

export function buildFigure(shape: FigureShape, detail: number, seed: number, hair = 1): FigureData {
  const jointIndex = new Map(shape.joints.map((joint, i) => [joint.name, i]));
  // Slot 0 of the skeleton carries effect values, so real joints start at 1.
  const joint = (name: string) => {
    const i = jointIndex.get(name);
    if (i === undefined) throw new Error(`Unknown joint ${name}`);
    return i + 1;
  };
  const out = new Buffers();
  const rng = new Rng(seed);
  for (const group of shape.groups) buildGroup(out, group, shape, joint, detail, hair, rng.fork('group'));
  const plain = detail >= 1.5;
  const coarse = detail >= COARSE;
  for (const spike of shape.spikes ?? []) {
    if (plain && spike.fine) continue;
    addSpike(out, spike, joint(spike.j), spike.path);
    if (spike.m) addSpike(out, spike, joint(flipName(spike.j)), spike.path.map(flip));
  }
  for (const ball of shape.balls ?? []) {
    if (plain && ball.fine) continue;
    addBall(out, ball, joint(ball.j), ball.at, coarse);
    if (ball.m) addBall(out, ball, joint(flipName(ball.j)), flip(ball.at), coarse);
  }
  for (const eye of shape.eyes ?? []) {
    addEye(out, eye, joint(eye.j), eye.at, eye.dir, coarse);
    if (eye.m) addEye(out, eye, joint(flipName(eye.j)), flip(eye.at), flip(eye.dir), coarse);
  }
  for (const ribbon of shape.ribbons ?? []) addRibbon(out, ribbon, ribbon.path.map((p) => joint(p.j)));

  const count = out.count;
  let color: Float32Array;
  if (shape.alpha) {
    color = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      color[i * 4] = out.color[i * 3];
      color[i * 4 + 1] = out.color[i * 3 + 1];
      color[i * 4 + 2] = out.color[i * 3 + 2];
      color[i * 4 + 3] = shape.alpha(out.position[i * 3], out.position[i * 3 + 1], out.position[i * 3 + 2]);
    }
  } else color = new Float32Array(out.color);
  return {
    joints: shape.joints,
    position: new Float32Array(out.position),
    normal: new Float32Array(out.normal),
    color,
    colorSize: shape.alpha ? 4 : 3,
    surf: new Float32Array(out.surf),
    skinIndex: new Uint8Array(out.skinIndex),
    skinWeight: new Float32Array(out.skinWeight),
    index: new Uint32Array(out.index),
  };
}

function buildGroup(out: Buffers, group: SculptGroup, shape: FigureShape, joint: (name: string) => number, detail: number, hair: number, rng: Rng): void {
  const cell = group.cell * detail;
  const solids: Solid[] = [];
  const add = (p: Prim, j: number, a: V3, b: V3) => {
    const s = p.s ?? [1, 1, 1];
    solids.push({
      joint: j,
      ax: a[0], ay: a[1], az: a[2],
      bx: (b[0] - a[0]) / s[0], by: (b[1] - a[1]) / s[1], bz: (b[2] - a[2]) / s[2],
      r: p.r, r2: p.r2 ?? p.r,
      sx: s[0], sy: s[1], sz: s[2], smin: Math.min(s[0], s[1], s[2]),
      box: p.box ?? null,
      k: p.k ?? 0.06,
      cut: p.cut === true,
      color: new THREE.Color(p.c),
      surf: p.surf ?? FUR,
    });
  };
  for (const p of group.prims) {
    add(p, joint(p.j), p.a, p.b ?? p.a);
    if (p.m) add(p, joint(flipName(p.j)), flip(p.a), flip(p.b ?? p.a));
  }

  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const p of solids) {
    if (p.cut) continue;
    const r = Math.max(p.r, p.r2);
    const ext = p.box ?? [r * p.sx, r * p.sy, r * p.sz];
    const a = [p.ax, p.ay, p.az];
    const b = [p.ax + p.bx * p.sx, p.ay + p.by * p.sy, p.az + p.bz * p.sz];
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], a[i] - ext[i], b[i] - ext[i]);
      max[i] = Math.max(max[i], a[i] + ext[i], b[i] + ext[i]);
    }
  }
  const pad = cell * 2;
  // Centred on x = 0 so the two halves of a body mesh alike.
  const half = Math.max(-min[0], max[0]) + pad;
  const nx = Math.ceil((half * 2) / cell / 4) * 4 + 1;
  const ny = Math.ceil((max[1] - min[1] + pad * 2) / cell / 4) * 4 + 1;
  const nz = Math.ceil((max[2] - min[2] + pad * 2) / cell / 4) * 4 + 1;
  const ox = -((nx - 1) * cell) / 2;
  const oy = min[1] - pad;
  const oz = min[2] - pad;

  const field = new Float32Array(nx * ny * nz).fill(1);
  const near: Solid[] = [];
  let maxK = 0;
  for (const p of solids) maxK = Math.max(maxK, p.k);
  const evaluate = (list: readonly Solid[], x: number, y: number, z: number) => {
    let d = 1e3;
    for (const p of list) {
      const e = distanceTo(p, x, y, z);
      if (p.cut) {
        const h = Math.max(p.k - Math.abs(d + e), 0) / p.k;
        d = Math.max(d, -e) + (h * h * p.k) / 4;
      } else {
        const h = Math.max(p.k - Math.abs(d - e), 0) / p.k;
        d = Math.min(d, e) - (h * h * p.k) / 4;
      }
    }
    return d;
  };
  // Blocks of 4 cells: skip empty space, and only consider the shapes that can matter inside.
  const reach = cell * 3.6;
  for (let bz = 0; bz < nz; bz += 4) {
    for (let by = 0; by < ny; by += 4) {
      for (let bx = 0; bx < nx; bx += 4) {
        const cx = ox + (bx + 1.5) * cell;
        const cy = oy + (by + 1.5) * cell;
        const cz = oz + (bz + 1.5) * cell;
        near.length = 0;
        let closest = 1e3;
        for (const p of solids) if (!p.cut) closest = Math.min(closest, distanceTo(p, cx, cy, cz));
        if (closest > reach + maxK) continue;
        for (const p of solids) if (distanceTo(p, cx, cy, cz) < closest + reach * 2 + maxK) near.push(p);
        for (let z = bz; z < Math.min(nz, bz + 4); z++) {
          for (let y = by; y < Math.min(ny, by + 4); y++) {
            for (let x = bx; x < Math.min(nx, bx + 4); x++) {
              field[x + nx * (y + ny * z)] = evaluate(near, ox + x * cell, oy + y * cell, oz + z * cell);
            }
          }
        }
      }
    }
  }

  // Surface nets.
  const vertexAt = new Int32Array(nx * ny * nz).fill(-1);
  const base = out.count;
  const points: number[] = [];
  const corner = new Float32Array(8);
  for (let z = 0; z < nz - 1; z++) {
    for (let y = 0; y < ny - 1; y++) {
      for (let x = 0; x < nx - 1; x++) {
        let inside = 0;
        for (let i = 0; i < 8; i++) {
          corner[i] = field[x + (i & 1) + nx * (y + ((i >> 1) & 1) + ny * (z + ((i >> 2) & 1)))];
          if (corner[i] < 0) inside++;
        }
        if (inside === 0 || inside === 8) continue;
        let sx = 0;
        let sy = 0;
        let sz = 0;
        let n = 0;
        for (let i = 0; i < 8; i++) {
          for (let axis = 0; axis < 3; axis++) {
            const bit = 1 << axis;
            if (i & bit) continue;
            const a = corner[i];
            const b = corner[i | bit];
            if (a < 0 === b < 0) continue;
            const t = a / (a - b);
            sx += (i & 1) + (axis === 0 ? t : 0);
            sy += ((i >> 1) & 1) + (axis === 1 ? t : 0);
            sz += ((i >> 2) & 1) + (axis === 2 ? t : 0);
            n++;
          }
        }
        vertexAt[x + nx * (y + ny * z)] = points.length / 3;
        points.push(ox + (x + sx / n) * cell, oy + (y + sy / n) * cell, oz + (z + sz / n) * cell);
      }
    }
  }
  const quads: number[] = [];
  const quad = (a: number, b: number, c: number, d: number, flipped: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flipped) quads.push(a, c, b, a, d, c);
    else quads.push(a, b, c, a, c, d);
  };
  const row = nx;
  const slab = nx * ny;
  for (let z = 1; z < nz - 1; z++) {
    for (let y = 1; y < ny - 1; y++) {
      for (let x = 1; x < nx - 1; x++) {
        const i = x + row * y + slab * z;
        const s = field[i] < 0;
        if (s !== field[i + 1] < 0) quad(vertexAt[i - row - slab], vertexAt[i - slab], vertexAt[i], vertexAt[i - row], !s);
        if (s !== field[i + row] < 0) quad(vertexAt[i - 1 - slab], vertexAt[i - 1], vertexAt[i], vertexAt[i - slab], !s);
        if (s !== field[i + slab] < 0) quad(vertexAt[i - 1 - row], vertexAt[i - row], vertexAt[i], vertexAt[i - 1], !s);
      }
    }
  }

  // Attributes.
  const count = points.length / 3;
  const e = cell * 0.5;
  const color = new THREE.Color();
  const jointWeight = new Map<number, number>();
  const solidDistance = new Float32Array(solids.length);
  const rough = group.rough;
  const ambient = new Float32Array(count);
  const jointNames = shape.joints;
  const mainJoint: string[] = [];
  for (let i = 0; i < count; i++) {
    let x = points[i * 3];
    let y = points[i * 3 + 1];
    let z = points[i * 3 + 2];
    let gx = evaluate(solids, x + e, y, z) - evaluate(solids, x - e, y, z);
    let gy = evaluate(solids, x, y + e, z) - evaluate(solids, x, y - e, z);
    let gz = evaluate(solids, x, y, z + e) - evaluate(solids, x, y, z - e);
    const gl = Math.hypot(gx, gy, gz) || 1;
    gx /= gl;
    gy /= gl;
    gz /= gl;

    // Weights and colour follow the nearest shapes.
    let nearest = 1e3;
    for (let s = 0; s < solids.length; s++) {
      const p = solids[s];
      solidDistance[s] = p.cut ? 1e3 : distanceTo(p, x, y, z);
      nearest = Math.min(nearest, solidDistance[s]);
    }
    jointWeight.clear();
    color.setRGB(0, 0, 0);
    let total = 0;
    let g = 0;
    let f = 0;
    let ro = 0;
    let cr = 0;
    const spread = Math.max(0.018, cell * 0.8);
    for (let s = 0; s < solids.length; s++) {
      const w = Math.exp(-(solidDistance[s] - nearest) / spread);
      if (w < 0.02) continue;
      const p = solids[s];
      jointWeight.set(p.joint, (jointWeight.get(p.joint) ?? 0) + w);
      color.r += p.color.r * w;
      color.g += p.color.g * w;
      color.b += p.color.b * w;
      g += p.surf[0] * w;
      f += p.surf[1] * w;
      ro += p.surf[2] * w;
      cr += p.surf[3] * w;
      total += w;
    }
    color.multiplyScalar(1 / total);
    const surf: Surf = [g / total, f / total, ro / total, cr / total];

    // Creases are darker: sample the field a little way out along the normal.
    const h1 = cell * 1.6;
    const h2 = cell * 4.5;
    const open =
      0.5 * Math.min(1, Math.max(0, evaluate(solids, x + gx * h1, y + gy * h1, z + gz * h1) / h1)) +
      0.5 * Math.min(1, Math.max(0, evaluate(solids, x + gx * h2, y + gy * h2, z + gz * h2) / h2));
    ambient[i] = 0.42 + 0.58 * open;

    if (rough) {
      let n = smoothNoise(x * rough.freq + 40, y * rough.freq * 0.6 + 40, z * rough.freq + 40) - 0.5;
      if (rough.chisel) n = Math.round(n * 5) / 5;
      else n += (smoothNoise(x * rough.freq * 2.3 + 9, y * rough.freq * 1.4 + 9, z * rough.freq * 2.3 + 9) - 0.5) * 0.5;
      x += gx * n * rough.amp;
      y += gy * n * rough.amp;
      z += gz * n * rough.amp;
    }
    shape.tint?.(color, x, y, z, gx, gy, gz, surf);
    color.multiplyScalar(ambient[i]);

    out.position.push(x, y, z);
    out.normal.push(gx, gy, gz);
    out.color.push(color.r, color.g, color.b);
    out.surf.push(surf[0], surf[1], surf[2], surf[3]);
    const best = [...jointWeight.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
    let sum = 0;
    for (const [, w] of best) sum += w;
    for (let s = 0; s < 4; s++) {
      out.skinIndex.push(best[s] ? best[s][0] : 0);
      out.skinWeight.push(best[s] ? best[s][1] / sum : 0);
    }
    mainJoint.push(jointNames[best[0][0] - 1].name);
  }
  for (const q of quads) out.index.push(base + q);

  if (rough) {
    // Blend in the normals of the displaced surface so lumps catch the light.
    const face = new Float32Array(count * 3);
    const relief = rough.chisel ? 0.75 : 0.4;
    const at = (i: number, k: number) => out.position[(base + i) * 3 + k];
    for (let q = 0; q < quads.length; q += 3) {
      const [a, b, c] = [quads[q], quads[q + 1], quads[q + 2]];
      const ux = at(b, 0) - at(a, 0), uy = at(b, 1) - at(a, 1), uz = at(b, 2) - at(a, 2);
      const vx = at(c, 0) - at(a, 0), vy = at(c, 1) - at(a, 1), vz = at(c, 2) - at(a, 2);
      const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
      for (const i of [a, b, c]) {
        face[i * 3] += fx;
        face[i * 3 + 1] += fy;
        face[i * 3 + 2] += fz;
      }
    }
    for (let i = 0; i < count; i++) {
      const l = Math.hypot(face[i * 3], face[i * 3 + 1], face[i * 3 + 2]) || 1;
      let sum = 0;
      for (let k = 0; k < 3; k++) {
        const n = out.normal[(base + i) * 3 + k] * (1 - relief) + (face[i * 3 + k] / l) * relief;
        out.normal[(base + i) * 3 + k] = n;
        sum += n * n;
      }
      sum = Math.sqrt(sum) || 1;
      for (let k = 0; k < 3; k++) out.normal[(base + i) * 3 + k] /= sum;
    }
  }

  for (const tufts of group.tufts ?? []) addTufts(out, tufts, base, count, mainJoint, hair, rng);
}

/** Pointed locks of hair, shaded like the skin they grow from so they only break up the outline. */
function addTufts(out: Buffers, t: Tufts, base: number, count: number, joints: string[], hair: number, rng: Rng): void {
  const wanted = Math.round(t.count * hair);
  const tint = t.tint ?? 1;
  let made = 0;
  for (let tries = 0; tries < wanted * 6 && made < wanted; tries++) {
    const i = Math.floor(rng.next() * count);
    const v = base + i;
    const x = out.position[v * 3];
    const y = out.position[v * 3 + 1];
    const z = out.position[v * 3 + 2];
    const nx = out.normal[v * 3];
    const ny = out.normal[v * 3 + 1];
    const nz = out.normal[v * 3 + 2];
    const amount = t.where(x, y, z, ny, joints[i]);
    if (amount <= 0 || !rng.chance(Math.min(1, amount + 0.2))) continue;
    made++;
    const length = t.length * amount * rng.range(0.7, 1.25);
    const width = t.width * rng.range(0.75, 1.25);
    // Combed along the skin: remove the part of the flow that points into the body.
    const dot = t.flow[0] * nx + t.flow[1] * ny + t.flow[2] * nz;
    let fx = t.flow[0] - nx * dot + rng.range(-0.25, 0.25);
    let fy = t.flow[1] - ny * dot + rng.range(-0.2, 0.2);
    let fz = t.flow[2] - nz * dot + rng.range(-0.25, 0.25);
    const fl = Math.hypot(fx, fy, fz) || 1;
    fx /= fl;
    fy /= fl;
    fz /= fl;
    const out1 = 1 - t.lay;
    const dx = fx * t.lay + nx * out1;
    const dy = fy * t.lay + ny * out1;
    const dz = fz * t.lay + nz * out1;
    // Side vector across the lock.
    let sx = fy * nz - fz * ny;
    let sy = fz * nx - fx * nz;
    let sz = fx * ny - fy * nx;
    const sl = Math.hypot(sx, sy, sz) || 1;
    sx = (sx / sl) * width;
    sy = (sy / sl) * width;
    sz = (sz / sl) * width;
    const shade = rng.range(0.82, 1.18);
    const c = [out.color[v * 3] * shade, out.color[v * 3 + 1] * shade, out.color[v * 3 + 2] * shade];
    const start = out.count;
    const emit = (px: number, py: number, pz: number, bright: number) => {
      out.position.push(px, py, pz);
      out.normal.push(nx, ny, nz);
      out.color.push(Math.min(1, c[0] * bright), Math.min(1, c[1] * bright), Math.min(1, c[2] * bright));
      for (let k = 0; k < 4; k++) {
        // Locks are hair themselves: only a little fuzz grows on them.
        out.surf.push(k === 1 ? Math.min(0.12, out.surf[v * 4 + 1]) : out.surf[v * 4 + k]);
        out.skinIndex.push(out.skinIndex[v * 4 + k]);
        out.skinWeight.push(out.skinWeight[v * 4 + k]);
      }
    };
    const sink = width * 0.5;
    const bx = x - nx * sink;
    const by = y - ny * sink;
    const bz = z - nz * sink;
    emit(bx - sx, by - sy, bz - sz, 0.92);
    emit(bx + sx, by + sy, bz + sz, 0.92);
    const rx = x + nx * width * 0.75 + dx * length * 0.35;
    const ry = y + ny * width * 0.75 + dy * length * 0.35;
    const rz = z + nz * width * 0.75 + dz * length * 0.35;
    emit(rx, ry, rz, 1);
    emit(x + dx * length, y + dy * length, z + dz * length, 1.12 * tint);
    out.index.push(start, start + 2, start + 1, start, start + 3, start + 2, start + 1, start + 2, start + 3, start, start + 1, start + 3);
  }
}

function addSpike(out: Buffers, spike: Spike, joint: number, path: readonly V3[]): void {
  const sides = spike.sides ?? 5;
  const flat = spike.flat ?? 1;
  const c1 = new THREE.Color(spike.c);
  const c2 = new THREE.Color(spike.c2 ?? spike.c);
  const c = new THREE.Color();
  const surf = spike.surf ?? [0, 0, 0, 0];
  const dir = new THREE.Vector3();
  const u = new THREE.Vector3();
  const v = new THREE.Vector3();
  const rings = path.length;
  const start = out.count;
  const tip = spike.tip ?? 0;
  u.set(1, 0, 0);
  for (let i = 0; i < rings; i++) {
    const a = path[Math.max(0, i - 1)];
    const b = path[Math.min(rings - 1, i + 1)];
    dir.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    // Carry the frame along the path so the tube does not twist.
    if (Math.abs(u.dot(dir)) > 0.95) u.set(0, 0, 1);
    u.addScaledVector(dir, -u.dot(dir)).normalize();
    v.crossVectors(dir, u);
    const t = i / (rings - 1);
    const r = (spike.r + (tip - spike.r) * t ** 1.2) * (i === 0 && spike.bud ? 0.12 : 1);
    c.copy(c1).lerp(c2, t);
    for (let s = 0; s < sides; s++) {
      const angle = (s / sides) * Math.PI * 2;
      const cu = Math.cos(angle) * flat;
      const cv = Math.sin(angle);
      const nx = u.x * cu + v.x * cv;
      const ny = u.y * cu + v.y * cv;
      const nz = u.z * cu + v.z * cv;
      const l = Math.hypot(nx, ny, nz) || 1;
      out.push(path[i][0] + nx * r, path[i][1] + ny * r, path[i][2] + nz * r, nx / l, ny / l, nz / l, c, surf, joint);
    }
  }
  for (let i = 0; i < rings - 1; i++) {
    for (let s = 0; s < sides; s++) {
      const a = start + i * sides + s;
      const b = start + i * sides + ((s + 1) % sides);
      const d = a + sides;
      const e = b + sides;
      if (i === rings - 2 && tip === 0) out.index.push(a, b, d);
      else out.index.push(a, b, e, a, e, d);
    }
  }
}

const EYE_RINGS: readonly (readonly [number, 'pupil' | 'iris' | 'rim'])[] = [[0, 'pupil'], [1, 'pupil'], [1.12, 'iris'], [1.85, 'iris'], [2.1, 'rim'], [4.4, 'rim']];

const EYE_RINGS_PLAIN: typeof EYE_RINGS = [[0, 'pupil'], [1, 'pupil'], [1.2, 'iris'], [1.95, 'iris'], [4.2, 'rim']];

function addEye(out: Buffers, eye: Eye, joint: number, at: V3, dir: V3, coarse: boolean): void {
  const forward = new THREE.Vector3(...dir).normalize();
  const u = new THREE.Vector3(0, 1, 0).addScaledVector(forward, -forward.y).normalize();
  const v = new THREE.Vector3().crossVectors(forward, u);
  const n = new THREE.Vector3();
  const iris = new THREE.Color(eye.iris);
  const colors = { pupil: new THREE.Color(0x030303), iris, rim: new THREE.Color(0x0b0908) };
  const start = out.count;
  const cols = coarse ? 5 : 8;
  const rings = coarse ? EYE_RINGS_PLAIN : EYE_RINGS;
  const unit = 0.42 * (0.6 + 0.8 * (eye.pupil ?? 0.5));
  rings.forEach(([step, part], ring) => {
    const a = ring < 3 ? step * unit : 0.42 * step * 0.98;
    for (let i = 0; i < cols; i++) {
      const b = (i / cols) * Math.PI * 2;
      n.copy(forward).multiplyScalar(Math.cos(a)).addScaledVector(u, Math.sin(a) * Math.cos(b)).addScaledVector(v, Math.sin(a) * Math.sin(b));
      out.push(at[0] + n.x * eye.r, at[1] + n.y * eye.r, at[2] + n.z * eye.r, n.x, n.y, n.z, colors[part], [part === 'iris' ? (eye.burns ? 1 : 0.65) : 0.03, 0, 0, 0], joint);
    }
  });
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < cols; i++) {
      const a = start + r * cols + i;
      const b = start + r * cols + ((i + 1) % cols);
      if (r > 0) out.index.push(a, a + cols, b);
      out.index.push(b, a + cols, b + cols);
    }
  }
  // The lid: a cap over the top of the ball, tipped forward and towards the nose for a hard stare.
  const pole = new THREE.Vector3(-Math.sign(at[0]) * 0.32, 0.86, 0).addScaledVector(forward, 0.5).normalize();
  const p1 = new THREE.Vector3(0, 0, 1).addScaledVector(pole, -pole.z).normalize();
  const p2 = new THREE.Vector3().crossVectors(pole, p1);
  const lid = new THREE.Color(eye.lid);
  const first = out.count;
  const angles = coarse ? [0, 0.95] : [0, 0.55, 1.0];
  for (const a of angles) {
    for (let i = 0; i < cols; i++) {
      const b = (i / cols) * Math.PI * 2;
      n.copy(pole).multiplyScalar(Math.cos(a)).addScaledVector(p1, Math.sin(a) * Math.cos(b)).addScaledVector(p2, Math.sin(a) * Math.sin(b));
      const r = eye.r * 1.16;
      out.push(at[0] + n.x * r, at[1] + n.y * r, at[2] + n.z * r, n.x, n.y, n.z, lid, [0, 0, 0, 0], joint);
    }
  }
  for (let r = 0; r < angles.length - 1; r++) {
    for (let i = 0; i < cols; i++) {
      const a = first + r * cols + i;
      const b = first + r * cols + ((i + 1) % cols);
      if (r > 0) out.index.push(a, a + cols, b);
      out.index.push(b, a + cols, b + cols);
    }
  }
}

function addRibbon(out: Buffers, r: Ribbon, joints: readonly number[]): void {
  const c1 = new THREE.Color(r.c);
  const c2 = new THREE.Color(r.c2 ?? r.c);
  const c = new THREE.Color();
  const side = new THREE.Vector3(...r.side).normalize();
  const along = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const start = out.count;
  const rings = r.path.length;
  const across = 4;
  const [w0, w1] = r.worn ?? [0, 0.8];
  for (let i = 0; i < rings; i++) {
    const a = r.path[Math.max(0, i - 1)].at;
    const b = r.path[Math.min(rings - 1, i + 1)].at;
    along.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    normal.crossVectors(along, side).normalize();
    const t = i / (rings - 1);
    const width = r.width * (1 + ((r.taper ?? 0.5) - 1) * t);
    c.copy(c1).lerp(c2, t);
    const [x, y, z] = r.path[i].at;
    for (let k = 0; k <= across; k++) {
      const u = (k / across) * 2 - 1;
      // Folded like a leaf, with a ripple that grows towards the hem.
      const lift = (r.fold ?? 0.25) * width * (1 - u * u) + Math.sin(u * 5 + i * 1.3 + x * 9) * width * 0.12 * t;
      const edge = Math.abs(u) > 0.9 ? 0.25 : 0;
      const bend = u * (r.fold ?? 0.25) * 1.6;
      out.push(
        x + side.x * u * width + normal.x * lift, y + side.y * u * width + normal.y * lift, z + side.z * u * width + normal.z * lift,
        normal.x + side.x * bend, normal.y + side.y * bend, normal.z + side.z * bend,
        c, [0, Math.min(1, w0 + (w1 - w0) * t + edge), 0, 0], joints[i],
      );
    }
  }
  const row = across + 1;
  for (let i = 0; i < rings - 1; i++) {
    for (let k = 0; k < across; k++) {
      const a = start + i * row + k;
      out.index.push(a, a + row, a + 1, a + 1, a + row, a + row + 1);
    }
  }
}

function addBall(out: Buffers, ball: Ball, joint: number, at: V3, coarse: boolean): void {
  const s = ball.s ?? [1, 1, 1];
  const c = new THREE.Color(ball.c);
  const surf = ball.surf ?? [0, 0, 0, 0];
  const start = out.count;
  const rows = coarse ? 3 : 4;
  const cols = coarse ? 5 : 6;
  for (let i = 0; i <= rows; i++) {
    const a = (i / rows) * Math.PI;
    for (let j = 0; j < cols; j++) {
      const b = (j / cols) * Math.PI * 2;
      const nx = Math.sin(a) * Math.cos(b);
      const ny = Math.cos(a);
      const nz = Math.sin(a) * Math.sin(b);
      out.push(at[0] + nx * ball.r * s[0], at[1] + ny * ball.r * s[1], at[2] + nz * ball.r * s[2], nx, ny, nz, c, surf, joint);
    }
  }
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      const a = start + i * cols + j;
      const b = start + i * cols + ((j + 1) % cols);
      if (i > 0) out.index.push(a, b, a + cols);
      if (i < rows - 1) out.index.push(b, b + cols, a + cols);
    }
  }
}
