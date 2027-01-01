/**
 * Keeps the hero in sight in a close fight: finds the large creature that hides him
 * or her from the camera and says which way to swing and how much to rise. Pure
 * maths over a handful of bodies, so it costs next to nothing and can be tested.
 */
import { clamp, smoothstep } from '../core/noise';
import type { CreatureInfo, CreatureKind } from '../core/types';

/** Standing size of the bodies big enough to hide a person: radius and height in metres. */
const SIZE: Partial<Record<CreatureKind, readonly [number, number]>> = {
  bear: [0.95, 1.6],
  yak: [1, 1.8],
  guardian: [0.95, 2.6],
  yeti: [1.15, 3.4],
};

export interface Avoidance {
  /** -1..1: which way and how urgently the camera should swing (added to its yaw). */
  turn: number;
  /** 0..1: how much of the body is in the way, for rising over it. */
  rise: number;
  /** The side chosen while the creature is dead centre, kept so the camera does not dither. */
  side: number;
}

interface Point {
  x: number;
  y: number;
  z: number;
}

/** `hero` is the point looked at; the camera sits `distance` behind it along yaw and pitch. */
export function avoidBlockers(list: readonly CreatureInfo[], hero: Point, yaw: number, pitch: number, distance: number, out: Avoidance): Avoidance {
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  const back = distance * Math.cos(pitch), climb = Math.tan(pitch);
  out.turn = out.rise = 0;
  let worst = 0;
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    const size = SIZE[c.kind];
    if (!size || c.health <= 0) continue;
    const dx = c.position.x - hero.x, dz = c.position.z - hero.z;
    // Along the line from hero to camera, and to the right of it on screen.
    const along = -dx * sin - dz * cos;
    const radius = size[0] + 0.3;
    if (along < 0.35 || along > back + radius) continue;
    const side = -dx * cos + dz * sin;
    const aside = Math.abs(side) / radius;
    if (aside >= 1) continue;
    // Seen from above, a body no longer covers the hero.
    const line = hero.y + climb * Math.max(0, along - size[0]);
    const covered = smoothstep(-0.4, 0.5, c.position.y + size[1] - line);
    const weight = (1 - smoothstep(0.55, 1, aside)) * covered;
    if (weight <= worst) continue;
    worst = weight;
    if (aside > 0.12) out.side = side > 0 ? 1 : -1;
    out.turn = clamp(-out.side * weight, -1, 1);
    out.rise = weight;
  }
  return out;
}
