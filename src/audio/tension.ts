/**
 * The curves behind the tension systems: how close to death, how cold, how
 * spent, how near the hunter is, and how calm it is afterwards. Pure.
 */
import type { CreatureKind } from '../core/types';
import type { ThreatSource } from './director';

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);
const smooth = (v: number) => {
  const x = clamp01(v);
  return x * x * (3 - 2 * x);
};

/** 0 above 40 % health, 1 at 10 % and below. */
export function lowHealthAmount(health: number, max: number): number {
  return max > 0 ? smooth((0.4 - health / max) / 0.3) : 0;
}

/** 0 above 40 % warmth, 1 at 10 % and below. */
export function coldAmount(warmth: number, max: number): number {
  return max > 0 ? smooth((0.4 - warmth / max) / 0.3) : 0;
}

/** 0 above 30 % stamina, 1 when nearly empty. */
export function breathlessAmount(stamina: number, max: number): number {
  return max > 0 ? smooth((0.3 - stamina / max) / 0.25) : 0;
}

/** Seconds from one heartbeat to the next: 68 beats a minute rising to 132. */
export function heartInterval(low: number): number {
  return 60 / (68 + 64 * clamp01(low));
}

export type BreathKind = 'breathHard' | 'breathShiver';

export interface Breath {
  kind: BreathKind;
  interval: number;
  volume: number;
}

const breath: Breath = { kind: 'breathHard', interval: 0, volume: 0 };

/** One breath at a time: running out of air drowns out shivering. The result is reused. */
export function breathing(breathless: number, cold: number): Breath | null {
  if (breathless > 0.05 && breathless >= cold * 0.6) {
    breath.kind = 'breathHard';
    breath.interval = 1.35 - 0.55 * breathless;
    breath.volume = 0.35 + 0.65 * breathless;
  } else if (cold > 0.05) {
    breath.kind = 'breathShiver';
    breath.interval = 3.6 - 1.6 * cold;
    breath.volume = 0.35 + 0.65 * cold;
  } else {
    return null;
  }
  return breath;
}

/**
 * Seconds from 'creature:attack' (the start of the wind-up) to the blow. These
 * follow the wind-up and travel of each creature's quickest common attack; the
 * event does not say which attack it is, so there is one value per creature
 * (and for the yeti, whose swing quickens, one per phase of the fight).
 */
export const IMPACT_DELAY: Record<CreatureKind, number> = {
  crawler: 0.82,
  wolf: 0.82,
  wraith: 0.9,
  leopard: 1.3,
  bear: 1.07,
  yak: 0.85,
  guardian: 1.12,
  yeti: 1.1,
};

/** The yeti's swing (wind-up plus travel) in each phase. */
export const YETI_DELAYS = [1.11, 1.01, 0.96] as const;

export function impactDelay(kind: CreatureKind, phase = 0): number {
  return kind === 'yeti' ? (YETI_DELAYS[phase] ?? YETI_DELAYS[0]) : IMPACT_DELAY[kind];
}

export const PROXIMITY_RANGE = 22;

/** 0..1 from the nearest alerted, living creature. */
export function proximityAmount(creatures: readonly ThreatSource[], x: number, y: number, z: number): number {
  let nearest = Infinity;
  for (let i = 0; i < creatures.length; i++) {
    const c = creatures[i];
    if (!c.alerted || c.health <= 0) continue;
    nearest = Math.min(nearest, Math.hypot(c.position.x - x, c.position.y - y, c.position.z - z));
  }
  return smooth((PROXIMITY_RANGE - nearest) / (PROXIMITY_RANGE - 4));
}

/** The extra swell of one attack: climbs to 1 as the blow lands, then lets go quickly. */
export function strikeSwell(sinceWindUp: number, delay: number): number {
  if (!(sinceWindUp >= 0) || !(delay > 0)) return 0;
  if (sinceWindUp <= delay) return 0.35 + 0.65 * Math.pow(sinceWindUp / delay, 2);
  return clamp01(1 - (sinceWindUp - delay) / 0.35);
}

/** Seconds after danger before the valley can be heard again, and how long it lingers. */
export const CALM_DELAY = 1.5;
export const CALM_HOLD = 16;

/** 0..1 boost of birds, water, pines, bells and flags after danger has passed. */
export function calmAmount(sinceDanger: number): number {
  const t = sinceDanger - CALM_DELAY;
  if (!(t > 0)) return 0;
  return smooth(t / 3) * (1 - smooth((t - CALM_HOLD) / 10));
}
