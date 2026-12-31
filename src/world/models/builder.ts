/** Collects coloured triangles and turns them into one BufferGeometry. */
import * as THREE from 'three';
import { Noise2D } from '../../core/noise';
import { Rng } from '../../core/rng';

const A = new THREE.Vector3();
const B = new THREE.Vector3();
const C = new THREE.Vector3();
const N = new THREE.Vector3();
const E1 = new THREE.Vector3();
const E2 = new THREE.Vector3();
const NORMAL_MATRIX = new THREE.Matrix3();

export type P3 = readonly [number, number, number];
export type P2 = readonly [number, number];

export class MeshBuilder {
  readonly matrix = new THREE.Matrix4();
  private position: number[] = [];
  private normal: number[] = [];
  private color: number[] = [];
  private uv: number[] = [];
  private tint = new THREE.Color(1, 1, 1);

  get empty(): boolean {
    return this.position.length === 0;
  }

  paint(color: THREE.ColorRepresentation, scale = 1): this {
    this.tint.set(color).multiplyScalar(scale);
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

  /** Box centred on x/z and standing on y. `skew` jitters the corners for worn blocks. */
  box(x: number, y: number, z: number, sx: number, sy: number, sz: number, rng?: Rng, skew = 0, bottom = false): this {
    const j = () => (rng ? rng.range(-skew, skew) : 0);
    const v: P3[] = [];
    for (let i = 0; i < 8; i++) {
      v.push([
        x + (i & 1 ? sx / 2 : -sx / 2) + j(),
        y + (i & 2 ? sy : 0) + (i & 2 ? j() : 0),
        z + (i & 4 ? sz / 2 : -sz / 2) + j(),
      ]);
    }
    this.quad(v[2], v[6], v[7], v[3]);
    this.quad(v[4], v[5], v[7], v[6]);
    this.quad(v[1], v[0], v[2], v[3]);
    this.quad(v[5], v[1], v[3], v[7]);
    this.quad(v[0], v[4], v[6], v[2]);
    if (bottom) this.quad(v[0], v[1], v[5], v[4]);
    return this;
  }

  /** Smooth tapered tube between two points. */
  tube(a: P3, b: P3, ra: number, rb: number, sides: number, cap = false): this {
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
   * Faceted rock: a sphere pushed about by noise, then sliced by random planes
   * the way frost splits stone. Radius about 1 before the current matrix.
   */
  rock(seed: number, detail: number, cuts = 9, rough = 0.28, squash = 0.75): this {
    const noise = new Noise2D(seed);
    const rng = new Rng(seed);
    const planes: [number, number, number, number][] = [];
    for (let i = 0; i < cuts; i++) {
      const y = rng.range(-0.35, 1);
      const t = rng.range(0, Math.PI * 2);
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      planes.push([Math.cos(t) * r, y, Math.sin(t) * r, rng.range(0.55, 0.86)]);
    }
    const sphere = new THREE.IcosahedronGeometry(1, detail);
    const p = sphere.attributes.position;
    const corner: P3[] = [];
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i);
      let y = p.getY(i);
      let z = p.getZ(i);
      const k = 1 + rough * noise.get(x * 1.3 + z * 0.7, y * 1.3 - z * 0.9) + rough * 0.4 * noise.get(x * 3.1 - z, y * 3.1 + z * 2.3);
      x *= k;
      y *= k;
      z *= k;
      for (const [nx, ny, nz, d] of planes) {
        const over = x * nx + y * ny + z * nz - d;
        if (over > 0) {
          x -= nx * over * 0.94;
          y -= ny * over * 0.94;
          z -= nz * over * 0.94;
        }
      }
      corner.push([x, y * squash, z]);
      if (corner.length === 3) {
        this.tri(corner[0], corner[1], corner[2]);
        corner.length = 0;
      }
    }
    sphere.dispose();
    return this;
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
    for (let i = 0; i < other.position.length; i += 3) this.position.push(other.position[i] + x, other.position[i + 1] + y, other.position[i + 2] + z);
    for (const v of other.normal) this.normal.push(v);
    for (const v of other.color) this.color.push(v);
    for (const v of other.uv) this.uv.push(v);
    return this;
  }

  build(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.color, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geometry.computeBoundingSphere();
    return geometry;
  }
}
