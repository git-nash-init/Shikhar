/** A skinned figure: joints with smoothed targets, two-bone leg solving and per-figure effect values. */
import * as THREE from 'three';
import type { FigureData } from './sculpt';

/**
 * Joint matrices in one flat array, relative to the body and written by `Rig.apply`. There are no bone
 * objects: twenty-five of them per body, pooled or not, would be walked by the scene on every frame.
 * Slot 0 is not a joint: it carries flash, dissolve, eye glow, seam glow, shells and snow to the shader.
 */
class EffectSkeleton extends THREE.Skeleton {
  readonly fx = new Float32Array(8);
  override update(): void {
    const m = this.boneMatrices as Float32Array | null;
    if (m) m.set(this.fx, 0);
    if (this.boneTexture) this.boneTexture.needsUpdate = true;
  }
}

export function createGeometry(data: FigureData): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(data.position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(data.normal, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(data.color, data.colorSize));
  geometry.setAttribute('aSurf', new THREE.BufferAttribute(data.surf, 4));
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(data.skinIndex, 4));
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(data.skinWeight, 4));
  geometry.setIndex(new THREE.BufferAttribute(data.index, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

const MAX_SHELLS = 6;

/**
 * The coat of a nearby body: copies of its simple build, one per fur layer, in a single
 * draw call. It also casts the shadow, so the detailed body is drawn only once.
 */
export function createCoat(simple: THREE.BufferGeometry): THREE.InstancedBufferGeometry {
  const coat = new THREE.InstancedBufferGeometry();
  for (const name of Object.keys(simple.attributes)) coat.setAttribute(name, simple.attributes[name]);
  coat.setIndex(simple.index);
  coat.boundingSphere = simple.boundingSphere;
  coat.setAttribute('aLayer', new THREE.InstancedBufferAttribute(new Float32Array(Array.from({ length: MAX_SHELLS }, (_, i) => i + 1)), 1));
  return coat;
}

export interface Leg {
  upper: number;
  lower: number;
  foot: number;
  /** Joints from the root down to the one the leg hangs from. */
  chain: readonly number[];
  /** Solver constants from the rest pose, in the leg's fore-aft plane. */
  hipY: number;
  hipZ: number;
  ankleY: number;
  ankleZ: number;
  l1: number;
  l2: number;
  restUpper: number;
  restLower: number;
  bend: number;
  /** Foot offset from its rest spot. */
  dz: number;
  dy: number;
  toe: number;
  /** 0 = planted by the solver, 1 = free, using the three angles below. */
  air: number;
  airGoal: number;
  a0: number;
  a1: number;
  a2: number;
}

const wrap = (a: number) => (a > Math.PI ? a - Math.PI * 2 : a < -Math.PI ? a + Math.PI * 2 : a);

export class Rig {
  readonly mesh: THREE.SkinnedMesh;
  /** Current and target joint angles, xyz per joint. */
  readonly now: Float32Array;
  readonly goal: Float32Array;
  /** Whole-body offset: current and target. */
  px = 0;
  py = 0;
  pz = 0;
  gx = 0;
  gy = 0;
  gz = 0;
  readonly fx: Float32Array;
  /** Fur layers over the skin; 0 = the plain body. */
  shells = 0;
  coat: THREE.SkinnedMesh | null = null;
  readonly legs: Leg[] = [];
  private readonly rest: Float32Array;
  /** Parent of each joint, and its place in the body: rotation (9) and position (3) per joint. */
  private readonly parents: Int8Array;
  private readonly placed: Float32Array;
  private readonly skeleton: EffectSkeleton;
  private legY = 0;
  private legZ = 0;
  private legAngle = 0;

  constructor(readonly data: FigureData, geometry: THREE.BufferGeometry, material: THREE.Material) {
    const n = data.joints.length;
    this.now = new Float32Array(n * 3);
    this.goal = new Float32Array(n * 3);
    this.rest = new Float32Array(n * 3);
    this.mesh = new THREE.SkinnedMesh(geometry, material);
    this.mesh.rotation.order = 'YXZ';
    this.parents = new Int8Array(n);
    this.placed = new Float32Array(n * 12);
    const byName = new Map<string, number>();
    data.joints.forEach((joint, i) => {
      byName.set(joint.name, i);
      const parent = joint.parent === null ? -1 : (byName.get(joint.parent) ?? -1);
      const p = parent >= 0 ? data.joints[parent].at : ([0, 0, 0] as const);
      this.parents[i] = parent;
      this.rest.set([joint.at[0] - p[0], joint.at[1] - p[1], joint.at[2] - p[2]], i * 3);
    });
    const slots = Array.from({ length: n + 1 }, () => new THREE.Bone());
    this.skeleton = new EffectSkeleton(slots, slots.map(() => new THREE.Matrix4()));
    this.fx = this.skeleton.fx;
    // The joints are relative to the body, so it can be moved without posing it again.
    this.mesh.bindMode = THREE.DetachedBindMode;
    this.mesh.bind(this.skeleton, new THREE.Matrix4());
    this.pose();
    // A fixed, generous bound: computing it from the posed vertices would be slow.
    const s = geometry.boundingSphere as THREE.Sphere;
    this.mesh.boundingSphere = new THREE.Sphere(s.center.clone(), s.radius * 1.5 + 0.4);
  }

  /** Puts a coat over the body. The geometry is shared between bodies of a kind. */
  wear(geometry: THREE.InstancedBufferGeometry): void {
    if (!this.coat) {
      const coat = new THREE.SkinnedMesh(geometry, this.mesh.material);
      coat.bindMode = THREE.DetachedBindMode;
      coat.bind(this.skeleton, new THREE.Matrix4());
      coat.receiveShadow = this.mesh.receiveShadow;
      coat.name = `${this.mesh.name}:coat`;
      coat.boundingSphere = this.mesh.boundingSphere;
      // Each body sets its own number of layers just before it is drawn.
      coat.onBeforeRender = () => {
        (coat.geometry as THREE.InstancedBufferGeometry).instanceCount = this.shells;
      };
      coat.onBeforeShadow = () => {
        (coat.geometry as THREE.InstancedBufferGeometry).instanceCount = 1;
      };
      coat.matrixAutoUpdate = false;
      this.mesh.add(coat);
      this.coat = coat;
    }
    this.coat.geometry = geometry;
    this.coat.visible = true;
  }

  joint(name: string): number {
    const i = this.data.joints.findIndex((joint) => joint.name === name);
    if (i < 0) throw new Error(`Unknown joint ${name}`);
    return i;
  }

  addLeg(upper: string, lower: string, foot: string, chain: readonly string[]): Leg {
    const [u, l, f] = [this.joint(upper), this.joint(lower), this.joint(foot)];
    const [hip, knee, ankle] = [this.data.joints[u].at, this.data.joints[l].at, this.data.joints[f].at];
    const restUpper = Math.atan2(knee[2] - hip[2], knee[1] - hip[1]);
    const restLower = Math.atan2(ankle[2] - knee[2], ankle[1] - knee[1]);
    const straight = Math.atan2(ankle[2] - hip[2], ankle[1] - hip[1]);
    const leg: Leg = {
      upper: u, lower: l, foot: f,
      chain: chain.map((name) => this.joint(name)),
      hipY: hip[1], hipZ: hip[2], ankleY: ankle[1], ankleZ: ankle[2],
      l1: Math.hypot(knee[1] - hip[1], knee[2] - hip[2]),
      l2: Math.hypot(ankle[1] - knee[1], ankle[2] - knee[2]),
      restUpper, restLower,
      bend: wrap(restUpper - straight) >= 0 ? 1 : -1,
      dz: 0, dy: 0, toe: 0, air: 0, airGoal: 0, a0: 0, a1: 0, a2: 0,
    };
    this.legs.push(leg);
    return leg;
  }

  /** Back to the rest pose at once. */
  clear(): void {
    this.now.fill(0);
    this.px = 0;
    this.py = 0;
    this.pz = 0;
    for (const leg of this.legs) leg.air = 0;
  }

  clearGoals(): void {
    this.goal.fill(0);
    this.gx = 0;
    this.gy = 0;
    this.gz = 0;
    for (const leg of this.legs) {
      leg.dz = 0;
      leg.dy = 0;
      leg.toe = 0;
      leg.airGoal = 0;
    }
  }

  add(joint: number, x: number, y = 0, z = 0): void {
    const i = joint * 3;
    this.goal[i] += x;
    this.goal[i + 1] += y;
    this.goal[i + 2] += z;
  }

  free(leg: Leg, weight: number, a0: number, a1: number, a2: number): void {
    if (weight <= leg.airGoal) return;
    leg.airGoal = weight;
    leg.a0 = a0;
    leg.a1 = a1;
    leg.a2 = a2;
  }

  /** Moves joints towards their targets, solves the legs and writes the bones. */
  apply(dt: number, rate: number): void {
    const k = 1 - Math.exp(-rate * dt);
    const { now, goal } = this;
    for (let i = 0; i < now.length; i++) now[i] += (goal[i] - now[i]) * k;
    this.px += (this.gx - this.px) * k;
    this.py += (this.gy - this.py) * k;
    this.pz += (this.gz - this.pz) * k;
    for (const leg of this.legs) this.solve(leg, k);
    this.pose();
  }

  /** Joint angles to joint matrices. */
  private pose(): void {
    const { now, rest, parents, placed } = this;
    const joints = this.data.joints;
    const out = this.skeleton.boneMatrices as Float32Array;
    for (let i = 0; i < joints.length; i++) {
      const x = now[i * 3];
      const y = now[i * 3 + 1];
      const z = now[i * 3 + 2];
      const a = Math.cos(x);
      const b = Math.sin(x);
      const c = Math.cos(y);
      const d = Math.sin(y);
      const e = Math.cos(z);
      const f = Math.sin(z);
      // Rotation in XYZ order, by rows.
      let r00 = c * e, r01 = -c * f, r02 = d;
      let r10 = a * f + b * e * d, r11 = a * e - b * f * d, r12 = -b * c;
      let r20 = b * f - a * e * d, r21 = b * e + a * f * d, r22 = a * c;
      let tx = rest[i * 3];
      let ty = rest[i * 3 + 1];
      let tz = rest[i * 3 + 2];
      if (i === 0) {
        tx += this.px;
        ty += this.py;
        tz += this.pz;
      }
      const parent = parents[i];
      if (parent >= 0) {
        const p = parent * 12;
        const p0 = placed[p], p1 = placed[p + 1], p2 = placed[p + 2];
        const p3 = placed[p + 3], p4 = placed[p + 4], p5 = placed[p + 5];
        const p6 = placed[p + 6], p7 = placed[p + 7], p8 = placed[p + 8];
        const q00 = p0 * r00 + p1 * r10 + p2 * r20, q01 = p0 * r01 + p1 * r11 + p2 * r21, q02 = p0 * r02 + p1 * r12 + p2 * r22;
        const q10 = p3 * r00 + p4 * r10 + p5 * r20, q11 = p3 * r01 + p4 * r11 + p5 * r21, q12 = p3 * r02 + p4 * r12 + p5 * r22;
        const q20 = p6 * r00 + p7 * r10 + p8 * r20, q21 = p6 * r01 + p7 * r11 + p8 * r21, q22 = p6 * r02 + p7 * r12 + p8 * r22;
        r00 = q00; r01 = q01; r02 = q02;
        r10 = q10; r11 = q11; r12 = q12;
        r20 = q20; r21 = q21; r22 = q22;
        const x0 = tx, y0 = ty, z0 = tz;
        tx = p0 * x0 + p1 * y0 + p2 * z0 + placed[p + 9];
        ty = p3 * x0 + p4 * y0 + p5 * z0 + placed[p + 10];
        tz = p6 * x0 + p7 * y0 + p8 * z0 + placed[p + 11];
      }
      const o = i * 12;
      placed[o] = r00; placed[o + 1] = r01; placed[o + 2] = r02;
      placed[o + 3] = r10; placed[o + 4] = r11; placed[o + 5] = r12;
      placed[o + 6] = r20; placed[o + 7] = r21; placed[o + 8] = r22;
      placed[o + 9] = tx; placed[o + 10] = ty; placed[o + 11] = tz;
      const at = joints[i].at;
      const m = (i + 1) * 16;
      out[m] = r00; out[m + 1] = r10; out[m + 2] = r20; out[m + 3] = 0;
      out[m + 4] = r01; out[m + 5] = r11; out[m + 6] = r21; out[m + 7] = 0;
      out[m + 8] = r02; out[m + 9] = r12; out[m + 10] = r22; out[m + 11] = 0;
      out[m + 12] = tx - r00 * at[0] - r01 * at[1] - r02 * at[2];
      out[m + 13] = ty - r10 * at[0] - r11 * at[1] - r12 * at[2];
      out[m + 14] = tz - r20 * at[0] - r21 * at[1] - r22 * at[2];
      out[m + 15] = 1;
    }
  }

  /** Where a joint is in the world, for a body that has just been placed. */
  jointAt(joint: number, target: THREE.Vector3): THREE.Vector3 {
    const o = joint * 12 + 9;
    this.mesh.updateMatrix();
    return target.set(this.placed[o], this.placed[o + 1], this.placed[o + 2]).applyMatrix4(this.mesh.matrix);
  }

  /** Where a leg's hip is after the body has bent, in the fore-aft plane. */
  private locate(leg: Leg): void {
    let y = this.py;
    let z = this.pz;
    let angle = 0;
    let restY = 0;
    let restZ = 0;
    for (const joint of leg.chain) {
      const at = this.data.joints[joint].at;
      const oy = at[1] - restY;
      const oz = at[2] - restZ;
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      y += oy * c - oz * s;
      z += oy * s + oz * c;
      angle += this.now[joint * 3];
      restY = at[1];
      restZ = at[2];
    }
    const oy = leg.hipY - restY;
    const oz = leg.hipZ - restZ;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    this.legY = y + oy * c - oz * s;
    this.legZ = z + oy * s + oz * c;
    this.legAngle = angle;
  }

  private solve(leg: Leg, k: number): void {
    leg.air += (leg.airGoal - leg.air) * k;
    this.locate(leg);
    const ty = leg.ankleY + leg.dy - this.legY;
    const tz = leg.ankleZ + leg.dz - this.legZ;
    const c = Math.cos(-this.legAngle);
    const s = Math.sin(-this.legAngle);
    const y = ty * c - tz * s;
    const z = ty * s + tz * c;
    const { l1, l2 } = leg;
    const d = Math.min((l1 + l2) * 0.998, Math.max(Math.abs(l1 - l2) + 0.01, Math.hypot(y, z)));
    const cos = (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d);
    const base = Math.atan2(z, y);
    const upper = base + leg.bend * Math.acos(Math.min(1, Math.max(-1, cos)));
    const scale = d / Math.max(1e-4, Math.hypot(y, z));
    const lower = Math.atan2(z * scale - l1 * Math.sin(upper), y * scale - l1 * Math.cos(upper));
    let p0 = wrap(upper - leg.restUpper);
    let p1 = wrap(wrap(lower - leg.restLower) - p0);
    let p2 = wrap(-(p0 + p1) - this.legAngle + leg.toe);
    const a = leg.air;
    if (a > 0.001) {
      p0 += (leg.a0 - p0) * a;
      p1 += (leg.a1 - p1) * a;
      p2 += (leg.a2 - p2) * a;
    }
    // Written straight into the pose: the feet must not lag behind the ground.
    this.now[leg.upper * 3] = p0;
    this.now[leg.lower * 3] = p1;
    this.now[leg.foot * 3] = p2;
  }

  dispose(): void {
    this.skeleton.dispose();
    this.mesh.removeFromParent();
  }
}
