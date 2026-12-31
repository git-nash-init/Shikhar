/**
 * The yeti of the pass: when its fight turns, and what it reaches for next.
 * Pure rules, so the escalation can be tested without a fight.
 */
import { KINDS } from './kinds';

/** Health fractions at which the fight turns: a leap and volleys of ice, then the roar. */
export const PHASE_AT = [0.66, 0.33] as const;
/** How much faster it winds up in each phase; heavy blows still keep their readable minimum. */
export const PHASE_HASTE = [1, 1.12, 1.25] as const;
/** Blows that land while it recovers from its own attack count for this much more. */
export const OPENING_BONUS = 1.3;
/** While it bellows at a turn of the fight, blows hardly bite: no free kill in the pause. */
export const TURNING_ARMOUR = 0.3;
/** What it does first in each phase, whatever the distance, so nobody misses the new trick. */
export const PHASE_OPENER = ['', 'leapSlam', 'roar'] as const;
/** Seconds the introduction holds everything still. */
export const INTRO_SECONDS = 3;
export const BOSS_NAME_KEY = 'creature.yeti.name';

export type BossPhase = 0 | 1 | 2;

export function bossPhase(health: number, maxHealth: number): BossPhase {
  const left = maxHealth > 0 ? health / maxHealth : 0;
  return left <= PHASE_AT[1] ? 2 : left <= PHASE_AT[0] ? 1 : 0;
}

/** What each phase may use; a later phase keeps everything it had. */
export const PHASE_ATTACKS: readonly (readonly string[])[] = [
  ['swing', 'slam', 'boulder'],
  ['swing', 'slam', 'boulder', 'leapSlam', 'volley'],
  ['swing', 'slam', 'boulder', 'leapSlam', 'volley', 'roar'],
];

export interface BossView {
  phase: BossPhase;
  distance: number;
  /** Cosine of the angle between where it looks and the hero. */
  facing: number;
  /** The heavy specials have their own pause. */
  specialReady: boolean;
  /** Seconds it has been closing in. */
  closing: number;
  /** The attack before this one: a special never comes twice in a row. */
  previous: string;
  /** 0..1 */
  roll: number;
}

/** The attack to start now, or null to keep closing in. */
export function chooseBossAttack(v: BossView): string | null {
  const a = KINDS.yeti.attacks;
  const fits = (id: string) => v.distance >= a[id].minRange && v.distance <= a[id].maxRange;
  if (v.specialReady) {
    const specials: string[] = [];
    if (v.phase >= 2 && fits('roar')) specials.push('roar');
    if (v.phase >= 1 && fits('leapSlam')) specials.push('leapSlam');
    if (fits('slam')) specials.push('slam');
    const fresh = specials.filter((id) => id !== v.previous);
    const from = fresh.length ? fresh : specials;
    if (from.length) return from[Math.min(from.length - 1, Math.floor(v.roll * from.length))];
  }
  if (fits('swing') && v.facing > 0.4) return 'swing';
  if (fits('boulder') && v.facing > 0.8 && v.closing > 1.2) {
    return v.phase >= 1 && v.previous !== 'volley' && v.roll < 0.6 ? 'volley' : 'boulder';
  }
  return null;
}
