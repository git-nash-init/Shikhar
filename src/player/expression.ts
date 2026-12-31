/**
 * What a face does, as numbers: which muscles each expression uses, how moods
 * blend, when the eyes blink and where they may look. No three.js in here.
 */
import { clamp, damp } from '../core/noise';
import { Rng } from '../core/rng';
import type { ExpressionId } from '../core/types';

/** Shapes the skin can take; each is a displacement of the face mesh (see faceShape.ts). */
export const CHANNELS = ['jaw', 'smile', 'smirk', 'frown', 'wide', 'teeth', 'pucker', 'press', 'browIn', 'browOut', 'browDown', 'cheek', 'sneer', 'puff'] as const;
export type Channel = (typeof CHANNELS)[number];
/** Eyelids are bones: how far the upper lid lifts (-1 shut, 1 wide), the lower one rises, and the slant (+ angry, - sad). */
export const LIDS = ['lidUp', 'lidLow', 'lidTilt'] as const;
export const FACE_KEYS = [...CHANNELS, ...LIDS] as const;
export type FaceKey = (typeof FACE_KEYS)[number];
export const FACE_SIZE = FACE_KEYS.length;
export type FaceWeights = Float32Array;
export const F = Object.fromEntries(FACE_KEYS.map((key, i) => [key, i])) as Record<FaceKey, number>;

const TABLE: Record<ExpressionId, Partial<Record<FaceKey, number>>> = {
  neutral: {},
  focused: { browDown: 0.62, press: 0.55, lidUp: -0.16, lidLow: 0.38, lidTilt: 0.35, cheek: 0.1 },
  strained: { browDown: 0.85, teeth: 0.9, wide: 0.6, jaw: 0.08, sneer: 0.45, cheek: 0.7, lidUp: -0.42, lidLow: 0.7, lidTilt: 0.35 },
  hurt: { browIn: 0.75, browDown: 0.6, teeth: 0.75, wide: 0.45, jaw: 0.42, sneer: 0.6, cheek: 0.9, lidUp: -0.8, lidLow: 0.85 },
  afraid: { browIn: 1, browOut: 0.6, lidUp: 0.95, lidLow: -0.2, jaw: 0.42, frown: 0.45, wide: 0.35, lidTilt: -0.2 },
  cold: { browIn: 0.65, browDown: 0.35, press: 0.35, frown: 0.45, wide: 0.15, cheek: 0.35, lidUp: -0.3, lidLow: 0.5, lidTilt: -0.25 },
  exhausted: { browIn: 0.7, jaw: 0.55, frown: 0.25, lidUp: -0.52, lidLow: 0.15, lidTilt: -0.4 },
  joy: { smile: 1, jaw: 0.3, teeth: 0.55, cheek: 0.85, browOut: 0.45, browIn: 0.2, lidUp: -0.22, lidLow: 0.55 },
  angry: { browDown: 1, sneer: 0.85, teeth: 0.55, frown: 0.45, jaw: 0.12, wide: 0.2, lidUp: 0.05, lidLow: 0.35, lidTilt: 1 },
  calm: { smile: 0.38, cheek: 0.16, lidUp: -0.2, lidLow: 0.14 },
};

export const EXPRESSIONS = Object.keys(TABLE) as ExpressionId[];

const packed = new Map<ExpressionId, FaceWeights>();
export function expressionWeights(id: ExpressionId): FaceWeights {
  const known = packed.get(id);
  if (known) return known;
  const out = new Float32Array(FACE_SIZE);
  // Rigs must survive names they do not know: those read as neutral.
  for (const [key, value] of Object.entries(TABLE[id] ?? {})) out[F[key as FaceKey]] = value;
  packed.set(id, out);
  return out;
}

/** Adds `weight` of an expression to `out`. */
export function addExpression(out: FaceWeights, id: ExpressionId, weight: number): void {
  const w = expressionWeights(id);
  for (let i = 0; i < FACE_SIZE; i++) out[i] += w[i] * weight;
}

export function clampFace(out: FaceWeights): void {
  for (let i = 0; i < FACE_SIZE; i++) out[i] = clamp(out[i], i >= CHANNELS.length ? -1 : 0, i === F.lidUp ? 1.1 : 1);
}

/** How quickly each face arrives, per second. Pain and fear are fast, moods drift. */
const ATTACK: Partial<Record<ExpressionId, number>> = { hurt: 24, afraid: 13, angry: 14, joy: 7, strained: 8 };

/** Holds the current mood and eases every muscle towards it; a flash rides on top and fades. */
export class ExpressionMixer {
  readonly now: FaceWeights = new Float32Array(FACE_SIZE);
  id: ExpressionId = 'neutral';
  weight = 0;
  private flashId: ExpressionId = 'hurt';
  private flashLevel = 0;
  private flashFade = 2;
  private goal: FaceWeights = new Float32Array(FACE_SIZE);

  set(id: ExpressionId, weight = 1): void {
    this.id = id;
    this.weight = clamp(weight, 0, 1);
  }

  /** A sharp reaction that takes over at once and then lets the mood back in. */
  flash(id: ExpressionId, level = 1, seconds = 0.6): void {
    if (level < this.flashLevel) return;
    this.flashId = id;
    this.flashLevel = clamp(level, 0, 1.4);
    this.flashFade = 1 / Math.max(0.05, seconds);
  }

  get flashing(): number {
    return Math.min(1, this.flashLevel);
  }

  update(dt: number): FaceWeights {
    const { goal, now } = this;
    const f = Math.min(1, this.flashLevel);
    goal.fill(0);
    addExpression(goal, this.id, this.weight * (1 - f));
    if (f > 0) addExpression(goal, this.flashId, f);
    clampFace(goal);
    const rate = Math.max(ATTACK[this.id] ?? 5, f > 0.4 ? (ATTACK[this.flashId] ?? 10) : 0);
    for (let i = 0; i < FACE_SIZE; i++) now[i] = damp(now[i], goal[i], rate, dt);
    this.flashLevel = Math.max(0, this.flashLevel - this.flashFade * dt);
    return now;
  }

  snap(): void {
    this.flashLevel = 0;
    this.now.fill(0);
    addExpression(this.now, this.id, this.weight);
    clampFace(this.now);
  }
}

/** Eyelid closure 0..1 over a blink: down fast, up slower. */
export function blinkCurve(t: number): number {
  if (t <= 0 || t >= 0.21) return 0;
  return t < 0.07 ? t / 0.07 : t < 0.1 ? 1 : 1 - (t - 0.1) / 0.11;
}

/** Blinks and the tiny restless jumps of the eyes. Seeded, so a run replays the same. */
export class EyeLife {
  blink = 0;
  /** Saccade offset in radians. */
  yaw = 0;
  pitch = 0;
  private rng: Rng;
  private nextBlink: number;
  private blinkTime = 1;
  private nextJump = 0.4;

  constructor(seed: number) {
    this.rng = new Rng(seed);
    this.nextBlink = this.rng.range(0.8, 3);
  }

  /** `calm` 0..1 slows blinking down; frightened or focused people stare. */
  update(dt: number, stare: number, spread = 1): void {
    this.nextBlink -= dt;
    this.blinkTime += dt;
    if (this.nextBlink <= 0) {
      this.blinkTime = 0;
      // Now and then a double blink.
      this.nextBlink = this.rng.chance(0.16) ? 0.26 : this.rng.range(1.7, 5.2) * (1 + stare * 0.9);
    }
    this.blink = blinkCurve(this.blinkTime);
    this.nextJump -= dt;
    if (this.nextJump <= 0) {
      this.nextJump = this.rng.range(0.35, 1.9);
      this.yaw = this.rng.range(-0.075, 0.075) * spread;
      this.pitch = this.rng.range(-0.04, 0.04) * spread;
    }
  }
}

export const GAZE = { headYaw: 1.05, headPitch: 0.5, eyeYaw: 0.5, eyePitch: 0.34, giveUp: 2.0 } as const;

export interface GazeSplit {
  headYaw: number;
  headPitch: number;
  eyeYaw: number;
  eyePitch: number;
}

/**
 * Shares a look between neck and eyes. `yaw` and `pitch` are the direction to the
 * target in the figure's own frame (+yaw to its left, +pitch down). Eyes go first and
 * the head follows for the rest; behind the back the figure does not try.
 */
export function splitGaze(yaw: number, pitch: number, out: GazeSplit, headShare = 0.72): GazeSplit {
  if (Math.abs(yaw) > GAZE.giveUp) {
    out.headYaw = out.headPitch = out.eyeYaw = out.eyePitch = 0;
    return out;
  }
  out.headYaw = clamp(yaw * headShare, -GAZE.headYaw, GAZE.headYaw);
  out.headPitch = clamp(pitch * headShare, -GAZE.headPitch, GAZE.headPitch);
  out.eyeYaw = clamp(yaw - out.headYaw, -GAZE.eyeYaw, GAZE.eyeYaw);
  out.eyePitch = clamp(pitch - out.headPitch, -GAZE.eyePitch, GAZE.eyePitch);
  return out;
}

/** Mouth while speaking: syllables of uneven strength with short rests. */
export function talkMouth(t: number, out: FaceWeights, w: number): void {
  const beat = Math.sin(t * 13.7) * 0.5 + Math.sin(t * 8.9 + 1.3) * 0.35 + Math.sin(t * 21.1) * 0.15;
  const phrase = clamp(0.75 + Math.sin(t * 1.9) * 0.9, 0, 1);
  const open = clamp(0.32 + beat * 0.6, 0, 1) * phrase;
  const round = clamp(Math.sin(t * 6.1 + 0.4), 0, 1) * phrase;
  out[F.jaw] = Math.max(out[F.jaw] * (1 - w), open * 0.55 * w);
  out[F.pucker] += round * 0.55 * w;
  out[F.wide] += clamp(-Math.sin(t * 6.1 + 0.4), 0, 1) * 0.3 * phrase * w;
  out[F.teeth] += open * 0.25 * w;
  out[F.browOut] += clamp(Math.sin(t * 1.3 + 2), 0, 1) * 0.35 * w;
}
