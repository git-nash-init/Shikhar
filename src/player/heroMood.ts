/** Decides what the hero's face shows from the state of the run. Pure numbers in and out. */
import { clamp } from '../core/noise';
import type { ExpressionId, PlayerMoveState } from '../core/types';

export interface MoodInput {
  state: PlayerMoveState;
  /** Shares of the maximum, 0..1. */
  health: number;
  stamina: number;
  warmth: number;
  /** Distance to the nearest creature that has noticed the hero, or Infinity. */
  threat: number;
  boss: boolean;
  /** Seconds since that creature noticed, or a creature lunged. */
  sinceAlert: number;
  sinceLunge: number;
  /** Before the axe comes down. */
  windUp: boolean;
  /** Seconds of triumph left (a kill, the summit). */
  triumph: number;
  /** A set piece is chasing the hero. */
  chased: boolean;
}

export interface Mood {
  id: ExpressionId;
  weight: number;
}

const say = (out: Mood, id: ExpressionId, weight: number): Mood => {
  out.id = id;
  out.weight = clamp(weight, 0, 1);
  return out;
};

/** Most pressing first. */
export function heroMood(s: MoodInput, out: Mood): Mood {
  if (s.state === 'dead') return say(out, 'hurt', 0.35);
  if (s.triumph > 0) return say(out, 'joy', Math.min(1, s.triumph * 1.5));
  if (s.windUp || s.state === 'attack') return say(out, 'angry', 1);
  if (s.chased) return say(out, 'afraid', 0.9);
  if (s.threat < 18) {
    // The first moment is a fright; then the climber pulls together, unless badly hurt.
    if (s.sinceAlert < 1.3 || s.sinceLunge < 0.7 || s.health < 0.3) return say(out, 'afraid', s.boss ? 1 : 0.85);
    return say(out, 'focused', 1);
  }
  if (s.state === 'jump' || s.state === 'fall' || s.state === 'slide') return say(out, s.state === 'jump' ? 'strained' : 'afraid', 0.6);
  if (s.health < 0.32) return say(out, s.stamina < 0.3 ? 'exhausted' : 'hurt', 0.55 + (0.32 - s.health));
  if (s.stamina < 0.24) return say(out, 'exhausted', 1);
  if (s.state === 'climb') return say(out, 'strained', 1);
  if (s.state === 'sprint') return say(out, 'strained', 0.45 + 0.4 * (1 - s.stamina));
  if (s.warmth < 0.36) return say(out, 'cold', 0.6 + (0.36 - s.warmth) * 1.6);
  if (s.state === 'walk') return say(out, 'focused', 0.35);
  return say(out, 'calm', 0.55);
}

/** Breathing effort, 0..1. */
export const heroEffort = (stamina: number, sprinting: boolean): number => clamp((0.62 - stamina) / 0.45 + (sprinting ? 0.25 : 0), 0, 1);

/** How badly hurt the body looks, 0..1. */
export const heroWeakness = (health: number): number => clamp((0.34 - health) / 0.16, 0, 1);
