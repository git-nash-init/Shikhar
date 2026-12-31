/** Rules for health, stamina and warmth. Pure functions over plain data. */
import type { DamageSource, PlayerMoveState, Vitals, WeatherState } from '../core/types';
import { VITALS, isCreature, isNatural } from './balance';

export interface DamageContext {
  hasRun: boolean;
  down: boolean;
  god: boolean;
  invulnerable: boolean;
  now: number;
  /** Creature and obstacle hits are ignored until this time. */
  mercyUntil: number;
  /** Everything is ignored until this time (just revived, being pulled out). */
  shieldUntil: number;
  /** 0..1 part of creature and obstacle damage the coat absorbs. */
  armour: number;
}

/** Damage that gets through; 0 when the hit is ignored. */
export function resolveDamage(amount: number, source: DamageSource, c: DamageContext): number {
  if (!(amount > 0) || !c.hasRun || c.down || c.god || c.invulnerable || c.now < c.shieldUntil) return 0;
  if (isNatural(source)) return amount;
  if (c.now < c.mercyUntil) return 0;
  return amount * (1 - c.armour);
}

/** Only creature hits start the mercy window, so an obstacle cannot be used to shield from a pack. */
export function mercyAfter(source: DamageSource, now: number, current: number): number {
  return isCreature(source) ? now + VITALS.mercySeconds : current;
}

export function fallDamage(impact: number): number {
  return impact <= VITALS.fallSafeImpact ? 0 : (impact - VITALS.fallSafeImpact) * VITALS.fallDamagePerMs;
}

export interface StaminaState {
  /** Seconds until regeneration starts again. */
  delay: number;
}

export function spendStamina(v: Vitals, s: StaminaState, amount: number): void {
  v.stamina = Math.max(0, v.stamina - amount);
  s.delay = VITALS.staminaRegenDelay;
}

export function stepStamina(v: Vitals, s: StaminaState, state: PlayerMoveState, use: number, dt: number): void {
  if (state === 'sprint') {
    spendStamina(v, s, VITALS.staminaSprint * use * dt);
    return;
  }
  if (s.delay > 0) {
    s.delay -= dt;
    return;
  }
  const cold = v.warmth < v.maxWarmth * VITALS.coldThreshold ? VITALS.staminaRegenCold : 1;
  v.stamina = Math.min(v.maxStamina, v.stamina + VITALS.staminaRegen * cold * dt);
}

export interface ColdContext {
  weather: Pick<WeatherState, 'kind' | 'intensity' | 'temperature' | 'wind'>;
  waterDepth: number;
  lantern: boolean;
  state: PlayerMoveState;
  /** Character perk times coat. */
  coldLoss: number;
}

const WEATHER_CHILL = { clear: 0, mist: 0.06, snow: 0.28, blizzard: 0.75 } as const;

/** Warmth lost per second (never negative). */
export function warmthLoss(c: ColdContext): number {
  const wind = Math.min(12, Math.hypot(c.weather.wind.x, c.weather.wind.z));
  let loss = Math.max(0, 8 - c.weather.temperature) * 0.017;
  loss += wind * 0.018;
  loss += WEATHER_CHILL[c.weather.kind] * Math.min(1, Math.max(0, c.weather.intensity));
  if (c.waterDepth > 0.25) loss += 0.6 + Math.min(1.2, c.waterDepth) * 0.8;
  if (c.state === 'idle') loss *= 1.2;
  else if (c.state === 'sprint') loss *= 0.9;
  if (c.lantern) loss *= 0.85;
  return loss * c.coldLoss;
}
