/**
 * Collects shaped body parts into one skinned geometry (one draw call per figure).
 * Parts are lofts (rings swept along a path), ellipsoids and fur tufts, all with
 * vertex colours, UVs in tile units and bone weights.
 */
import * as THREE from 'three';
import { lighten, limitInfluences, shadowIndex, type Figure } from './lighten';

export interface Influence {
  i: [number, number, number, number];
  w: [number, number, number, number];
}
export type Skin = number | ((x: number, y: number, z: number, out: Influence) => void);
export type Vec = readonly [number, number, number];

export interface Ring {
  /** Centre of the ring. */
  c: Vec;
  /** Half-axes of the ring; the part is swept through the centres. */
  u: Vec;
  v: Vec;
  /** Superellipse power: 2 round, 4 boxy. */
  p?: number;
  color: number;
  /** Brightness multiplier, used for baked creases and undersides. */
  shade?: number;
}

/** Ring of a vertical part. */
export interface RingY {
  y: number;
  rx: number;
  rz: number;
  cx?: number;
  cz?: number;
  p?: number;
  color: number;
  shade?: number;
}

export interface LoftOptions {
  skin: Skin;
  segs: number;
  capStart?: boolean;
  capEnd?: boolean;
  /** Angular range for open sheets, in radians. */
  from?: number;
  to?: number;
  /** Moves a finished point, for folds, tilts and asymmetry. May return a brightness for it. */
  warp?: (p: THREE.Vector3, angle: number, ring: number) => number | void;
  /** Overrides the ring colour per vertex; return null to keep it. */
  tint?: (p: THREE.Vector3, angle: number, ring: number) => number | null;
}

/** Runs work that is written in pieces from start to end. */
export function finish<T>(work: Generator<void, T>): T {
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
  }
}

/** What a figure may cost. */
export interface Fit {
  triangles: number;
  shadow: number;
  /** Bones per vertex, 2 to 4. */
  influences: number;
}

export interface FaceData {
  /** First vertex of the face inside the figure's geometry. */
  vStart: number;
  pos: Float32Array;
  nor: Float32Array;
  idx: number[];
  tags: number[];
  weld: Int32Array;
}

/** For each vertex the first one at the same place, so seams shade as one surface. */
export function weldMap(pos: ArrayLike<number>, start: number, end: number, tags?: readonly number[]): Int32Array {
  const out = new Int32Array(end - start);
  const seen = new Map<number, number>();
  for (let i = start; i < end; i++) {
    const x = Math.round(pos[i * 3] * 5000) + 16384, y = Math.round(pos[i * 3 + 1] * 5000) + 16384, z = Math.round(pos[i * 3 + 2] * 5000) + 16384;
    const key = ((x * 32768 + y) * 32768 + z) * 5 + (tags ? tags[i] + 2 : 0);
    const first = seen.get(key);
    if (first === undefined) {
      seen.set(key, i - start);
      out[i - start] = i - start;
    } else out[i - start] = first;
  }
  return out;
}

export function smoothNormals(pos: ArrayLike<number>, nor: number[] | Float32Array, idx: readonly number[], vStart: number, iStart: number, iEnd: number, weld: Int32Array): void {
  const sum = new Float64Array(weld.length * 3);
  for (let t = iStart; t < iEnd; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (let k = 0; k < 3; k++) {
      const o = weld[idx[t + k] - vStart] * 3;
      sum[o] += nx;
      sum[o + 1] += ny;
      sum[o + 2] += nz;
    }
  }
  for (let i = 0; i < weld.length; i++) {
    const o = weld[i] * 3, n = (i + vStart) * 3;
    const l = Math.hypot(sum[o], sum[o + 1], sum[o + 2]) || 1;
    nor[n] = sum[o] / l;
    nor[n + 1] = sum[o + 1] / l;
    nor[n + 2] = sum[o + 2] / l;
  }
}

const color = new THREE.Color();
const tmp = new THREE.Vector3();
const TILE = 0.5;

export class MeshBuilder {
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];
  private uv: number[] = [];
  private si: number[] = [];
  private sw: number[] = [];
  private idx: number[] = [];
  private sf: number[] = [];
  private tags: number[] = [];
  private part: number[] = [];
  private hexes: number[] = [];
  private parts = 0;
  private inf: Influence = { i: [0, 0, 0, 0], w: [1, 0, 0, 0] };
  /** Vertex and index range that expressions may move. */
  readonly face = { vStart: 0, vEnd: 0, iStart: 0, iEnd: 0 };
  /** Side of the mouth: 1 upper lip, -1 lower lip, 2 and -2 upper and lower teeth, 0 anything else. */
  tag = 0;
  private rough = 0.86;
  private flesh = 0;
  private glow = 0;

  /** While on, parts keep every point when the figure is fitted to its budget (stripes, thin bands). */
  whole = false;

  /** Off for skin: leaves UVs at zero so the cloth bump texture has no effect. */
  bump = true;

  /** `detail` scales every segment count. */
  constructor(readonly detail = 1) {}

  /** Surface of what follows: roughness, how far light bleeds under it (skin 1), self-light. */
  surface(rough: number, flesh = 0, glow = 0): this {
    this.rough = rough;
    this.flesh = flesh;
    this.glow = glow;
    return this;
  }

  beginFace(): void {
    this.face.vStart = this.pos.length / 3;
    this.face.iStart = this.idx.length;
  }

  endFace(): void {
    this.face.vEnd = this.pos.length / 3;
    this.face.iEnd = this.idx.length;
  }

  /** Free-form grids (heads, folds): add points, then faces, then smooth what was added. */
  mark(): { v: number; i: number } {
    return { v: this.pos.length / 3, i: this.idx.length };
  }

  point(p: Vec, hex: number, shade: number, skin: Skin, u = 0, v = 0): number {
    return this.vertex(p[0], p[1], p[2], hex, shade, u, v, skin);
  }

  quad(a: number, b: number, c: number, d: number): void {
    this.idx.push(a, b, c, c, b, d);
  }

  triangle(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }

  finish(mark: { v: number; i: number }): void {
    this.smooth(mark.v, mark.i);
  }

  segs(n: number, min = 5): number {
    return Math.max(min, Math.round(n * this.detail));
  }

  get triangles(): number {
    return this.idx.length / 3;
  }

  private vertex(x: number, y: number, z: number, hex: number, shade: number, u: number, v: number, skin: Skin): number {
    this.pos.push(x, y, z);
    this.nor.push(0, 0, 0);
    color.set(hex);
    this.col.push(color.r * shade, color.g * shade, color.b * shade);
    this.sf.push(this.rough, this.flesh, this.glow);
    this.tags.push(this.tag);
    this.part.push(-1);
    this.hexes.push(hex);
    if (this.bump) this.uv.push(u, v);
    else this.uv.push(0, 0);
    const inf = this.inf;
    if (typeof skin === 'number') {
      this.si.push(skin, 0, 0, 0);
      this.sw.push(1, 0, 0, 0);
    } else {
      inf.i[0] = inf.i[1] = inf.i[2] = inf.i[3] = 0;
      inf.w[0] = 1;
      inf.w[1] = inf.w[2] = inf.w[3] = 0;
      skin(x, y, z, inf);
      const sum = inf.w[0] + inf.w[1] + inf.w[2] + inf.w[3] || 1;
      this.si.push(...inf.i);
      this.sw.push(inf.w[0] / sum, inf.w[1] / sum, inf.w[2] / sum, inf.w[3] / sum);
    }
    return this.pos.length / 3 - 1;
  }

  /** Smooth normals across coincident vertices (colour cuts, UV seams). */
  private smooth(vStart: number, iStart: number): void {
    this.parts++;
    if (!this.whole) for (let i = vStart; i < this.part.length; i++) this.part[i] = this.parts;
    const weld = weldMap(this.pos, vStart, this.pos.length / 3, this.tags);
    smoothNormals(this.pos, this.nor, this.idx, vStart, iStart, this.idx.length, weld);
  }

  loft(rings: readonly Ring[], o: LoftOptions): void {
    const vStart = this.pos.length / 3;
    const iStart = this.idx.length;
    // Round tubes with 5 to 8 sides lose one or two on the low tier; boxy ones keep their corners.
    const thin = this.detail < 0.5 && o.segs >= 5 && o.segs <= 8 && !rings.some((r) => (r.p ?? 2) > 3);
    const segs = thin ? o.segs - (o.segs > 6 ? 2 : 1) : o.segs;
    const from = o.from ?? 0;
    const to = o.to ?? Math.PI * 2;
    let widest = 0;
    for (const r of rings) widest = Math.max(widest, Math.hypot(...r.u), Math.hypot(...r.v));
    const wraps = Math.max(1, Math.round((widest * (to - from)) / TILE));
    let along = 0;
    rings.forEach((r, i) => {
      if (i > 0) {
        const q = rings[i - 1].c;
        along += Math.hypot(r.c[0] - q[0], r.c[1] - q[1], r.c[2] - q[2]) + Math.abs(Math.hypot(...r.u) - Math.hypot(...rings[i - 1].u)) * 0.5;
      }
      const e = 2 / (r.p ?? 2);
      for (let j = 0; j <= segs; j++) {
        const a = j === segs && to - from > 6.28 ? from : from + ((to - from) * j) / segs;
        const ca = Math.cos(a), sa = Math.sin(a);
        const x = Math.sign(ca) * Math.abs(ca) ** e;
        const z = Math.sign(sa) * Math.abs(sa) ** e;
        tmp.set(r.c[0] + r.u[0] * x + r.v[0] * z, r.c[1] + r.u[1] * x + r.v[1] * z, r.c[2] + r.u[2] * x + r.v[2] * z);
        const fold = o.warp?.(tmp, a, i) ?? 1;
        const hex = o.tint?.(tmp, a, i) ?? r.color;
        this.vertex(tmp.x, tmp.y, tmp.z, hex, (r.shade ?? 1) * fold, (j / segs) * wraps, along / TILE, o.skin);
      }
    });
    const row = segs + 1;
    for (let i = 0; i < rings.length - 1; i++) {
      const p = rings[i], q = rings[i + 1];
      const same = p.color !== q.color && p.c.every((c, k) => c === q.c[k]) && p.u.every((c, k) => c === q.u[k]);
      if (same) continue;
      for (let j = 0; j < segs; j++) {
        const a = vStart + i * row + j;
        this.idx.push(a, a + row, a + 1, a + 1, a + row, a + row + 1);
      }
    }
    const cap = (i: number, flip: boolean) => {
      const r = rings[i];
      const c = this.vertex(r.c[0], r.c[1], r.c[2], r.color, r.shade ?? 1, 0, along / TILE, o.skin);
      for (let j = 0; j < segs; j++) {
        const a = vStart + i * row + j;
        if (flip) this.idx.push(c, a, a + 1);
        else this.idx.push(c, a + 1, a);
      }
    };
    if (o.capStart) cap(0, true);
    if (o.capEnd) cap(rings.length - 1, false);
    // Point the faces away from the ring axis, whatever way the path runs.
    let facing = 0;
    for (let i = 0; i < rings.length - 1; i++) {
      for (let j = 0; j < segs; j++) {
        const a = (vStart + i * row + j) * 3, b = a + row * 3, c = a + 3;
        const P = this.pos;
        const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
        const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
        const m = rings[i].c;
        facing += (uy * vz - uz * vy) * (P[a] - m[0]) + (uz * vx - ux * vz) * (P[a + 1] - m[1]) + (ux * vy - uy * vx) * (P[a + 2] - m[2]);
      }
    }
    if (facing < 0) this.flip(iStart);
    this.smooth(vStart, iStart);
  }

  private flip(iStart: number): void {
    for (let t = iStart; t < this.idx.length; t += 3) {
      const a = this.idx[t + 1];
      this.idx[t + 1] = this.idx[t + 2];
      this.idx[t + 2] = a;
    }
  }

  loftY(rings: readonly RingY[], o: LoftOptions): void {
    this.loft(
      rings.map((r) => ({ c: [r.cx ?? 0, r.y, r.cz ?? 0], u: [r.rx, 0, 0], v: [0, 0, r.rz], p: r.p, color: r.color, shade: r.shade })),
      o,
    );
  }

  /** Round or flattened tube through points. `flat` squashes it along `up`. */
  tube(points: readonly Vec[], radius: number | readonly number[], hex: number, skin: Skin, o: { segs?: number; flat?: number; up?: Vec; caps?: boolean; shade?: number } = {}): void {
    const up = new THREE.Vector3(...(o.up ?? [0, 1, 0]));
    const t = new THREE.Vector3(), u = new THREE.Vector3(), v = new THREE.Vector3();
    const n = points.length;
    const rings: Ring[] = points.map((p, i) => {
      const a = points[Math.max(0, i - 1)], b = points[Math.min(n - 1, i + 1)];
      t.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
      u.crossVectors(t, up);
      if (u.lengthSq() < 1e-4) u.set(1, 0, 0).cross(t);
      u.normalize();
      v.crossVectors(u, t).normalize();
      const r = typeof radius === 'number' ? radius : radius[i];
      const f = r * (o.flat ?? 1);
      return { c: p, u: [u.x * r, u.y * r, u.z * r], v: [v.x * f, v.y * f, v.z * f], color: hex, shade: o.shade };
    });
    this.loft(rings, { skin, segs: o.segs ?? this.segs(6, 4), capStart: o.caps !== false, capEnd: o.caps !== false });
  }

  ellipsoid(
    c: Vec,
    r: Vec,
    hex: number,
    skin: Skin,
    o: { segs?: number; rows?: number; warp?: (p: THREE.Vector3, unit: THREE.Vector3) => void; tint?: (unit: THREE.Vector3) => number | null; rot?: Vec; shade?: number } = {},
  ): void {
    const vStart = this.pos.length / 3;
    const iStart = this.idx.length;
    // Small round details (eyes, beads, toes) get by with fewer faces on the low tier.
    const lite = this.detail < 0.5 && (o.segs ?? 0) <= 8;
    const segs = lite && o.segs ? Math.max(4, Math.ceil(o.segs * 0.6)) : (o.segs ?? this.segs(10, 6));
    const rows = lite && o.rows ? Math.max(3, Math.ceil(o.rows * 0.6)) : (o.rows ?? Math.max(4, Math.round(segs * 0.7)));
    const unit = new THREE.Vector3();
    const rot = o.rot ? new THREE.Quaternion().setFromEuler(new THREE.Euler(...o.rot)) : null;
    for (let i = 0; i <= rows; i++) {
      const phi = (i / rows) * Math.PI;
      for (let j = 0; j <= segs; j++) {
        const a = ((j % segs) / segs) * Math.PI * 2;
        unit.set(Math.sin(phi) * Math.cos(a), Math.cos(phi), Math.sin(phi) * Math.sin(a));
        tmp.set(unit.x * r[0], unit.y * r[1], unit.z * r[2]);
        o.warp?.(tmp, unit);
        const hexHere = o.tint?.(unit) ?? hex;
        if (rot) tmp.applyQuaternion(rot);
        this.vertex(tmp.x + c[0], tmp.y + c[1], tmp.z + c[2], hexHere, o.shade ?? 1, j / segs, (i / rows) * 0.5, skin);
      }
    }
    const row = segs + 1;
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < segs; j++) {
        const a = vStart + i * row + j;
        if (i > 0) this.idx.push(a, a + 1, a + row);
        if (i < rows - 1) this.idx.push(a + 1, a + row + 1, a + row);
      }
    }
    this.smooth(vStart, iStart);
  }

  /** A soft spike of fur. Shaded with the surface normal so a coat reads as one mass. */
  tuft(base: Vec, dir: Vec, normal: Vec, length: number, width: number, hex: number, skin: Skin, tipShade = 1.15): void {
    const d = new THREE.Vector3(...dir).normalize();
    const n = new THREE.Vector3(...normal).normalize();
    const side = new THREE.Vector3().crossVectors(d, n);
    if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
    side.normalize();
    const lift = new THREE.Vector3().crossVectors(side, d).normalize();
    const start = this.pos.length / 3;
    const put = (p: THREE.Vector3, shade: number, nx: number, ny: number, nz: number) => {
      const i = this.vertex(p.x, p.y, p.z, hex, shade, 0, 0, skin);
      const l = Math.hypot(nx, ny, nz) || 1;
      this.nor[i * 3] = nx / l;
      this.nor[i * 3 + 1] = ny / l;
      this.nor[i * 3 + 2] = nz / l;
    };
    const b = new THREE.Vector3(...base);
    const corner = new THREE.Vector3();
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2 + Math.PI / 2;
      const cs = Math.cos(a), sn = Math.sin(a);
      corner.copy(b).addScaledVector(side, cs * width).addScaledVector(lift, sn * width * 0.6);
      put(corner, 0.8, n.x + side.x * cs * 0.7, n.y + side.y * cs * 0.7, n.z + side.z * cs * 0.7);
    }
    corner.copy(b).addScaledVector(d, length);
    put(corner, tipShade, n.x + d.x * 0.3, n.y + d.y * 0.3, n.z + d.z * 0.3);
    this.idx.push(start, start + 3, start + 1, start + 1, start + 3, start + 2, start + 2, start + 3, start);
  }

  /**
   * A clump of long fur: a ridged strip that leaves the skin along `dir`, bows
   * outwards and hangs. Broad at the root, so neighbours overlap into one coat.
   */
  clump(base: Vec, dir: Vec, normal: Vec, length: number, width: number, hex: number, skin: Skin, o: { tip?: number; droop?: number; tipHex?: number } = {}): void {
    const d = new THREE.Vector3(...dir).normalize(), n = new THREE.Vector3(...normal).normalize();
    const side = new THREE.Vector3().crossVectors(d, n);
    if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
    side.normalize();
    const p = new THREE.Vector3(...base).addScaledVector(d, -length * 0.12).addScaledVector(n, -width * 0.12);
    const start = this.pos.length / 3;
    const steps = [0, 0.45, 0.8, 1], wide = [0.9, 1, 0.55, 0], shade = [0.86, 0.95, 1.02, o.tip ?? 1.12];
    const droop = o.droop ?? 0.18;
    for (let k = 0; k < 4; k++) {
      const t = steps[k];
      const c = p.clone().addScaledVector(d, length * 1.12 * t).addScaledVector(n, length * 0.16 * Math.sin(t * 2.6));
      c.y -= droop * length * t * t;
      const tone = k > 1 && o.tipHex !== undefined ? o.tipHex : hex;
      for (const j of k === 3 ? [0] : [-1, 0, 1]) {
        const q = c.clone().addScaledVector(side, j * wide[k] * width).addScaledVector(n, (j === 0 ? 0.32 : -0.2) * wide[k] * width);
        const i = this.vertex(q.x, q.y, q.z, tone, shade[k] * (j === 0 ? 1.04 : 0.95), 0, 0, skin);
        const m = n.clone().addScaledVector(side, j * 0.22).addScaledVector(d, 0.15 * t).normalize();
        this.nor[i * 3] = m.x;
        this.nor[i * 3 + 1] = m.y;
        this.nor[i * 3 + 2] = m.z;
      }
    }
    for (let k = 0; k < 2; k++) for (let j = 0; j < 2; j++) {
      const a = start + k * 3 + j;
      this.idx.push(a, a + 1, a + 3, a + 1, a + 4, a + 3);
    }
    this.idx.push(start + 6, start + 7, start + 9, start + 7, start + 8, start + 9);
  }

  /**
   * One layer of a coat or a head of hair: a row of `locks` side by side, each full
   * in the middle and coming to a point, with dark valleys between them. `at` gives
   * a point for column `u` (0..1 along the row) and `v` (0 root, 1 end); `ridge` is 1
   * along the middle of a lock and 0 in the valley beside it. Eight triangles a lock,
   * and layers overlap like shingles, so it reads as thick from any side.
   */
  shag(locks: number, skin: Skin, at: (u: number, v: number, ridge: number, lock: number) => { p: Vec; n: Vec; hex: number; shade: number }): void {
    const columns = locks * 2 + 1;
    const start = this.pos.length / 3;
    const q = new THREE.Vector3(), n = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (let v = 0; v < 3; v++) for (let k = 0; k < columns; k++) {
      const ridge = k % 2, lock = k >> 1;
      const made = at(k / (columns - 1), v / 2, ridge, lock);
      const i = this.vertex(made.p[0], made.p[1], made.p[2], made.hex, made.shade, 0, 0, skin);
      this.nor[i * 3] = made.n[0];
      this.nor[i * 3 + 1] = made.n[1];
      this.nor[i * 3 + 2] = made.n[2];
    }
    const { pos, nor } = this;
    for (let v = 0; v < 2; v++) for (let k = 0; k < columns - 1; k++) {
      const o = start + v * columns + k;
      // Whichever way the row runs, the outside is the side its normals point to.
      a.fromArray(pos, o * 3);
      b.fromArray(pos, (o + columns) * 3).sub(a);
      c.fromArray(pos, (o + 1) * 3).sub(a);
      n.fromArray(nor, o * 3);
      const out = q.crossVectors(b, c).dot(n) >= 0;
      if (out) this.idx.push(o, o + columns, o + 1, o + 1, o + columns, o + columns + 1);
      else this.idx.push(o, o + 1, o + columns, o + 1, o + columns + 1, o + columns);
    }
    // Round each lock a little: normals lean away from its middle.
    for (let v = 1; v < 3; v++) for (let k = 0; k < columns; k += 2) {
      const o = start + v * columns + k;
      n.fromArray(nor, o * 3).multiplyScalar(1);
      n.y -= 0.12 * v;
      n.normalize().toArray(nor, o * 3);
    }
  }

  /**
   * Darkens what other body parts hide from the sky: every vertex is tested against
   * a handful of capsules standing in for limbs, trunk, head and pack.
   */
  *occlude(capsules: readonly { a: Vec; b: Vec; r: number }[], strength = 1): Generator<void, void> {
    const { pos, nor, col } = this;
    for (let i = 0; i < pos.length; i += 3) {
      if (i % 6000 === 5997) yield;
      let open = 0.86 + 0.14 * nor[i + 1];
      for (const { a, b, r } of capsules) {
        const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2];
        const t = Math.min(1, Math.max(0, ((pos[i] - a[0]) * bx + (pos[i + 1] - a[1]) * by + (pos[i + 2] - a[2]) * bz) / (bx * bx + by * by + bz * bz || 1)));
        const dx = a[0] + bx * t - pos[i], dy = a[1] + by * t - pos[i + 1], dz = a[2] + bz * t - pos[i + 2];
        const d = Math.hypot(dx, dy, dz);
        // Inside the capsule it is the part itself, not a neighbour.
        if (d < r * 1.04 || d > r * 4) continue;
        const facing = (dx * nor[i] + dy * nor[i + 1] + dz * nor[i + 2]) / d;
        if (facing > 0) open *= 1 - 0.85 * facing * (r / d) ** 2;
      }
      const k = 1 - (1 - Math.max(0.3, open)) * strength;
      col[i] *= k;
      col[i + 1] *= k;
      col[i + 2] *= k;
    }
  }

  /** The movable part, for the expression rig. */
  faceData(): FaceData {
    const { vStart, vEnd, iStart, iEnd } = this.face;
    const pos = new Float32Array(this.pos.slice(vStart * 3, vEnd * 3));
    const tags = this.tags.slice(vStart, vEnd);
    return { vStart, pos, nor: new Float32Array(this.nor.slice(vStart * 3, vEnd * 3)), idx: this.idx.slice(iStart, iEnd).map((i) => i - vStart), tags, weld: weldMap(pos, 0, tags.length, tags) };
  }

  /** Fits the finished figure to a triangle budget and gives it its shadow. Call last. */
  *fit(fit: Fit, fine?: (x: number, y: number, z: number) => number): Generator<void, void> {
    const f: Figure = { pos: this.pos, nor: this.nor, col: this.col, uv: this.uv, si: this.si, sw: this.sw, sf: this.sf, idx: this.idx, part: this.part, hex: this.hexes, faceEnd: this.face.vEnd };
    yield* lighten(f, fit.triangles, fine);
    if (fit.influences < 4) limitInfluences(f.si, f.sw, fit.influences);
    this.pos = f.pos;
    this.nor = f.nor;
    this.col = f.col;
    this.uv = f.uv;
    this.si = f.si;
    this.sw = f.sw;
    this.sf = f.sf;
    this.idx = f.idx;
    yield;
    this.shadow = shadowIndex(f, fit.shadow);
  }
  private shadow: number[] = [];

  /** The shadow's triangles follow the visible ones in the index; the draw range picks. */
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    const visible = this.idx.length;
    if (this.shadow.length > 0) {
      g.setDrawRange(0, visible);
      g.userData.shadow = { start: visible, count: this.shadow.length };
    }
    g.setAttribute('figure', new THREE.Float32BufferAttribute(this.sf, 3));
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.sw, 4));
    g.setIndex(this.shadow.length > 0 ? this.idx.concat(this.shadow) : this.idx);
    return g;
  }

  /** Same, without the skinning attributes (props). */
  buildStatic(): THREE.BufferGeometry {
    const g = this.build();
    g.deleteAttribute('skinIndex');
    g.deleteAttribute('skinWeight');
    return g;
  }
}
