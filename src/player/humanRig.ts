/** Animates one person: picks a clip, cross-fades, layers, then solves the legs. */
import * as THREE from 'three';
import { clamp, damp, lerp, smoothstep } from '../core/noise';
import type { CharacterRig, ExpressionId, RigAnimation } from '../core/types';
import { Face, FaceMesh } from './faceRig';
import { FigureMaterials, Spring, assembleFigure, visibleTriangles, type Grade } from './figure';
import { dance, snowball } from './gestures';
import { B, JOINT, SHIN, THIGH, bonePositions, buildAxeGeometry, buildLanternGeometry, getHumanSpec, type HumanId } from './humanModel';
import { solveLeg } from './ik';
import { sculptHuman } from './modelCache';
import { PLAIN, type Outfit } from './outfit';
import { ATTACK, angleDelta, strideLength } from './movement';
import * as P from './pose';

export type HumanClip = 'idle' | 'gait' | 'scramble' | 'air' | 'slide' | 'roll' | 'die' | 'sit' | 'rise' | 'cheer' | 'dance' | 'snowball';

const LOOKUP: [number, number][] = [
  [B.hips, P.J.hips], [B.spine, P.J.spine], [B.chest, P.J.chest], [B.neck, P.J.neck], [B.head, P.J.head],
  [B.uArmL, P.J.uArmL], [B.lArmL, P.J.lArmL], [B.handL, P.J.handL], [B.uArmR, P.J.uArmR], [B.lArmR, P.J.lArmR], [B.handR, P.J.handR],
];

const v = new THREE.Vector3();
const hip = new THREE.Vector3();
const hipsInv = new THREE.Quaternion();
const q = new THREE.Quaternion();
const q2 = new THREE.Quaternion();
const e = new THREE.Euler();
const pivotEuler = new THREE.Euler(0, 0, 0, 'ZXY');

export type GroundFn = (x: number, z: number) => number;

export class HumanRig implements CharacterRig {
  readonly object: THREE.Group;
  readonly id: HumanId;

  // Driven by the owner (the hero controller) or by play().
  clip: HumanClip = 'idle';
  /** Ground speed in m/s for the gait. */
  speed = 0;
  /** Gait phase, 0..1 over two steps. */
  phase = 0;
  verticalSpeed = 0;
  /** Progress 0..1 of the roll or the collapse. */
  progress = 0;
  /** Seconds since the clip began; the dance and the snowball run on it. */
  moment = 0;
  /** "Reduce motion": smaller movements, no turning round. */
  calm = false;
  /** 0..1 shivering. */
  cold = 0;
  /** Rise of the ground straight ahead (tangent). */
  slope = 0;
  lean = 0;
  bank = 0;
  /** Seconds into an axe strike, or -1. */
  strike = -1;
  lantern = 0;
  /** When set, feet and the resting body follow this ground. */
  ground: GroundFn | null = null;
  onStep: (() => void) | null = null;
  /** The node that carries the world position and heading; the hero sits inside another group. */
  anchor: THREE.Object3D;
  /** Visual height offset against the logical position (vaults, steps). */
  lift = 0;
  time = 0;
  /** 0..1 out of breath: deep fast chest and shoulders. */
  effort = 0;
  /** 0..1 badly hurt: hunched, unsteady, one arm on the ribs. */
  weak = 0;
  /** 0..1 arms up against something close. */
  brace = 0;
  /** 0..1 palms out to a fire. */
  warm = 0;
  /** How much of a look the neck does; the eyes do the rest. */
  headShare = 0.72;
  readonly face: Face;

  private inner: THREE.Group;
  private bones: THREE.Bone[];
  private mesh: THREE.SkinnedMesh;
  private axe: THREE.Mesh | null = null;
  private lamp: THREE.Group | null = null;
  readonly lampPoint = new THREE.Object3D();
  private pose = P.makePose();
  private from = P.makePose();
  private out = P.makePose();
  private fade = 1;
  private fadeTime = 0.15;
  private hipDrop = 0;
  /** How far the whole figure is laid along the slope (sliding), 0..1. */
  private lay = 0;
  private flinchX = new Spring(190, 17);
  private flinchZ = new Spring(190, 17);
  private squash = new Spring(260, 22);
  private hairX = new Spring(60, 6);
  private hairZ = new Spring(60, 6);
  private talk = 0;
  private wave = 0;
  private wantTalk = false;
  /** Raised arm over whatever else is going on. */
  wantWave = false;
  private auto: RigAnimation | null = null;
  private last = new THREE.Vector3(NaN, 0, 0);
  private seed: number;
  private scale: number;
  private shoulder: number;
  private stoop: number;
  private robe: boolean;
  private gaze: THREE.Vector3 | null = null;
  private gazeAngles = { yaw: 0, pitch: 0 };
  private watching = 0;
  private breath = 0;
  private curls = new Float32Array([-9, -9]);

  constructor(id: HumanId, materials: FigureMaterials, grade: Grade, gear: 'none' | 'axe', wear: Outfit = PLAIN) {
    const spec = getHumanSpec(id);
    this.id = id;
    this.scale = spec.scale;
    this.shoulder = spec.shoulder;
    this.stoop = spec.stoop;
    this.robe = spec.robe;
    this.seed = id.length * 7.3 + id.charCodeAt(0);
    this.time = this.seed;
    const sculpt = sculptHuman(id, grade, wear);
    const figure = assembleFigure(`rig:${id}`, sculpt.geometry, materials.body, bonePositions(spec), 1.7);
    this.object = figure.object;
    this.anchor = figure.object;
    this.inner = figure.inner;
    this.bones = figure.bones;
    this.mesh = figure.mesh;
    this.inner.scale.setScalar(this.scale);
    // Slightly large, low-set heads read better at phone size.
    this.bones[B.head].scale.setScalar(spec.head);
    this.bones[B.head].position.y -= (spec.head - 1) * 0.12 + (this.robe ? 0.006 : 0.014);
    this.face = new Face(this.bones, new FaceMesh(sculpt.geometry, sculpt.face, sculpt.shapes), spec.face, id.charCodeAt(0) * 31 + id.length);
    if (gear === 'axe') {
      const { detail } = grade;
      this.axe = new THREE.Mesh(buildAxeGeometry(detail), materials.metal);
      // On phones the axe's shadow is a few pixels and a whole draw call.
      this.axe.castShadow = detail >= 0.5;
      // In the palm, not through the wrist.
      this.axe.position.set(0.021, -0.013, 0.002);
      this.bones[B.handR].add(this.axe);
      this.lamp = new THREE.Group();
      const frame = new THREE.Mesh(buildLanternGeometry(detail), materials.metal);
      const glassGeometry = new THREE.CylinderGeometry(0.036, 0.04, 0.115, 8);
      const glass = new THREE.Mesh(glassGeometry, materials.glow);
      glass.position.y = -0.144;
      this.lampPoint.position.set(0, -0.14, 0.05);
      this.lamp.add(frame, glass, this.lampPoint);
      this.lamp.position.set(0, -0.075, 0.01);
      this.lamp.visible = false;
      this.bones[B.handL].add(this.lamp);
    }
    P.stand(this.out);
    this.update(0);
  }

  get triangles(): number {
    return visibleTriangles(this.mesh);
  }

  setClip(clip: HumanClip, fade = 0.16): void {
    if (clip === this.clip) return;
    this.clip = clip;
    this.from.set(this.out);
    // A finished roll has turned once: treat it as upright again.
    const turn = Math.PI * 2;
    this.from[P.PIVOT] -= Math.round(this.from[P.PIVOT] / turn) * turn;
    this.from[P.PIVOT + 2] -= Math.round(this.from[P.PIVOT + 2] / turn) * turn;
    this.moment = 0;
    this.fade = 0;
    this.fadeTime = fade;
  }

  /** Knocks the upper body: pitch and roll speeds in the figure's own frame. */
  flinch(pitch: number, roll: number): void {
    this.flinchX.v += pitch;
    this.flinchZ.v += roll;
  }

  setExpression(id: ExpressionId, weight = 1): void {
    this.face.mood.set(id, weight);
  }

  /** The point is kept by reference: move it and the eyes follow. */
  setGaze(point: THREE.Vector3 | null): void {
    this.gaze = point;
  }

  /** World position just in front of the lips, for breath. */
  mouth(out: THREE.Vector3): THREE.Vector3 {
    return this.bones[B.head].localToWorld(out.set(0, 0.055, 0.15));
  }

  /** The mouth keeps talking while this is true, whatever the body does. */
  get speaking(): boolean {
    return this.wantTalk;
  }
  set speaking(on: boolean) {
    this.wantTalk = on;
  }

  /** World position of something held in the palm of the left (1) or right (-1) hand. */
  palm(side: 1 | -1, out: THREE.Vector3): THREE.Vector3 {
    return this.bones[side > 0 ? B.handL : B.handR].localToWorld(out.set(-0.055 * side, -0.07, 0.004));
  }

  /** True while the whole body is busy with a gesture from the wardrobe. */
  get showing(): boolean {
    return this.clip === 'dance' || this.clip === 'snowball';
  }

  /** How far the body is turned from the way the figure is placed, 0..pi. */
  get facingAway(): number {
    return Math.abs(angleDelta(0, this.out[P.PIVOT + 2]));
  }

  /** Jumps to the current pose and mood, for stills. */
  settle(): void {
    this.fade = 1;
    this.face.mood.snap();
  }

  land(impact: number): void {
    this.squash.v -= clamp(impact * 0.36, 0, 5.5);
  }

  resetMotion(): void {
    for (const s of [this.flinchX, this.flinchZ, this.squash, this.hairX, this.hairZ]) s.reset();
    this.strike = -1;
    this.lift = 0;
    this.lean = this.bank = 0;
    this.progress = 0;
    this.hipDrop = 0;
    this.last.x = NaN;
    this.clip = 'idle';
    this.fade = 1;
  }

  play(animation: RigAnimation): void {
    this.auto = animation;
    this.wantTalk = animation === 'talk';
    this.wantWave = animation === 'wave';
    if (animation === 'walk' || animation === 'run') this.setClip('gait', 0.25);
    else if (animation === 'sit') this.setClip('sit', 0.45);
    else if (animation === 'die') {
      this.progress = 0;
      this.setClip('die', 0.1);
    } else if (animation === 'attack') {
      this.setClip('idle', 0.15);
      this.strike = 0;
    } else if (animation === 'hurt') {
      this.setClip('idle', 0.12);
      this.flinch(-7, 3);
      this.face.mood.flash('hurt', 1.2, 0.8);
    } else if ((animation === 'talk' || animation === 'wave') && this.clip === 'sit') {
      // Speak or wave without getting up.
    } else this.setClip('idle', 0.3);
  }

  update(dt: number): void {
    this.time += dt;
    this.moment += dt;
    const { pose } = this;
    const o = this.anchor;

    // Root motion, for hair and for rigs moved by someone else.
    if (Number.isNaN(this.last.x)) this.last.copy(o.position);
    v.subVectors(o.position, this.last);
    this.last.copy(o.position);
    const step = dt > 0 ? Math.min(12, Math.hypot(v.x, v.z) / dt) : 0;
    const rise = dt > 0 ? clamp(v.y / dt, -12, 12) : 0;
    if (this.auto) {
      if (this.auto === 'walk' || this.auto === 'run') this.speed = step > 0.1 ? step : this.auto === 'walk' ? 1.4 : 5;
      else if (this.auto === 'die') this.progress = Math.min(1, this.progress + dt / 1.15);
      else if (this.auto === 'attack' && this.strike > ATTACK.duration) this.strike = -1;
      if (this.auto === 'attack' && this.strike >= 0) this.strike += dt;
    }

    const stride = strideLength(this.speed);
    if (this.clip === 'gait' || this.clip === 'scramble') {
      const before = this.phase;
      this.phase += (this.speed / (this.clip === 'scramble' ? 1.15 : stride)) * dt;
      if (this.onStep && (Math.floor(before * 2) !== Math.floor(this.phase * 2))) this.onStep();
      this.phase -= Math.floor(this.phase);
    }

    switch (this.clip) {
      case 'gait': P.gait(pose, this.phase, this.speed, stride / this.scale); break;
      case 'scramble': P.scramble(pose, this.phase, 1.15 / this.scale); break;
      case 'air': P.air(pose, this.verticalSpeed, this.time); break;
      case 'slide': P.slide(pose, this.time); break;
      case 'roll': P.roll(pose, this.progress); break;
      case 'die': P.collapse(pose, this.progress); break;
      case 'sit': P.sit(pose, this.time, this.robe); break;
      case 'rise': P.rise(pose, this.progress); break;
      case 'cheer': P.cheer(pose, this.time, this.progress); break;
      case 'dance': dance(pose, this.moment, this.calm, this.shoulder); break;
      case 'snowball': snowball(pose, this.moment, this.shoulder); break;
      default: P.idle(pose, this.time, this.cold);
    }
    if (!this.axe && this.clip !== 'sit' && !this.showing) pose[P.J.handR] = 0.05;
    pose[P.GRIP_R] = this.axe ? 0.98 : pose[P.GRIP_R];

    // Cross-fade from wherever the figure was.
    const out = this.out;
    if (this.fade < 1) {
      this.fade = Math.min(1, this.fade + dt / this.fadeTime);
      const w = smoothstep(0, 1, this.fade);
      for (let i = 0; i < P.POSE_SIZE; i++) out[i] = lerp(this.from[i], pose[i], w);
    } else out.set(pose);

    // Keep a clean copy for the next fade: layers below must not feed back into it.
    pose.set(out);

    this.talk = damp(this.talk, this.wantTalk ? 1 : 0, 5, dt);
    this.wave = damp(this.wave, this.wantWave ? 1 : 0, 6, dt);
    const breathing = 1 - (this.clip === 'die' ? this.progress : 0);
    this.breath += dt * lerp(1.6, 6.2, Math.max(this.effort, this.cold * 0.35));
    const awake = this.clip !== 'die' && this.clip !== 'roll' && this.clip !== 'rise';
    if (this.weak > 0.01 && awake) P.weakOver(pose, this.time, this.weak, this.clip === 'gait' ? this.phase : -1);
    if (this.brace > 0.01 && awake) P.braceOver(pose, this.brace);
    if (this.warm > 0.01) P.warmOver(pose, this.time, this.warm);
    if (this.effort > 0.01) P.pantOver(pose, this.breath, this.effort * breathing, this.clip === 'idle');
    if (this.cold > 0.01 && this.clip !== 'idle' && awake) P.shiverOver(pose, this.time, this.cold);
    if (this.talk > 0.01) P.talkOver(pose, this.time, this.talk);
    if (this.wave > 0.01) P.waveOver(pose, this.time, this.wave);
    if (this.lantern > 0.01) P.lanternOver(pose, Math.sin(this.time * 2.2), this.lantern * (awake ? 1 : 0));
    if (this.strike >= 0) P.strikeOver(pose, this.strike, ATTACK.windUp, ATTACK.activeEnd, ATTACK.duration);

    const upright = pose[P.FOLLOW];
    const fx = this.flinchX.update(0, dt), fz = this.flinchZ.update(0, dt);
    pose[P.J.hips] += this.lean * 0.5 + this.slope * 0.22 * upright + fx * 0.35;
    pose[P.J.spine] += this.lean * 0.5 + this.stoop + this.slope * 0.12 * upright + fx * 0.5;
    pose[P.J.chest] += fx * 0.5;
    pose[P.J.head] += fx * 0.7 - this.stoop * 0.6;
    pose[P.J.hips + 2] += this.bank * 0.6 + fz * 0.3;
    pose[P.J.spine + 2] += this.bank * 0.4 + fz * 0.5;
    pose[P.J.chest + 2] += fz * 0.4;
    pose[P.J.head + 2] += fz * 0.5 - this.bank * 0.5;
    if (this.lantern > 0.3) pose[P.GRIP_L] = 0.98;
    pose[P.J.uArmL + 2] += Math.abs(fx) * 0.8;
    pose[P.J.uArmR + 2] -= Math.abs(fx) * 0.8;
    this.look(dt);
    const squash = clamp(this.squash.update(0, dt), -0.32, 0.05);
    pose[P.HIP + 1] += squash;
    pose[P.J.spine] -= squash * 0.9;
    pose[P.J.head] += squash * 0.5;
    pose[P.J.uArmL + 2] -= squash * 0.8;
    pose[P.J.uArmR + 2] += squash * 0.8;

    this.apply(dt, step, rise);
  }

  /** Turns head and eyes to the gaze point and keeps the face alive. */
  private look(dt: number): void {
    const { pose, face } = this;
    const able = this.clip !== 'die' && this.clip !== 'roll' && this.clip !== 'rise';
    this.watching = damp(this.watching, this.gaze && able ? 1 : 0, 5, dt);
    let to: { yaw: number; pitch: number } | null = null;
    if (this.gaze && able) {
      const o = this.anchor;
      const eyes = 1.6 * this.scale + pose[P.HIP + 1];
      const dx = this.gaze.x - o.position.x, dz = this.gaze.z - o.position.z;
      const turn = pose[P.PIVOT + 2] + pose[P.J.hips + 1] + pose[P.J.spine + 1] + pose[P.J.chest + 1];
      to = this.gazeAngles;
      to.yaw = angleDelta(o.rotation.y + turn, Math.atan2(dx, dz));
      to.pitch = Math.atan2(o.position.y + eyes - this.gaze.y, Math.max(0.3, Math.hypot(dx, dz)));
      const nod = pose[P.J.hips] + pose[P.J.spine] + pose[P.J.chest];
      to.pitch -= nod;
    }
    // Watching something replaces the idle looking about.
    const keep = 1 - this.watching * 0.85;
    pose[P.J.neck + 1] *= keep;
    pose[P.J.head + 1] *= keep;
    face.talk = this.talk;
    face.breath = this.breath;
    face.pant = this.effort;
    face.shiver = this.cold;
    face.shut = this.clip === 'die' || this.clip === 'rise' ? smoothstep(0.55, 0.9, this.progress) : 0;
    face.update(dt, to, this.headShare);
    pose[P.J.neck + 1] += face.head.yaw * 0.42;
    pose[P.J.head + 1] += face.head.yaw * 0.58;
    pose[P.J.neck] += face.head.pitch * 0.35;
    pose[P.J.head] += face.head.pitch * 0.65;
    // A slight tilt keeps a look from being robotic.
    pose[P.J.head + 2] -= face.head.yaw * 0.09;
  }

  private fingers(): void {
    const { pose, bones } = this;
    for (let side = 1; side >= -1; side -= 2) {
      const curl = pose[side > 0 ? P.GRIP_L : P.GRIP_R];
      // A hand that holds still costs nothing.
      const h = side > 0 ? 0 : 1;
      if (Math.abs(curl - this.curls[h]) < 0.012) continue;
      this.curls[h] = curl;
      const f = side > 0 ? B.fingersL : B.fingersR, t = side > 0 ? B.tipsL : B.tipsR, th = side > 0 ? B.thumbL : B.thumbR;
      bones[f].quaternion.setFromEuler(e.set(0, 0, -side * curl * 1.45));
      bones[t].quaternion.setFromEuler(e.set(0, 0, -side * curl * 1.7));
      bones[th].quaternion.setFromEuler(e.set(curl * 0.35, 0, -side * (0.12 + curl * 0.5)));
    }
  }

  private apply(dt: number, step: number, rise: number): void {
    const { pose, bones } = this;
    const s = this.scale;
    for (let i = 0; i < LOOKUP.length; i++) {
      const j = LOOKUP[i][1];
      bones[LOOKUP[i][0]].quaternion.setFromEuler(e.set(pose[j], pose[j + 1], pose[j + 2]));
    }

    this.fingers();

    // Ground under each foot, relative to the figure's origin.
    let left = 0, right = 0, tiltX = 0, tiltZ = 0;
    this.lay = damp(this.lay, this.clip === 'slide' ? 0.85 : 0, 10, dt);
    const follow = pose[P.FOLLOW] * (1 - this.lay);
    if (this.ground) {
      const g = this.ground;
      if (follow > 0.01) {
        // A body turned on the spot has its boots elsewhere than the figure's own frame says.
        const c = Math.cos(pose[P.PIVOT + 2]), n = Math.sin(pose[P.PIVOT + 2]);
        left = this.under(g, c * pose[P.FOOT_L] + n * pose[P.FOOT_L + 2], c * pose[P.FOOT_L + 2] - n * pose[P.FOOT_L]) * follow;
        right = this.under(g, c * pose[P.FOOT_R] + n * pose[P.FOOT_R + 2], c * pose[P.FOOT_R + 2] - n * pose[P.FOOT_R]) * follow;
      }
      if (this.clip === 'die' || this.clip === 'rise') {
        const k = 1 - follow;
        tiltX = -Math.atan((this.under(g, 0, 0.7) - this.under(g, 0, -0.4)) / 1.1) * k;
        tiltZ = Math.atan((this.under(g, 0.35, 0.3) - this.under(g, -0.35, 0.3)) / 0.7) * k;
      }
    }
    tiltX -= Math.atan(this.slope) * this.lay;
    this.hipDrop = dt > 0 ? damp(this.hipDrop, Math.min(0, left, right), 14, dt) : Math.min(0, left, right);
    const footPitch = Math.atan(this.slope) * follow;

    const hips = bones[B.hips];
    hips.position.set(pose[P.HIP], JOINT.hipY + pose[P.HIP + 1] + this.hipDrop, pose[P.HIP + 2]);
    hipsInv.copy(hips.quaternion).invert();
    this.leg(P.FOOT_L, left, 1, B.uLegL, footPitch);
    this.leg(P.FOOT_R, right, -1, B.uLegR, footPitch);

    // Whole-body turn about a point above the feet (rolls, lying down).
    const inner = this.inner;
    pivotEuler.set(pose[P.PIVOT] + tiltX, pose[P.PIVOT + 2], pose[P.PIVOT + 1] + tiltZ, 'ZXY');
    inner.quaternion.setFromEuler(pivotEuler);
    v.set(0, pose[P.PIVOT + 5], 0);
    inner.position.copy(v).negate().applyQuaternion(inner.quaternion).add(v);
    inner.position.y += pose[P.PIVOT + 3];
    inner.position.z += pose[P.PIVOT + 4];
    inner.position.multiplyScalar(s);
    inner.position.y += this.lift;

    // Hair streams with speed and settles when still.
    const bodyPitch = pose[P.J.hips] + pose[P.J.spine] + pose[P.J.chest] + pose[P.J.neck] + pose[P.J.head];
    const flutter = Math.sin(this.time * 13) * step * 0.012;
    const hx = this.hairX.update(clamp(step * 0.085 - rise * 0.09 - bodyPitch * 0.55, -0.35, 1.25) + flutter, dt);
    const hz = this.hairZ.update(clamp(-pose[P.J.head + 1] * 0.2, -0.3, 0.3) + Math.sin(this.time * 9) * step * 0.012, dt);
    bones[B.dangle1].quaternion.setFromEuler(e.set(clamp(hx, -0.35, 1.3), 0, clamp(hz, -0.4, 0.5)));
    bones[B.dangle2].quaternion.setFromEuler(e.set(clamp(hx * 0.6, -0.3, 0.9), 0, hz * 0.5));

    if (this.lamp) {
      this.lamp.visible = this.lantern > 0.05;
      if (this.lamp.visible) {
        // Hang straight down whatever the hand does.
        q.copy(inner.quaternion).multiply(hips.quaternion).multiply(bones[B.spine].quaternion).multiply(bones[B.chest].quaternion)
          .multiply(bones[B.uArmL].quaternion).multiply(bones[B.lArmL].quaternion).multiply(bones[B.handL].quaternion).invert();
        q2.setFromEuler(e.set(Math.sin(this.time * 3.1) * 0.08 + step * 0.03, 0, Math.sin(this.time * 2.3) * 0.08));
        this.lamp.quaternion.copy(q).multiply(q2);
      }
    }
  }

  /** Height of the ground at a point of the figure's own frame, against its origin. */
  private under(g: GroundFn, x: number, z: number): number {
    const o = this.anchor, s = this.scale;
    if (o.rotation.y !== this.heading) {
      this.heading = o.rotation.y;
      this.headCos = Math.cos(this.heading);
      this.headSin = Math.sin(this.heading);
    }
    const c = this.headCos, sn = this.headSin;
    return clamp((g(o.position.x + (c * x + sn * z) * s, o.position.z + (c * z - sn * x) * s) - o.position.y) / s, -0.4, 0.4);
  }
  private heading = NaN;
  private headCos = 1;
  private headSin = 0;

  private leg(f: number, ground: number, side: 1 | -1, base: number, footPitch: number): void {
    const { pose, bones } = this;
    const hips = bones[B.hips];
    hip.set(JOINT.hipX * side, JOINT.thighY - JOINT.hipY, 0).applyQuaternion(hips.quaternion).add(hips.position);
    v.set(pose[f], pose[f + 1] + ground, pose[f + 2]).sub(hip).applyQuaternion(hipsInv);
    solveLeg(bones[base], bones[base + 1], v, THIGH, SHIN, pose[f + 5], 1);
    q.copy(hips.quaternion).multiply(bones[base].quaternion).multiply(bones[base + 1].quaternion).invert();
    q2.setFromEuler(e.set(pose[f + 3] - footPitch, pose[f + 4], 0, 'YXZ'));
    e.order = 'XYZ';
    bones[base + 2].quaternion.copy(q).multiply(q2);
  }

  dispose(): void {
    this.object.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.skeleton.dispose();
    this.axe?.geometry.dispose();
    this.lamp?.traverse((child) => (child as THREE.Mesh).geometry?.dispose());
  }
}
