/** Animates Sheru: idle, sit, walk, trot, gallop, wag, plus simple reactions. */
import * as THREE from 'three';
import { clamp, damp, lerp, smoothstep } from '../core/noise';
import type { CharacterRig, ExpressionId, RigAnimation } from '../core/types';
import { D, DOG, buildDogGeometry, dogBonePositions } from './dogModel';
import { Pace } from './attention';
import { ExpressionMixer, EyeLife, F, splitGaze, type GazeSplit } from './expression';
import { FigureMaterials, assembleFigure, visibleTriangles, type Grade } from './figure';
import type { GroundFn } from './humanRig';
import { solveLeg } from './ik';
import { angleDelta } from './movement';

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
  readonly mood = new ExpressionMixer();
  /** Face updates per second (see attention.ts). */
  faceRate = Infinity;
  private facePace = new Pace(0.5);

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
  private eyes = new EyeLife(977);
  private gaze: THREE.Vector3 | null = null;
  private split: GazeSplit = { headYaw: 0, headPitch: 0, eyeYaw: 0, eyePitch: 0 };
  private lookYaw = 0;
  private lookPitch = 0;
  private pantPhase = 0;
  private auto: RigAnimation | null = null;
  private autoTime = 0;
  private last = new THREE.Vector3(NaN, 0, 0);
  private drop = 0;
  /** What the mood does to ears and tail; reused. */
  private signs = { ears: 0, earsFlat: 0, tail: 0, wag: -1 };

  constructor(materials: FigureMaterials, grade: Grade) {
    const figure = assembleFigure('rig:sheru', buildDogGeometry(grade.detail, grade.fit), materials.body, this.rest, 1.2);
    figure.mesh.boundingSphere!.center.y = 0.5;
    this.object = figure.object;
    this.inner = figure.inner;
    this.bones = figure.bones;
    this.mesh = figure.mesh;
    // A big head on a big ruff.
    this.bones[D.head].scale.setScalar(1.12);
    this.write(this.out);
    this.update(0);
  }

  get triangles(): number {
    return visibleTriangles(this.mesh);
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

  setExpression(id: ExpressionId, weight = 1): void {
    this.mood.set(id, weight);
  }

  setGaze(point: THREE.Vector3 | null): void {
    this.gaze = point;
  }

  settle(): void {
    this.fade = 1;
    this.mood.snap();
  }

  /** Ears, brows, eyes, jaw and tail say what a mouth cannot. */
  private express(frame: number): typeof this.signs {
    const dt = this.facePace.step(frame, this.faceRate);
    if (dt < 0) return this.signs;
    const b = this.bones;
    const w = this.mood.update(dt);
    const id = this.mood.id, k = this.mood.weight;
    this.eyes.update(dt, id === 'focused' || id === 'angry' ? 1 : 0, 0.8);
    const lying = this.clip === 'lie' ? 1 : 0;
    // A happy dog and a tired dog both pant.
    const running = this.clip === 'gait' ? smoothstep(2, 6, this.speed) : 0;
    const pant = Math.max(id === 'joy' ? 0.85 * k : 0, id === 'exhausted' ? k : 0, id === 'strained' ? 0.7 * k : 0, id === 'calm' ? 0.25 * k : 0, running * 0.8);
    this.pantPhase += dt * lerp(9, 17, pant);
    const teeth = id === 'angry' ? k : id === 'hurt' ? 0.5 * k : 0;
    const jaw = pant * (0.3 + 0.09 * Math.sin(this.pantPhase)) + teeth * 0.16 + (id === 'hurt' ? 0.1 * k : 0) + 0.02;
    b[D.jaw].quaternion.setFromEuler(e.set(jaw, 0, 0));
    const inner = w[F.browIn] * 0.013 - w[F.browDown] * 0.007 + w[F.browOut] * 0.004;
    const angry = w[F.browDown] - w[F.browIn];
    const blink = Math.max(this.eyes.blink, lying);
    const open = lerp(Math.max(-0.05, 0.5 + (w[F.lidUp] > 0 ? w[F.lidUp] * 0.25 : w[F.lidUp] * 0.6) - w[F.lidLow] * 0.12), -0.62, blink);
    for (let s = 1; s >= -1; s -= 2) {
      const brow = s > 0 ? D.browL : D.browR, eye = s > 0 ? D.eyeL : D.eyeR, lid = s > 0 ? D.lidL : D.lidR;
      const r = this.rest[brow].p, h = this.rest[D.head].p;
      b[brow].position.set(r[0] - h[0], r[1] - h[1] + inner, r[2] - h[2] + inner * 0.2);
      b[brow].quaternion.setFromEuler(e.set(0, 0, s * angry * 0.4));
      b[eye].quaternion.setFromEuler(e.set(this.split.eyePitch + this.eyes.pitch, this.split.eyeYaw + this.eyes.yaw, 0));
      b[lid].quaternion.setFromEuler(e.set(-open, 0, s * clamp(angry * 0.3 - w[F.browIn] * 0.2, -0.3, 0.3)));
    }
    const back = Math.max(id === 'afraid' ? k : 0, id === 'hurt' ? k : 0, id === 'angry' ? 0.6 * k : 0, id === 'exhausted' ? 0.4 * k : 0, id === 'cold' ? 0.5 * k : 0);
    const alert = id === 'focused' ? k : id === 'joy' ? 0.45 * k : 0;
    const tuck = id === 'afraid' ? k : id === 'hurt' ? 0.8 * k : id === 'cold' ? 0.45 * k : id === 'exhausted' ? 0.35 * k : 0;
    const { signs } = this;
    signs.ears = alert * 0.2 - back * 0.1;
    signs.earsFlat = back * 0.75 - alert * 0.25;
    signs.tail = -tuck * 1.5;
    signs.wag = id === 'joy' ? k : id === 'calm' ? 0.25 * k : -1;
    return signs;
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
    const face = this.express(dt);
    this.wagNow = damp(this.wagNow, face.wag >= 0 ? Math.max(this.wag, face.wag) : this.wag, 4, dt);
    this.wagPhase += dt * lerp(4, 15, this.wagNow);
    const wag = Math.sin(this.wagPhase) * this.wagNow * 0.6;
    if (this.gaze && this.clip !== 'lie') {
      const g = this.gaze;
      const dx = g.x - o.position.x, dz = g.z - o.position.z;
      splitGaze(angleDelta(o.rotation.y, Math.atan2(dx, dz)), Math.atan2(o.position.y + 0.9 + out[S.y] * 0.4 - g.y, Math.max(0.4, Math.hypot(dx, dz) - 0.45)), this.split, 0.85);
      // Being watched back replaces the idle looking about.
      out[S.headYaw] *= 0.2;
      out[S.neckYaw] *= 0.2;
    } else this.split.headYaw = this.split.headPitch = this.split.eyeYaw = this.split.eyePitch = 0;
    this.lookYaw = damp(this.lookYaw, this.split.headYaw, 5, dt);
    this.lookPitch = damp(this.lookPitch, this.split.headPitch, 5, dt);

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
    b[D.neck].quaternion.setFromEuler(e.set(out[S.neck] - tilt * 0.3 + this.lookPitch * 0.45, out[S.neckYaw] + this.lookYaw * 0.5, 0));
    b[D.head].quaternion.setFromEuler(e.set(out[S.head] - tilt * 0.3 + this.lookPitch * 0.55, out[S.headYaw] + this.lookYaw * 0.5, out[S.headRoll]));
    b[D.earL].quaternion.setFromEuler(e.set(face.earsFlat * -0.5, 0, out[S.ears] * 0.7 + face.ears - face.earsFlat * 0.12));
    b[D.earR].quaternion.setFromEuler(e.set(face.earsFlat * -0.5, 0, -out[S.ears] * 0.7 - face.ears + face.earsFlat * 0.12));
    b[D.tail1].quaternion.setFromEuler(e.set(out[S.tail] + face.tail, wag * 0.5, wag * 0.75));
    b[D.tail2].quaternion.setFromEuler(e.set(out[S.tail2] + face.tail * 0.3, 0, wag * 0.6));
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
