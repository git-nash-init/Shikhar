/** Animates Sheru: idle, sit, walk, trot, gallop, wag, plus simple reactions. */
import * as THREE from 'three';
import { clamp, damp, lerp, smoothstep } from '../core/noise';
import type { CharacterRig, RigAnimation } from '../core/types';
import { D, DOG, buildDogGeometry, dogBonePositions } from './dogModel';
import { FigureMaterials, assembleFigure } from './figure';
import type { GroundFn } from './humanRig';
import { solveLeg } from './ik';

export type DogClip = 'idle' | 'gait' | 'sit' | 'lie' | 'crouch';

/** Pose slots: body, then four paws (x, y, z, pitch) in the order FL, FR, HL, HR. */
const S = { y: 0, z: 1, pelvis: 2, spine: 3, chest: 4, neck: 5, neckYaw: 6, head: 7, headYaw: 8, headRoll: 9, ears: 10, tail: 11, tail2: 12, tail3: 13, roll: 14, paws: 15 } as const;
const SIZE = 31;
const LEGS = [
  { base: D.uFL, parent: D.chest, side: 1, front: true, z: DOG.frontZ },
  { base: D.uFR, parent: D.chest, side: -1, front: true, z: DOG.frontZ },
  { base: D.uHL, parent: D.pelvis, side: 1, front: false, z: DOG.hindZ },
  { base: D.uHR, parent: D.pelvis, side: -1, front: false, z: DOG.hindZ },
] as const;
const L1 = DOG.hipY - DOG.kneeY;
const L2 = DOG.kneeY - DOG.ankleY;
const WALK = [0.25, 0.75, 0.0, 0.5];
const TROT = [0.5, 0.0, 0.0, 0.5];
const GALLOP = [0.5, 0.62, 0.0, 0.1];

const v = new THREE.Vector3();
const joint = new THREE.Vector3();
const q = new THREE.Quaternion();
const q2 = new THREE.Quaternion();
const parentQ = new THREE.Quaternion();
const e = new THREE.Euler();

export class DogRig implements CharacterRig {
  readonly object: THREE.Group;
  clip: DogClip = 'idle';
  speed = 0;
  wag = 0.35;
  slope = 0;
  ground: GroundFn | null = null;
  /** Extra head turn towards something of interest. */
  lookAt = 0;

  private inner: THREE.Group;
  private bones: THREE.Bone[];
  private mesh: THREE.SkinnedMesh;
  private rest = dogBonePositions();
  private pose = new Float32Array(SIZE);
  private from = new Float32Array(SIZE);
  private out = new Float32Array(SIZE);
  private fade = 1;
  private fadeTime = 0.2;
  private time = 3.1;
  private phase = 0;
  private wagPhase = 0;
  private wagNow = 0.3;
  private look = 0;
  private auto: RigAnimation | null = null;
  private autoTime = 0;
  private last = new THREE.Vector3(NaN, 0, 0);
  private drop = 0;

  constructor(materials: FigureMaterials, detail: number) {
    const figure = assembleFigure('rig:sheru', buildDogGeometry(detail), materials.fur, this.rest, 1.2);
    figure.mesh.boundingSphere!.center.y = 0.5;
    this.object = figure.object;
    this.inner = figure.inner;
    this.bones = figure.bones;
    this.mesh = figure.mesh;
    this.write(this.out);
    this.update(0);
  }

  get triangles(): number {
    return (this.mesh.geometry.index?.count ?? 0) / 3;
  }

  setClip(clip: DogClip, fade = 0.28): void {
    if (clip === this.clip) return;
    this.clip = clip;
    this.from.set(this.out);
    this.fade = 0;
    this.fadeTime = fade;
  }

  play(animation: RigAnimation): void {
    this.auto = animation;
    this.autoTime = 0;
    this.wag = animation === 'wave' || animation === 'talk' ? 1 : animation === 'hurt' || animation === 'die' ? 0 : 0.35;
    if (animation === 'walk' || animation === 'run') this.setClip('gait');
    else if (animation === 'sit') this.setClip('sit', 0.45);
    else if (animation === 'die') this.setClip('lie', 0.6);
    else if (animation === 'attack' || animation === 'hurt') this.setClip('crouch', 0.12);
    else if (this.clip !== 'sit') this.setClip('idle');
    else if (animation === 'idle') this.setClip('idle', 0.45);
  }

  private write(p: Float32Array): void {
    p.fill(0);
    const t = this.time;
    const breath = Math.sin(t * 2.1);
    p[S.y] = -0.03;
    for (let i = 0; i < 4; i++) {
      const o = S.paws + i * 4;
      p[o] = DOG.legX * LEGS[i].side;
      p[o + 1] = DOG.ankleY;
      p[o + 2] = LEGS[i].z;
    }
    if (this.clip === 'gait') {
      const { speed } = this;
      const trot = smoothstep(1.3, 2.6, speed);
      const gallop = smoothstep(4.6, 6.4, speed);
      const duty = lerp(lerp(0.66, 0.5, trot), 0.32, gallop);
      const reach = this.stride() * duty;
      for (let i = 0; i < 4; i++) {
        const o = S.paws + i * 4;
        let f = this.phase + lerp(lerp(WALK[i], TROT[i], trot), GALLOP[i], gallop);
        f -= Math.floor(f);
        if (f < duty) {
          const s = f / duty;
          p[o + 2] += reach * (0.5 - s);
          p[o + 3] = smoothstep(0.7, 1, s) * 0.7;
          p[o + 1] += p[o + 3] * 0.04;
        } else {
          const s = (f - duty) / (1 - duty);
          p[o + 2] += reach * (-0.5 + smoothstep(0, 1, s));
          p[o + 1] += Math.sin(Math.PI * s) * lerp(0.07, 0.16, Math.max(trot * 0.6, gallop)) + 0.028 * (1 - s);
          p[o + 3] = lerp(0.9, -0.15, smoothstep(0, 0.9, s)) + Math.sin(Math.PI * s) * 0.5;
        }
      }
      const a = this.phase * Math.PI * 2;
      p[S.y] += Math.cos(a * 2) * 0.014 * trot * (1 - gallop) - 0.02 + Math.sin(a) * 0.045 * gallop - 0.02 * gallop;
      p[S.pelvis] = Math.sin(a + 0.4) * 0.17 * gallop;
      p[S.spine] = Math.cos(a) * 0.2 * gallop;
      p[S.chest] = -Math.sin(a + 0.4) * 0.17 * gallop;
      p[S.roll] = Math.sin(a) * 0.035 * (1 - trot);
      p[S.neck] = lerp(0.12, 0.42, gallop) + Math.sin(a * 2) * 0.04;
      p[S.head] = -lerp(0.08, 0.3, gallop);
      p[S.ears] = trot * 0.25 + gallop * 0.5 + Math.sin(a * 2) * 0.14 * trot;
      p[S.tail] = gallop * -0.7;
      p[S.tail2] = gallop * -0.5;
      p[S.tail3] = gallop * -0.3;
    } else if (this.clip === 'sit') {
      p[S.y] = -0.345 + breath * 0.002;
      p[S.z] = -0.02;
      p[S.pelvis] = -0.82;
      p[S.spine] = 0.02;
      p[S.chest] = 0.16 + breath * 0.012;
      p[S.neck] = 0.22;
      p[S.head] = 0.36;
      p[S.tail] = -1.35;
      p[S.tail2] = -0.55;
      p[S.tail3] = -0.3;
      for (let i = 0; i < 4; i++) {
        const o = S.paws + i * 4;
        if (LEGS[i].front) p[o + 2] = 0.165;
        else {
          p[o] *= 1.35;
          p[o + 2] = -0.1;
        }
      }
      p[S.headYaw] = Math.sin(t * 0.37) * 0.4;
      p[S.headRoll] = smoothstep(0.7, 0.95, Math.sin(t * 0.23)) * 0.3;
    } else if (this.clip === 'lie') {
      p[S.y] = -0.39;
      p[S.pelvis] = 0.02;
      p[S.neck] = 0.65;
      p[S.head] = 0.0;
      p[S.tail] = -1.5;
      p[S.tail2] = -0.5;
      for (let i = 0; i < 4; i++) {
        const o = S.paws + i * 4;
        p[o] *= 1.3;
        p[o + 1] = 0.05;
        p[o + 2] += LEGS[i].front ? 0.22 : 0.2;
      }
    } else if (this.clip === 'crouch') {
      p[S.y] = -0.12;
      p[S.pelvis] = 0.16;
      p[S.neck] = 0.4;
      p[S.head] = -0.35;
      p[S.ears] = 0.6;
      p[S.tail] = -0.9;
      for (let i = 0; i < 2; i++) p[S.paws + i * 4 + 2] += 0.1;
    } else {
      p[S.y] += breath * 0.004;
      p[S.chest] = breath * 0.012;
      p[S.neck] = 0.02 + Math.sin(t * 0.6) * 0.05;
      p[S.headYaw] = Math.sin(t * 0.41) * 0.35;
      p[S.neckYaw] = Math.sin(t * 0.41) * 0.2;
      p[S.headRoll] = Math.sin(t * 0.29) * 0.08;
    }
    // Quick ear flicks now and then.
    if (this.clip !== 'gait') p[S.ears] += smoothstep(0.97, 1, Math.sin(t * 1.3)) * 0.4;
  }

  private stride(): number {
    return this.speed < 2 ? lerp(0.45, 0.85, clamp(this.speed / 2, 0, 1)) : lerp(0.85, 2.7, clamp((this.speed - 2) / 6.5, 0, 1));
  }

  update(dt: number): void {
    this.time += dt;
    const o = this.object;
    if (Number.isNaN(this.last.x)) this.last.copy(o.position);
    v.subVectors(o.position, this.last);
    this.last.copy(o.position);
    if (this.auto) {
      this.autoTime += dt;
      const moved = dt > 0 ? Math.min(12, Math.hypot(v.x, v.z) / dt) : 0;
      if (this.auto === 'walk' || this.auto === 'run') this.speed = moved > 0.1 ? moved : this.auto === 'walk' ? 1.3 : 5.5;
      if ((this.auto === 'attack' || this.auto === 'hurt') && this.autoTime > 0.7) this.play('idle');
    }
    if (this.clip === 'gait') {
      this.phase += (this.speed / this.stride()) * dt;
      this.phase -= Math.floor(this.phase);
    }
    const { pose, out } = this;
    this.write(pose);
    if (this.fade < 1) {
      this.fade = Math.min(1, this.fade + dt / this.fadeTime);
      const w = smoothstep(0, 1, this.fade);
      for (let i = 0; i < SIZE; i++) out[i] = lerp(this.from[i], pose[i], w);
    } else out.set(pose);

    const b = this.bones;
    this.wagNow = damp(this.wagNow, this.wag, 4, dt);
    this.wagPhase += dt * lerp(4, 15, this.wagNow);
    const wag = Math.sin(this.wagPhase) * this.wagNow * 0.6;
    this.look = damp(this.look, this.lookAt, 4, dt);

    let fl = 0;
    if (this.ground) {
      const at = this.at(DOG.legX, DOG.frontZ), at2 = this.at(-DOG.legX, DOG.hindZ);
      fl = Math.min(0, at, at2);
    }
    this.drop = dt > 0 ? damp(this.drop, fl, 12, dt) : fl;
    const tilt = -Math.atan(this.slope);
    b[D.pelvis].position.set(0, this.rest[0].p[1] + out[S.y] + this.drop, this.rest[0].p[2] + out[S.z]);
    b[D.pelvis].quaternion.setFromEuler(e.set(out[S.pelvis] + tilt * 0.85, wag * -0.08, out[S.roll]));
    b[D.spine].quaternion.setFromEuler(e.set(out[S.spine], 0, 0));
    b[D.chest].quaternion.setFromEuler(e.set(out[S.chest], 0, 0));
    b[D.neck].quaternion.setFromEuler(e.set(out[S.neck] - tilt * 0.3, out[S.neckYaw] + this.look * 0.5, 0));
    b[D.head].quaternion.setFromEuler(e.set(out[S.head] - tilt * 0.3, out[S.headYaw] + this.look * 0.5, out[S.headRoll]));
    b[D.earL].quaternion.setFromEuler(e.set(0, 0, out[S.ears]));
    b[D.earR].quaternion.setFromEuler(e.set(0, 0, -out[S.ears]));
    b[D.tail1].quaternion.setFromEuler(e.set(out[S.tail], wag * 0.5, wag * 0.75));
    b[D.tail2].quaternion.setFromEuler(e.set(out[S.tail2], 0, wag * 0.6));
    b[D.tail3].quaternion.setFromEuler(e.set(out[S.tail3], wag * 0.6, wag * 0.3));

    for (let i = 0; i < 4; i++) this.leg(i, S.paws + i * 4, tilt);
  }

  private at(x: number, z: number): number {
    const o = this.object;
    const c = Math.cos(o.rotation.y), s = Math.sin(o.rotation.y);
    return clamp(this.ground!(o.position.x + c * x + s * z, o.position.z + c * z - s * x) - o.position.y, -0.35, 0.35);
  }

  private leg(i: number, o: number, tilt: number): void {
    const { base, parent, front } = LEGS[i];
    const { bones: b, rest, out } = this;
    // World-of-the-figure transform of the parent bone.
    parentQ.copy(b[D.pelvis].quaternion);
    joint.copy(b[D.pelvis].position);
    if (parent === D.chest) {
      joint.add(v.copy(b[D.spine].position).applyQuaternion(parentQ));
      parentQ.multiply(b[D.spine].quaternion);
      joint.add(v.copy(b[D.chest].position).applyQuaternion(parentQ));
      parentQ.multiply(b[D.chest].quaternion);
    }
    const r = rest[base].p, pr = rest[parent].p;
    joint.add(v.set(r[0] - pr[0], r[1] - pr[1], r[2] - pr[2]).applyQuaternion(parentQ));
    const ground = this.ground ? this.at(out[o], out[o + 2]) : 0;
    q.copy(parentQ).invert();
    v.set(out[o], out[o + 1] + ground, out[o + 2]).sub(joint).applyQuaternion(q);
    solveLeg(b[base], b[base + 1], v, L1, L2, 0, front ? -1 : 1);
    q.copy(parentQ).multiply(b[base].quaternion).multiply(b[base + 1].quaternion).invert();
    q2.setFromEuler(e.set(out[o + 3] + tilt, 0, 0));
    b[base + 2].quaternion.copy(q).multiply(q2);
  }

  dispose(): void {
    this.object.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.skeleton.dispose();
  }
}
