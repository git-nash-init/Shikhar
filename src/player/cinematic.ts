/** Timing and framing of the directed camera moments. No renderer in here. */
import { clamp, lerp, smoothstep } from '../core/noise';

export type CinematicKind = 'bossIntro' | 'bossDown' | 'summit' | 'setPiece';

export interface CinematicBeat {
  /** 0 the ordinary camera, 1 the directed one. */
  blend: number;
  /** Progress of the move itself, 0..1. */
  k: number;
  done: boolean;
}

/** Leaves, holds and is fully back exactly at `seconds`. */
export function cinematicBeat(t: number, seconds: number, out: CinematicBeat): CinematicBeat {
  const total = Math.max(0.3, seconds);
  const go = Math.min(0.95, total * 0.28), back = Math.min(0.85, total * 0.25);
  out.done = t >= total;
  out.blend = out.done ? 0 : Math.min(smoothstep(0, go, t), 1 - smoothstep(total - back, total, t));
  const s = clamp(t / total, 0, 1);
  out.k = s * s * (3 - 2 * s) * 0.6 + s * 0.4;
  return out;
}

export interface Shot {
  /** Camera place relative to the subject: angle around it, distance, height. */
  angle: number;
  distance: number;
  height: number;
  /** Height on the subject that is looked at. */
  aim: number;
  fov: number;
}

/**
 * The move for each kind. `toHero` is the direction from the subject to the hero (for
 * the summit: straight ahead of the hero), so faces are towards the camera.
 */
export function cinematicShot(kind: CinematicKind, k: number, toHero: number, out: Shot): Shot {
  switch (kind) {
    case 'bossIntro':
      // From the snow at its feet, rising to meet its eyes.
      out.angle = toHero + lerp(0.62, 0.2, k);
      out.distance = lerp(6.6, 5.2, k);
      out.height = lerp(0.55, 1.9, k);
      out.aim = lerp(0.9, 2.1, smoothstep(0, 0.75, k));
      out.fov = lerp(50, 42, k);
      break;
    case 'bossDown':
      out.angle = toHero - lerp(0.55, 0.3, k);
      out.distance = lerp(6.8, 4.1, k);
      out.height = lerp(2.3, 1.4, k);
      out.aim = lerp(0.8, 0.45, k);
      out.fov = lerp(48, 38, k);
      break;
    case 'summit':
      out.angle = toHero + lerp(-0.55, 1.75, k);
      out.distance = lerp(3.4, 6.6, k);
      out.height = lerp(1.35, 2.9, k);
      out.aim = lerp(1.5, 1.35, k);
      out.fov = lerp(46, 58, k);
      break;
    case 'setPiece':
      out.angle = toHero + lerp(0.35, 0.15, k);
      out.distance = lerp(10, 8.5, k);
      out.height = lerp(2.4, 3.2, k);
      out.aim = 1.6;
      out.fov = 54;
      break;
  }
  return out;
}

/** How far a camera at (x, y, z) has to rise to stand clear of the ground and see the point. */
export function clearRise(heightAt: (x: number, z: number) => number, x: number, y: number, z: number, tx: number, ty: number, tz: number, margin = 0.45): number {
  let rise = Math.max(0, heightAt(x, z) + margin - y);
  for (let i = 1; i < 8; i++) {
    const f = i / 8;
    const need = heightAt(lerp(x, tx, f), lerp(z, tz, f)) + 0.15 - lerp(y, ty, f);
    // A bump near the camera needs a little lift, one near the target a lot; give up beyond that.
    if (need > 0) rise = Math.max(rise, Math.min(4, need / (1 - f)));
  }
  return rise;
}
