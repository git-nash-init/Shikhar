/** Every number that tunes the game, in one place. No Three.js or DOM imports. */
import type { CreatureKind, DamageSource, HazardKind } from '../core/types';

export const HAZARD_KINDS: readonly HazardKind[] = [
  'crevasse', 'rockfall', 'avalanche', 'thinIce', 'icicles', 'ropeBridge', 'spikeTrap', 'riverCurrent',
];
export const CREATURE_KINDS: readonly CreatureKind[] = [
  'yeti', 'wraith', 'guardian', 'crawler', 'leopard', 'wolf', 'bear', 'yak',
];

/** Damage before difficulty scaling and armour, for a hero with about 100 health. */
export const HAZARD_DAMAGE: Record<HazardKind, number> = {
  crevasse: 24,
  rockfall: 18,
  avalanche: 22,
  thinIce: 12,
  icicles: 14,
  ropeBridge: 20,
  spikeTrap: 18,
  riverCurrent: 8,
};
/** No obstacle may take more than this in one hit. */
export const HAZARD_DAMAGE_MAX = 40;
/** Every obstacle warns for at least this long before it can hurt. */
export const MIN_WARNING = 0.8;

export function hazardDamage(kind: HazardKind, difficulty: number): number {
  return Math.min(HAZARD_DAMAGE_MAX, Math.round(HAZARD_DAMAGE[kind] * (0.85 + 0.35 * difficulty)));
}

export const VITALS = {
  mercySeconds: 0.6,
  /** Nothing can hurt the hero for this long after they were pulled out of a fall. */
  fallGrace: 1.6,
  wraithChill: 8,
  staminaSprint: 10,
  staminaDodge: 18,
  staminaAttack: 6,
  staminaJump: 4,
  staminaRegen: 14,
  staminaRegenDelay: 0.8,
  /** Regeneration multiplier once warmth is under `coldThreshold` of its maximum. */
  staminaRegenCold: 0.5,
  coldThreshold: 0.3,
  freezeDamagePerSecond: 3,
  fallSafeImpact: 13,
  fallDamagePerMs: 4.5,
  deepWater: 1.0,
  deepWaterStamina: 13,
  deepWaterDamage: 8,
  /** Hits from deep water before it washes the hero back to safe ground. */
  deepWaterBlows: 3,
  campfireWarmth: 11,
  thinIceChill: 35,
  reviveHealth: 0.6,
  reviveWarmth: 0.75,
  reviveShield: 2,
} as const;

export const TOOLS = {
  flareRadius: 14,
  flareSeconds: 5,
  teaWarmth: 45,
  teaHealth: 12,
  herbHealth: 15,
  lanternRadius: 9,
  oilSeconds: 90,
  cooldown: 0.8,
} as const;

/** Stones a creature drops. */
export const CREATURE_STONES: Record<CreatureKind, number> = {
  crawler: 1, wolf: 3, yak: 3, wraith: 5, leopard: 6, bear: 7, guardian: 7, yeti: 14,
};
export const BOSS_STONES = 40;

export const REWARD = {
  /** Metres walked per stone paid at the end of the run. */
  metresPerStone: 30,
  summitStones: 60,
  summitStonesPerRoute: 40,
  scoreKill: 25,
  scoreRelic: 150,
  scoreSummit: 500,
  scoreNoRevive: 200,
  /** Average pace, in m/s, that earns no time bonus. */
  parSpeed: 2.6,
  scorePerSecondSaved: 2,
} as const;

const NATURAL: readonly DamageSource[] = ['cold', 'fall', 'drowning', 'exhaustion'];
export function isCreature(source: DamageSource): source is CreatureKind {
  return (CREATURE_KINDS as readonly string[]).includes(source);
}
export function isNatural(source: DamageSource): boolean {
  return NATURAL.includes(source);
}

/** Share of the yeti's damage that counts in the first phase for a player without a single upgrade. */
export const YETI_FIRST_PHASE = 0.75;
