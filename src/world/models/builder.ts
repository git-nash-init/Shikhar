/** Collects coloured triangles and turns them into one BufferGeometry. */
import * as THREE from 'three';
import type { Rng } from '../../core/rng';
import { rockForm, type RockOptions } from './rock';

const A = new THREE.Vector3();
const B = new THREE.Vector3();
const C = new THREE.Vector3();
const N = new THREE.Vector3();
const E1 = new THREE.Vector3();
const E2 = new THREE.Vector3();
const NORMAL_MATRIX = new THREE.Matrix3();

export type P3 = readonly [number, number, number];
export type P2 = readonly [number, number];

export const WOOD_GAIN: P3 = [2.2, 2.2, 2.2];
export const BARK_GAIN: P3 = [2.3, 2.3, 2.3];

/**
 * How finely round things are cut: 1 as designed, less on weaker phones. Only
 * triangles change, never sizes or random numbers, so nothing a player can
 * touch depends on it. Set before models are built. `rocks` is how many steps
 * of detail stones lose that are part of something built.
 */
export const roundness = { value: 1, rocks: 0 };

export const TOP = 1;
export const LEFT = 2;
export const RIGHT = 4;

const sidesOf = (sides: number, radius: number): number =>
  roundness.value >= 1 ? sides : Math.min(sides, Math.max(radius < 0.045 ? 3 : radius < 0.09 ? 4 : 6, Math.round(sides * roundness.value)));
const stepsOf = (steps: number): number => (roundness.value >= 1 ? steps : Math.min(steps, Math.max(2, Math.round(steps * roundness.value))));

export class MeshBuilder {
  readonly matrix = new THREE.Matrix4();
  private position: number[] = [];
  private normal: number[] = [];
  private color: number[] = [];
  private uv: number[] = [];
  private index: number[] = [];
  private tint = new THREE.Color(1, 1, 1);

  get empty(): boolean {
    return this.position.length === 0;
  }

  /**
   * Paints multiply a material's own colour. `gain` lifts them per channel, and
   * paints that are lifted lose most of their hue first, or brown on brown turns red.
   */
  constructor(private gain: P3 | null = null) {}

  paint(color: THREE.ColorRepresentation, scale = 1): this {
    this.tint.set(color).multiplyScalar(scale);
    if (this.gain) {
      const { r, g, b } = this.tint;
      const grey = 0.65 * (0.3 * r + 0.6 * g + 0.1 * b);
      this.tint.setRGB((0.35 * r + grey) * this.gain[0], (0.35 * g + grey) * this.gain[1], (0.35 * b + grey) * this.gain[2]);
    }
    return this;
  }

  /** Paint given in linear light. */
  tone(r: number, g: number, b: number): this {
    this.tint.setRGB(r, g, b);
    return this;
  }

  /** Places what follows: translation, heading, uniform or per-axis scale, then small tilts. */
  at(x: number, y: number, z: number, yaw = 0, scale: number | P3 = 1, tiltX = 0, tiltZ = 0): this {
    const s = typeof scale === 'number' ? E1.set(scale, scale, scale) : E1.set(scale[0], scale[1], scale[2]);
    this.matrix.compose(A.set(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(tiltX, yaw, tiltZ, 'YXZ')), s);
    return this;
  }

  /** One triangle, counter-clockwise from outside. Normals default to the face normal. */
  tri(a: P3, b: P3, c: P3, na?: P3, nb?: P3, nc?: P3, ta?: P2, tb?: P2, tc?: P2): this {
    A.set(a[0], a[1], a[2]).applyMatrix4(this.matrix);
    B.set(b[0], b[1], b[2]).applyMatrix4(this.matrix);
    C.set(c[0], c[1], c[2]).applyMatrix4(this.matrix);
    N.crossVectors(E1.subVectors(B, A), E2.subVectors(C, A));
    if (N.lengthSq() < 1e-14) return this;
    N.normalize();
    const nx = Math.abs(N.x);
    const ny = Math.abs(N.y);
    const nz = Math.abs(N.z);
    if (na) NORMAL_MATRIX.getNormalMatrix(this.matrix);
    const face = N.clone();
    const points = [A, B, C];
    const normals = [na, nb ?? na, nc ?? na];
    const uvs = [ta, tb, tc];
    for (let i = 0; i < 3; i++) {
      const p = points[i];
      this.position.push(p.x, p.y, p.z);
      this.index.push(this.position.length / 3 - 1);
      const n = normals[i];
      if (n) N.set(n[0], n[1], n[2]).applyMatrix3(NORMAL_MATRIX).normalize();
      else N.copy(face);
      this.normal.push(N.x, N.y, N.z);
      this.color.push(this.tint.r, this.tint.g, this.tint.b);
      const t = uvs[i];
      // Box projection in metres unless the caller gave coordinates.
      if (t) this.uv.push(t[0], t[1]);
      else if (ny >= nx && ny >= nz) this.uv.push(p.x * 0.5, p.z * 0.5);
      else if (nx >= nz) this.uv.push(p.z * 0.5, p.y * 0.5);
      else this.uv.push(p.x * 0.5, p.y * 0.5);
    }
    return this;
  }

  quad(a: P3, b: P3, c: P3, d: P3): this {
    return this.tri(a, b, c).tri(a, c, d);
  }

  /**
   * Box centred on x/z and standing on y. `skew` jitters the corners for worn blocks.
   * `hidden` leaves out faces nobody can see: TOP, LEFT (-x) and RIGHT (+x) added up.
   */
  box(x: number, y: number, z: number, sx: number, sy: number, sz: number, rng?: Rng, skew = 0, bottom = false, hidden = 0): this {
    const j = () => (rng ? rng.range(-skew, skew) : 0);
    const v: P3[] = [];
    for (let i = 0; i < 8; i++) {
      v.push([
        x + (i & 1 ? sx / 2 : -sx / 2) + j(),
        y + (i & 2 ? sy : 0) + (i & 2 ? j() : 0),
        z + (i & 4 ? sz / 2 : -sz / 2) + j(),
      ]);
    }
    // Worn blocks catch light on their edges: corner normals lean outwards.
    const soft = skew > 0 ? 0.34 : 0;
    const face = (i: number, k: number, l: number, m: number, nx: number, ny: number, nz: number) => {
      if (!soft) {
        this.quad(v[i], v[k], v[l], v[m]);
        return;
      }
      const n = (q: number): P3 => [nx + (nx ? 0 : (q & 1 ? soft : -soft)), ny + (ny ? 0 : (q & 2 ? soft : -soft)), nz + (nz ? 0 : (q & 4 ? soft : -soft))];
      this.tri(v[i], v[k], v[l], n(i), n(k), n(l)).tri(v[i], v[l], v[m], n(i), n(l), n(m));
    };
    if (!(hidden & TOP)) face(2, 6, 7, 3, 0, 1, 0);
    face(4, 5, 7, 6, 0, 0, 1);
    face(1, 0, 2, 3, 0, 0, -1);
    if (!(hidden & RIGHT)) face(5, 1, 3, 7, 1, 0, 0);
    if (!(hidden & LEFT)) face(0, 4, 6, 2, -1, 0, 0);
    if (bottom) this.quad(v[0], v[1], v[5], v[4]);
    return this;
  }

  /** Smooth tapered tube between two points. */
  tube(a: P3, b: P3, ra: number, rb: number, sides: number, cap = false): this {
    sides = sidesOf(sides, Math.max(ra, rb));
    const axis = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    const u = new THREE.Vector3(Math.abs(axis.y) > 0.9 ? 1 : 0, Math.abs(axis.y) > 0.9 ? 0 : 1, 0).cross(axis).normalize();
    const v = new THREE.Vector3().crossVectors(axis, u);
    const ring = (o: P3, r: number, k: number): [P3, P3] => {
      const t = (k / sides) * Math.PI * 2;
      const nx = u.x * Math.cos(t) + v.x * Math.sin(t);
      const ny = u.y * Math.cos(t) + v.y * Math.sin(t);
      const nz = u.z * Math.cos(t) + v.z * Math.sin(t);
      return [[o[0] + nx * r, o[1] + ny * r, o[2] + nz * r], [nx, ny, nz]];
    };
    for (let k = 0; k < sides; k++) {
      const [a0, n0] = ring(a, ra, k);
      const [a1, n1] = ring(a, ra, k + 1);
      const [b0] = ring(b, rb, k);
      const [b1] = ring(b, rb, k + 1);
      this.tri(a0, a1, b1, n0, n1, n1);
      if (rb > 0) this.tri(a0, b1, b0, n0, n1, n0);
      if (cap) this.tri(b, b0, b1);
    }
    return this;
  }

  /** Solid of revolution around Y from [radius, y] pairs listed bottom to top. */
  lathe(profile: readonly P2[], sides: number, smooth = true): this {
    if (smooth) sides = sidesOf(sides, 1);
    for (let i = 0; i + 1 < profile.length; i++) {
      const [r0, y0] = profile[i];
      const [r1, y1] = profile[i + 1];
      const nr = y1 - y0;
      const nyy = r0 - r1;
      const len = Math.hypot(nr, nyy) || 1;
      for (let k = 0; k < sides; k++) {
        const t0 = (k / sides) * Math.PI * 2;
        const t1 = ((k + 1) / sides) * Math.PI * 2;
        const p = (r: number, y: number, t: number): P3 => [Math.sin(t) * r, y, Math.cos(t) * r];
        const n = (t: number): P3 => [(Math.sin(t) * nr) / len, nyy / len, (Math.cos(t) * nr) / len];
        const n0 = smooth ? n(t0) : undefined;
        const n1 = smooth ? n(t1) : undefined;
        if (r0 > 0) this.tri(p(r0, y0, t0), p(r0, y0, t1), p(r1, y1, t1), n0, n1, n1);
        if (r1 > 0) this.tri(p(r0, y0, t0), p(r1, y1, t1), p(r1, y1, t0), n0, n1, n0);
      }
    }
    return this;
  }

  /**
   * Shared-vertex triangles with their own normals and per-vertex tints
   * (multiplied by the current paint). Texture coordinates default to a flat
   * projection; the rock and snow materials project their own detail.
   */
  mesh(position: readonly number[], normal: readonly number[], index: readonly number[], color?: readonly number[], uv?: readonly number[]): this {
    const base = this.position.length / 3;
    NORMAL_MATRIX.getNormalMatrix(this.matrix);
    for (let i = 0; i < position.length; i += 3) {
      A.set(position[i], position[i + 1], position[i + 2]).applyMatrix4(this.matrix);
      N.set(normal[i], normal[i + 1], normal[i + 2]).applyMatrix3(NORMAL_MATRIX).normalize();
      this.position.push(A.x, A.y, A.z);
      this.normal.push(N.x, N.y, N.z);
      this.color.push(this.tint.r * (color ? color[i] : 1), this.tint.g * (color ? color[i + 1] : 1), this.tint.b * (color ? color[i + 2] : 1));
      if (uv) this.uv.push(uv[(i / 3) * 2], uv[(i / 3) * 2 + 1]);
      else this.uv.push((A.x + A.y * 0.3) * 0.5, (A.z + A.y * 0.7) * 0.5);
    }
    for (const i of index) this.index.push(base + i);
    return this;
  }

  /** Multiplies every colour so far. */
  shaded(k: number): this {
    for (let i = 0; i < this.color.length; i++) this.color[i] *= k;
    return this;
  }

  /** Smooth sheet over a grid of points; `shade` tints each one. Normals point along (row direction) x (column direction). */
  patch(cols: number, rows: number, point: (s: number, t: number) => P3, shade?: (s: number, t: number) => number): this {
    cols = stepsOf(cols);
    rows = stepsOf(rows);
    const position: number[] = [];
    const normal: number[] = [];
    const color: number[] = [];
    const index: number[] = [];
    const e = 0.01;
    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i <= cols; i++) {
        const u = i / cols;
        const v = j / rows;
        position.push(...point(u, v));
        const a = point(Math.max(0, u - e), v);
        const b = point(Math.min(1, u + e), v);
        const c = point(u, Math.max(0, v - e));
        const d = point(u, Math.min(1, v + e));
        E1.set(d[0] - c[0], d[1] - c[1], d[2] - c[2]);
        E2.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
        N.crossVectors(E1, E2);
        if (N.lengthSq() < 1e-16) N.set(0, 1, 0);
        N.normalize();
        normal.push(N.x, N.y, N.z);
        const k = shade ? shade(u, v) : 1;
        color.push(k, k, k);
        if (i === cols || j === rows) continue;
        const p = j * (cols + 1) + i;
        index.push(p, p + cols + 1, p + cols + 2, p, p + cols + 2, p + 1);
      }
    }
    return this.mesh(position, normal, index, color);
  }

  /** A quad with chosen texture coordinates, normals and shades at its corners (a b c d, counter-clockwise). */
  card(p: readonly [P3, P3, P3, P3], n: readonly [P3, P3, P3, P3], t: readonly [P2, P2, P2, P2], shade: readonly [number, number, number, number]): this {
    const flat = (v: readonly P3[]) => v.flatMap((q) => [q[0], q[1], q[2]]);
    return this.mesh(flat(p), flat(n), [0, 1, 2, 0, 2, 3], shade.flatMap((k) => [k, k, k]), t.flatMap((q) => [q[0], q[1]]));
  }

  /** Multiplies every colour so far by what `shade` puts into `out` for a height and how far the surface faces up. */
  recolor(shade: (x: number, y: number, z: number, up: number, out: [number, number, number]) => void): this {
    const { position: p, normal: n, color: c } = this;
    const out: [number, number, number] = [1, 1, 1];
    for (let i = 0; i < p.length; i += 3) {
      shade(p[i], p[i + 1], p[i + 2], n[i + 1], out);
      for (let k = 0; k < 3; k++) c[i + k] *= out[k];
    }
    return this;
  }

  /** Weathered rock: see `rockForm`. Radius about 1 before the current matrix. */
  rock(seed: number, detail: number, cuts = 9, rough = 0.28, squash = 0.75, options: RockOptions = {}): this {
    const form = rockForm(seed, Math.max(Math.min(detail, 1), detail - roundness.rocks), { cuts, rough, squash, ...options });
    return this.mesh(form.position, form.normal, form.index, form.color);
  }

  get size(): number {
    return this.position.length;
  }

  /** Highest vertex added since `from` (a value of `size`). */
  highest(from: number): P3 {
    let top = from;
    for (let i = from; i < this.position.length; i += 3) if (this.position[i + 1] > this.position[top + 1]) top = i;
    return [this.position[top], this.position[top + 1], this.position[top + 2]];
  }

  /** Copies another builder's triangles in, shifted. */
  append(other: MeshBuilder, x: number, y: number, z: number): this {
    const base = this.position.length / 3;
    for (const i of other.index) this.index.push(base + i);
    for (let i = 0; i < other.position.length; i += 3) this.position.push(other.position[i] + x, other.position[i + 1] + y, other.position[i + 2] + z);
    for (const v of other.normal) this.normal.push(v);
    for (const v of other.color) this.color.push(v);
    for (const v of other.uv) this.uv.push(v);
    return this;
  }

  /** Copies another builder's triangles in through a rigid placement. */
  absorb(other: MeshBuilder, placement: THREE.Matrix4): this {
    const base = this.position.length / 3;
    NORMAL_MATRIX.getNormalMatrix(placement);
    for (const i of other.index) this.index.push(base + i);
    for (let i = 0; i < other.position.length; i += 3) {
      A.fromArray(other.position, i).applyMatrix4(placement);
      N.fromArray(other.normal, i).applyMatrix3(NORMAL_MATRIX);
      this.position.push(A.x, A.y, A.z);
      this.normal.push(N.x, N.y, N.z);
    }
    for (const v of other.color) this.color.push(v);
    for (const v of other.uv) this.uv.push(v);
    return this;
  }

  get triangles(): number {
    return this.index.length / 3;
  }

  build(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.color, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geometry.setIndex(this.index);
    geometry.computeBoundingSphere();
    return geometry;
  }
}
