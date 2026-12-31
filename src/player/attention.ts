/**
 * Decides how often a figure and its face are worth updating. Pure maths, no three.js.
 * A face costs more than the rest of a body, so it only moves when someone can see it.
 */
import type { QualityTier } from '../core/types';

/** Height of a head with hair or hat, in metres. */
const HEAD = 0.26;
/** Share of the screen height from which a face is a close-up, and below which it is a dot. */
const CLOSE = 0.13;
const TINY = 0.04;

export interface View {
  tier: QualityTier;
  /** Metres from the camera to the head. */
  distance: number;
  /** Vertical field of view in degrees. */
  fov: number;
  onScreen: boolean;
  /** 1 when the face points at the camera, -1 when it points away. */
  towards: number;
  /** In play, as opposed to camp, a portrait or a directed moment. */
  running: boolean;
}

/** Face updates per second: 0 leaves it as it is, Infinity means every frame. */
export function faceRate(v: View): number {
  if (!v.onScreen || v.towards < -0.25) return 0;
  if (v.running && v.tier === 'low') return 0;
  const share = HEAD / (2 * Math.max(0.1, v.distance) * Math.tan((v.fov * Math.PI) / 360));
  if (share < TINY) return 0;
  if (share >= CLOSE) return Infinity;
  return v.tier === 'low' ? 10 : v.tier === 'medium' ? 15 : 30;
}

/** Body updates per second for company (not the hero). */
export function bodyRate(tier: QualityTier, distance: number, onScreen: boolean, moving: boolean): number {
  // Out of sight it only has to be in the right pose when it comes back.
  if (!onScreen) return moving ? 10 : 2;
  if (moving && distance < 9) return Infinity;
  if (tier === 'high') return distance > 14 ? 30 : Infinity;
  if (distance > 14) return 15;
  return tier === 'medium' ? 30 : moving ? 30 : 15;
}

/** Collects frame time and lets an update through at the wanted rate. */
export class Pace {
  private waited = 0;
  /** `start` 0..1 staggers figures, so they do not all fall on the same frame. */
  constructor(start = 0) {
    this.waited = start / 15;
  }

  /** Seconds to advance by now, or -1 to skip this frame. */
  step(dt: number, rate: number): number {
    this.waited += dt;
    if (rate <= 0 || this.waited + 1e-4 < 1 / rate) return -1;
    const all = Math.min(0.25, this.waited);
    this.waited = 0;
    return all;
  }
}

interface Eye {
  position: { x: number; y: number; z: number };
  matrixWorld: { elements: ArrayLike<number> };
  fov: number;
  aspect: number;
}

/** Whether a body of `radius` metres around a point can be on screen. Errs on the side of yes. */
export function inView(eye: Eye, x: number, y: number, z: number, radius: number): boolean {
  const m = eye.matrixWorld.elements;
  const dx = x - eye.position.x, dy = y - eye.position.y, dz = z - eye.position.z;
  const ahead = -(dx * m[8] + dy * m[9] + dz * m[10]);
  if (ahead < -radius) return false;
  const half = Math.tan((eye.fov * Math.PI) / 360);
  const across = Math.abs(dx * m[0] + dy * m[1] + dz * m[2]), up = Math.abs(dx * m[4] + dy * m[5] + dz * m[6]);
  const near = Math.max(0, ahead);
  return across < near * half * eye.aspect + radius * 1.5 && up < near * half + radius * 1.5;
}
