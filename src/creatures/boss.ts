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
const inReach = (v: BossView, id: string) => v.distance >= KINDS.yeti.attacks[id].minRange && v.distance <= KINDS.yeti.attacks[id].maxRange;
/** The heavy specials and the phase from which each may be used. Asked every frame of a fight, so nothing is allocated. */
const SPECIALS = [['roar', 2], ['leapSlam', 1], ['slam', 0]] as const;

export function chooseBossAttack(v: BossView): string | null {
  if (v.specialReady) {
    let usable = 0;
    let repeated = false;
    for (const [id, from] of SPECIALS) {
      if (v.phase < from || !inReach(v, id)) continue;
      usable++;
      if (id === v.previous) repeated = true;
    }
    // Never the same one twice in a row, unless nothing else reaches.
    const skip = repeated && usable > 1;
    if (skip) usable--;
    if (usable > 0) {
      let pick = Math.min(usable - 1, Math.floor(v.roll * usable));
      for (const [id, from] of SPECIALS) {
        if (v.phase < from || !inReach(v, id) || (skip && id === v.previous)) continue;
        if (pick-- === 0) return id;
      }
    }
  }
  if (inReach(v, 'swing') && v.facing > 0.4) return 'swing';
  if (inReach(v, 'boulder') && v.facing > 0.8 && v.closing > 1.2) {
    return v.phase >= 1 && v.previous !== 'volley' && v.roll < 0.6 ? 'volley' : 'boulder';
  }
  return null;
}
