/** Numbers for the eight kinds: health, speeds, senses and attacks. */
import type { CreatureKind } from '../core/types';

export type AttackShape = 'cone' | 'ring' | 'projectile';
export type MarkerShape = 'none' | 'cone' | 'ring';

export interface AttackDef {
  id: string;
  /** Seconds of readable warning. 'creature:attack' is emitted when it starts. */
  windup: number;
  /** Seconds of leap or step-in between the wind-up and the moment damage is checked. */
  travel: number;
  /** Longest distance covered during `travel`. */
  leap: number;
  /** Height of the leap's arc. */
  hop: number;
  /** Follow-through after the hit check. */
  active: number;
  recover: number;
  /** Hero distance at which the attack may start. */
  minRange: number;
  maxRange: number;
  shape: AttackShape;
  reach: number;
  /** Half-angle in radians (cone only). */
  arc: number;
  damage: number;
  knock: number;
  /** How much of the hero's movement is anticipated when aiming, 0..1. */
  lead: number;
  heavy: boolean;
  marker: MarkerShape;
  /** Base seconds before this creature may attack again. */
  cooldown: number;
}

export interface KindDef {
  kind: CreatureKind;
  health: number;
  radius: number;
  /** Half the body length, used to tilt four-legged bodies to the slope. */
  halfLength: number;
  height: number;
  walk: number;
  run: number;
  accel: number;
  /** Radians per second. */
  turn: number;
  /** Notice range in front; behind it is about half. */
  sense: number;
  giveUp: number;
  /** Damage that must build up before the creature staggers; 0 = every hit. */
  poise: number;
  staggerTime: number;
  deathTime: number;
  /** How many of this kind may be attacking at once, and the gap between starts. */
  maxAttackers: number;
  attackGap: number;
  attacks: Record<string, AttackDef>;
}

const attack = (id: string, d: Partial<AttackDef>): AttackDef => ({
  id,
  windup: 0.5,
  travel: 0,
  leap: 0,
  hop: 0,
  active: 0.15,
  recover: 0.5,
  minRange: 0,
  maxRange: 2,
  shape: 'cone',
  reach: 1.6,
  arc: 0.8,
  damage: 5,
  knock: 0,
  lead: 0,
  heavy: false,
  marker: 'none',
  cooldown: 2,
  ...d,
});

export const KINDS: Record<CreatureKind, KindDef> = {
  crawler: {
    kind: 'crawler', health: 16, radius: 0.4, halfLength: 0.4, height: 0.5,
    walk: 1.6, run: 7.0, accel: 22, turn: 9, sense: 15, giveUp: 34,
    poise: 0, staggerTime: 0.3, deathTime: 0.55, maxAttackers: 2, attackGap: 0.4,
    attacks: {
      leap: attack('leap', { windup: 0.54, travel: 0.28, leap: 2.8, hop: 0.7, active: 0.12, recover: 0.55, minRange: 0, maxRange: 3.2, reach: 1.15, arc: 1.0, damage: 5, lead: 0.6, marker: 'cone', cooldown: 1.9 }),
    },
  },
  wolf: {
    kind: 'wolf', health: 36, radius: 0.5, halfLength: 0.55, height: 1.0,
    walk: 1.5, run: 9.2, accel: 16, turn: 6, sense: 24, giveUp: 48,
    poise: 0, staggerTime: 0.32, deathTime: 1.1, maxAttackers: 1, attackGap: 0.95,
    attacks: {
      lunge: attack('lunge', { windup: 0.56, travel: 0.26, leap: 3.0, hop: 0.45, active: 0.14, recover: 0.4, maxRange: 3.7, reach: 1.45, arc: 0.85, damage: 8, knock: 1.5, lead: 0.7, marker: 'cone', cooldown: 3 }),
    },
  },
  wraith: {
    kind: 'wraith', health: 42, radius: 0.55, halfLength: 0.4, height: 2.5,
    walk: 1.8, run: 7.9, accel: 9, turn: 5, sense: 24, giveUp: 44,
    poise: 0, staggerTime: 0.35, deathTime: 1.0, maxAttackers: 1, attackGap: 0.8,
    attacks: {
      lunge: attack('lunge', { windup: 0.6, travel: 0.3, leap: 4.6, hop: 0, active: 0.18, recover: 0.6, maxRange: 5.2, reach: 1.6, arc: 0.9, damage: 9, lead: 0.7, marker: 'cone', cooldown: 2.8 }),
    },
  },
  leopard: {
    kind: 'leopard', health: 64, radius: 0.55, halfLength: 0.65, height: 0.85,
    walk: 1.7, run: 9.7, accel: 18, turn: 6, sense: 30, giveUp: 52,
    poise: 0, staggerTime: 0.35, deathTime: 1.1, maxAttackers: 1, attackGap: 1.2,
    attacks: {
      pounce: attack('pounce', { windup: 0.9, travel: 0.42, leap: 7.5, hop: 1.25, active: 0.16, recover: 0.55, minRange: 2.5, maxRange: 8, shape: 'ring', reach: 1.45, damage: 12, knock: 5, lead: 0.75, heavy: true, marker: 'ring', cooldown: 9 }),
    },
  },
  bear: {
    kind: 'bear', health: 135, radius: 0.9, halfLength: 0.85, height: 1.5,
    walk: 1.4, run: 7.8, accel: 9, turn: 3.4, sense: 12, giveUp: 24,
    poise: 45, staggerTime: 0.45, deathTime: 1.5, maxAttackers: 2, attackGap: 0.6,
    attacks: {
      maul: attack('maul', { windup: 0.85, travel: 0.22, leap: 1.8, hop: 0.15, active: 0.2, recover: 0.8, maxRange: 3.4, reach: 2.5, arc: 0.9, damage: 16, knock: 6, lead: 0.4, heavy: true, marker: 'cone', cooldown: 1.6 }),
    },
  },
  yak: {
    kind: 'yak', health: 115, radius: 0.95, halfLength: 0.95, height: 1.7,
    walk: 0.8, run: 7.6, accel: 10, turn: 2.6, sense: 3, giveUp: 40,
    poise: 60, staggerTime: 0.35, deathTime: 1.5, maxAttackers: 99, attackGap: 0,
    attacks: {
      // Contact damage while bolting; the wind-up is the startled rear and stamp before it runs.
      stampede: attack('stampede', { windup: 0.85, active: 0, recover: 0, maxRange: 0, reach: 1.55, arc: 1.1, damage: 12, knock: 8, heavy: true, cooldown: 1.2 }),
    },
  },
  guardian: {
    kind: 'guardian', health: 115, radius: 0.8, halfLength: 0.5, height: 2.6,
    walk: 1.7, run: 2.1, accel: 4, turn: 1.9, sense: 5, giveUp: 45,
    poise: 70, staggerTime: 0.4, deathTime: 1.5, maxAttackers: 1, attackGap: 1.2,
    attacks: {
      fist: attack('fist', { windup: 1.0, travel: 0.12, leap: 0.7, active: 0.25, recover: 0.95, maxRange: 2.9, reach: 2.8, arc: 0.6, damage: 10, knock: 7, lead: 0.2, heavy: true, marker: 'cone', cooldown: 2.4 }),
    },
  },
  yeti: {
    kind: 'yeti', health: 165, radius: 0.95, halfLength: 0.6, height: 3.0,
    walk: 1.5, run: 4.2, accel: 6, turn: 2.6, sense: 28, giveUp: 55,
    poise: 60, staggerTime: 0.4, deathTime: 1.7, maxAttackers: 2, attackGap: 0.8,
    attacks: {
      swing: attack('swing', { windup: 0.95, travel: 0.16, leap: 1.2, active: 0.25, recover: 0.9, maxRange: 3.9, reach: 3.5, arc: 1.15, damage: 24, knock: 8, lead: 0.3, heavy: true, marker: 'cone', cooldown: 1.4 }),
      slam: attack('slam', { windup: 1.2, active: 0.45, recover: 1.2, maxRange: 5.2, shape: 'ring', reach: 5.4, damage: 30, knock: 9, heavy: true, marker: 'ring', cooldown: 2.0 }),
      boulder: attack('boulder', { windup: 1.15, active: 0.25, recover: 0.8, minRange: 7.5, maxRange: 26, shape: 'projectile', reach: 2.2, damage: 22, knock: 5, lead: 0.5, heavy: true, marker: 'ring', cooldown: 2.0 }),
      // The boss alone, as its fight turns (see boss.ts).
      leapSlam: attack('leapSlam', { windup: 1.1, travel: 0.8, leap: 14, hop: 3.4, active: 0.5, recover: 1.6, minRange: 5, maxRange: 15, shape: 'ring', reach: 5, damage: 28, knock: 9, lead: 0.35, heavy: true, marker: 'ring', cooldown: 1.6 }),
      volley: attack('volley', { windup: 1.2, active: 1.0, recover: 1.1, minRange: 7, maxRange: 26, shape: 'projectile', reach: 2.0, damage: 17, knock: 4, lead: 0.45, heavy: true, marker: 'ring', cooldown: 2.2 }),
      roar: attack('roar', { windup: 1.25, active: 0.7, recover: 1.2, maxRange: 8, shape: 'ring', reach: 9, damage: 10, knock: 11, heavy: true, marker: 'ring', cooldown: 1.4 }),
    },
  },
};

export const BOSS_HEALTH = 440;
/** Hero's body radius used by every hit test. */
export const HERO_RADIUS = 0.35;
export const MIN_WINDUP = 0.45;
export const MIN_HEAVY_WINDUP = 0.8;
/** A dodge begun this short a time before the blow lands is a perfect one: the last part of the wind-up. */
export const PERFECT_WINDOW = 0.42;
/** A dodge out of the blow counts too when it ends this close to where the blow fell. */
export const PERFECT_MARGIN = 2.2;
/** Standing still braces the hero against a roar. */
export const BRACE_SPEED = 0.7;

/** Did the hero dodge this blow at the last moment? `gap` is metres between the hero and the blow's edge (0 inside it). */
export function isPerfectDodge(dodgedAt: number, impactAt: number, gap: number): boolean {
  const early = impactAt - dodgedAt;
  return early >= 0 && early <= PERFECT_WINDOW && gap <= PERFECT_MARGIN;
}

/** Difficulty 0..1 scales damage and health from x1.0 to x1.8. */
export function powerScale(difficulty: number): number {
  return 1 + 0.8 * Math.min(1, Math.max(0, Number.isFinite(difficulty) ? difficulty : 0));
}

/** The boss hits harder on a hard route, but does not grow as much: a long fight is not a better one. */
export function bossHealth(difficulty: number): number {
  return Math.round(BOSS_HEALTH * (1 + 0.45 * (powerScale(difficulty) - 1)));
}

/** Multiplier on the pause between attacks: a little shorter on hard routes. */
export function cadenceScale(difficulty: number): number {
  return 1 - 0.25 * (powerScale(difficulty) - 1) / 0.8;
}

/** Wind-up length after speed-ups, never below what a player can read. */
export function windupTime(def: AttackDef, haste = 1): number {
  return Math.max(def.heavy ? MIN_HEAVY_WINDUP : MIN_WINDUP, def.windup / haste);
}

/** Is a disc (target) touched by a horizontal arc? `arc` is the half-angle; (dx, dz) is a unit vector. */
export function inArc(
  ox: number, oz: number, dx: number, dz: number, reach: number, arc: number,
  px: number, pz: number, targetRadius: number,
): boolean {
  const vx = px - ox;
  const vz = pz - oz;
  const d = Math.hypot(vx, vz);
  if (d > reach + targetRadius) return false;
  if (d <= targetRadius + 0.05) return true;
  const angle = Math.acos(Math.min(1, Math.max(-1, (vx * dx + vz * dz) / d)));
  return angle <= arc + Math.asin(Math.min(1, targetRadius / d));
}

export function inRing(ox: number, oz: number, reach: number, px: number, pz: number, targetRadius: number): boolean {
  return Math.hypot(px - ox, pz - oz) <= reach + targetRadius;
}

export function wrapAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}
