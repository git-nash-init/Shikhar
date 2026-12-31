/**
 * Moves the skin of a face. Displacements are worked out once per figure; each
 * frame only the muscles in use are added up and only the face part of the vertex
 * buffer is sent to the GPU, so no morph textures or extra shaders are needed.
 */
import * as THREE from 'three';
import { clamp, damp, lerp } from '../core/noise';
import type { ExpressionId } from '../core/types';
import { Pace } from './attention';
import { CHANNELS, ExpressionMixer, EyeLife, F, FACE_SIZE, splitGaze, talkMouth, type FaceWeights, type GazeSplit } from './expression';
import { HEAD, drawDown, drawUp, muscle, type FaceSpec } from './faceShape';
import { smoothNormals, type FaceData } from './meshBuilder';
import { B, EYE_STRETCH, EYE_TALL } from './skeleton';

export interface Shape {
  /** Vertices this muscle touches. */
  at: Uint16Array;
  /** Six numbers per vertex: position and normal change. */
  d: Float32Array;
}

/** Works out what each muscle does to this face. Pauses now and then, like all of sculpting (see modelCache.ts). */
export function* buildShapes(spec: FaceSpec, face: FaceData): Generator<void, Shape[]> {
  const count = face.tags.length;
  const pos = new Float32Array(face.pos.length);
  const nor = new Float32Array(face.nor.length);
  const base = new Float32Array(face.nor.length);
  // Rest normals from the same routine, so the differences are exact.
  smoothNormals(face.pos, base, face.idx, 0, 0, face.idx.length, face.weld);
  const out: [number, number, number] = [0, 0, 0];
  const made: Shape[] = [];
  for (const channel of CHANNELS) {
    if (made.length > 0) yield;
    for (let i = 0; i < count; i++) {
      const o = i * 3;
      const y = drawDown(face.pos[o + 1] - HEAD[1]);
      muscle(spec, channel, face.pos[o] - HEAD[0], y, face.pos[o + 2] - HEAD[2], face.tags[i], out);
      pos[o] = face.pos[o] + out[0];
      pos[o + 1] = drawUp(y + out[1]) + HEAD[1];
      pos[o + 2] = face.pos[o + 2] + out[2];
    }
    smoothNormals(pos, nor, face.idx, 0, 0, face.idx.length, face.weld);
    const at: number[] = [], d: number[] = [];
    for (let i = 0; i < count; i++) {
      const o = i * 3;
      const six = [pos[o] - face.pos[o], pos[o + 1] - face.pos[o + 1], pos[o + 2] - face.pos[o + 2], nor[o] - base[o], nor[o + 1] - base[o + 1], nor[o + 2] - base[o + 2]];
      if (Math.abs(six[0]) + Math.abs(six[1]) + Math.abs(six[2]) > 5e-5 || Math.abs(six[3]) + Math.abs(six[4]) + Math.abs(six[5]) > 0.02) {
        at.push(i);
        d.push(...six);
      }
    }
    made.push({ at: new Uint16Array(at), d: new Float32Array(d) });
  }
  return made;
}

export class FaceMesh {
  private applied = new Float32Array(CHANNELS.length);
  private position: THREE.BufferAttribute;
  private normal: THREE.BufferAttribute;

  constructor(geometry: THREE.BufferGeometry, private face: FaceData, private shapes: Shape[]) {
    this.position = geometry.getAttribute('position') as THREE.BufferAttribute;
    this.normal = geometry.getAttribute('normal') as THREE.BufferAttribute;
    this.position.setUsage(THREE.DynamicDrawUsage);
    this.normal.setUsage(THREE.DynamicDrawUsage);
  }

  /** Only the face's stretch of the buffer; the range object is kept and reused. */
  private send(attribute: THREE.BufferAttribute, start: number): void {
    if (attribute.updateRanges.length === 0) attribute.addUpdateRange(start, this.face.pos.length);
    attribute.needsUpdate = true;
  }

  /** Returns true when the skin really changed. */
  apply(weights: FaceWeights): boolean {
    const { applied, face, shapes } = this;
    let moved = 0;
    for (let k = 0; k < shapes.length; k++) moved = Math.max(moved, Math.abs(weights[k] - applied[k]));
    // Below about a tenth of a millimetre nobody can tell.
    if (moved < 0.006) return false;
    const p = this.position.array as Float32Array, n = this.normal.array as Float32Array;
    const o = face.vStart * 3;
    p.set(face.pos, o);
    n.set(face.nor, o);
    for (let k = 0; k < shapes.length; k++) {
      const w = weights[k];
      applied[k] = w;
      if (w < 0.004) continue;
      const { at, d } = shapes[k];
      for (let i = 0, q = 0; i < at.length; i++, q += 6) {
        const v = o + at[i] * 3;
        p[v] += d[q] * w;
        p[v + 1] += d[q + 1] * w;
        p[v + 2] += d[q + 2] * w;
        n[v] += d[q + 3] * w;
        n[v + 1] += d[q + 4] * w;
        n[v + 2] += d[q + 5] * w;
      }
    }
    this.send(this.position, o);
    this.send(this.normal, o);
    return true;
  }
}

const e = new THREE.Euler();

/** Moods that hold the eyes wide or fixed: they blink less. */
const STARE: Partial<Record<ExpressionId, number>> = { afraid: 1, angry: 0.9, focused: 0.8 };
const CLOSED = 0.1;

/** Everything above the collar: mood, blinking, eyes and lids, speech, breath. */
export class Face {
  readonly mood = new ExpressionMixer();
  /** 0..1 speaking. */
  talk = 0;
  /** 0..1 panting: the mouth follows the breath. */
  pant = 0;
  /** Breath phase in radians, shared with the chest. */
  breath = 0;
  /** 0..1 teeth chattering. */
  shiver = 0;
  /** Eyes shut for good (the fallen). */
  shut = 0;
  /** Head turn the gaze asks for; the rig adds it to the pose. */
  readonly head = { yaw: 0, pitch: 0 };
  private eyes: EyeLife;
  private weights: FaceWeights = new Float32Array(FACE_SIZE);
  private split: GazeSplit = { headYaw: 0, headPitch: 0, eyeYaw: 0, eyePitch: 0 };
  private eyeYaw = 0;
  private eyePitch = 0;
  private time = 0;
  private spec: FaceSpec;
  /** Updates per second; the owner sets it from what the camera sees (see attention.ts). */
  rate = Infinity;
  private pace = new Pace();
  private shutShown = -1;

  constructor(private bones: THREE.Bone[], private skin: FaceMesh, spec: FaceSpec, seed: number) {
    this.spec = spec;
    this.eyes = new EyeLife(seed);
    for (const [socket, side] of [[B.socketL, 1], [B.socketR, -1]] as const) {
      bones[socket].scale.set(EYE_STRETCH, EYE_TALL, 1);
      bones[socket].quaternion.setFromEuler(e.set(0, 0, spec.slant * side));
    }
  }

  /**
   * `yaw`/`pitch` to the thing looked at in the figure's frame, or null to look
   * wherever the head points. The head always turns; skin, eyes and lids follow at
   * `rate`, because they are most of the cost and can only be seen from close by.
   */
  update(frame: number, gaze: { yaw: number; pitch: number } | null, headShare: number): void {
    const { split } = this;
    if (gaze) splitGaze(gaze.yaw, gaze.pitch, split, headShare);
    else split.headYaw = split.headPitch = split.eyeYaw = split.eyePitch = 0;
    this.head.yaw = damp(this.head.yaw, split.headYaw, 5.5, frame);
    this.head.pitch = damp(this.head.pitch, split.headPitch, 5.5, frame);
    this.time += frame;
    // The eyes of the fallen close even when nobody is near.
    const closing = this.shut !== this.shutShown && (this.shut === 0 || this.shut === 1);
    const dt = this.pace.step(frame, closing ? Infinity : this.rate);
    if (dt < 0) return;
    if (closing) this.shutShown = this.shut;

    const { mood, eyes, weights: w } = this;
    w.set(mood.update(dt));
    if (this.talk > 0.01) talkMouth(this.time, w, this.talk);
    if (this.pant > 0.01) {
      const out = 0.5 + 0.5 * Math.sin(this.breath);
      w[F.jaw] = Math.max(w[F.jaw], (0.2 + 0.4 * out) * this.pant);
      w[F.pucker] += 0.3 * out * this.pant;
    }
    if (this.shiver > 0.01) w[F.jaw] += (0.06 + 0.06 * Math.sin(this.time * 57)) * this.shiver;
    for (let i = 0; i < CHANNELS.length; i++) w[i] = clamp(w[i], 0, 1);
    this.skin.apply(w);

    eyes.update(dt, STARE[mood.id] ?? 0, gaze ? 0.6 : 1.3);
    // Eyes jump ahead of the head and settle back as it arrives.
    const lead = gaze ? clamp(split.headYaw - this.head.yaw, -0.4, 0.4) : 0;
    this.eyeYaw = damp(this.eyeYaw, clamp(split.eyeYaw + lead + eyes.yaw, -0.55, 0.55), 26, dt);
    this.eyePitch = damp(this.eyePitch, clamp(split.eyePitch + eyes.pitch, -0.36, 0.36), 26, dt);
    this.lids(w, Math.max(eyes.blink, this.shut));
  }

  private lids(w: FaceWeights, blink: number): void {
    const { bones, spec } = this;
    const up = w[F.lidUp];
    const open = Math.max(-0.1, 0.36 + spec.lid * 0.5 + (up > 0 ? up * 0.2 : up * 0.42) - this.eyePitch * 0.55);
    const low = 0.38 - w[F.lidLow] * 0.24 + this.eyePitch * 0.25;
    const upper = -lerp(open, -CLOSED, blink), lower = lerp(low, CLOSED + 0.02, blink * 0.8);
    const tilt = w[F.lidTilt] * 0.2 * (1 - blink);
    e.set(this.eyePitch, this.eyeYaw, 0, 'YXZ');
    bones[B.eyeL].quaternion.setFromEuler(e);
    bones[B.eyeR].quaternion.setFromEuler(e);
    e.order = 'XYZ';
    bones[B.lidUpL].quaternion.setFromEuler(e.set(upper, 0, tilt));
    bones[B.lidUpR].quaternion.setFromEuler(e.set(upper, 0, -tilt));
    bones[B.lidLowL].quaternion.setFromEuler(e.set(lower, 0, -tilt * 0.25));
    bones[B.lidLowR].quaternion.setFromEuler(e.set(lower, 0, tilt * 0.25));
  }
}
