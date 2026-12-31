/** Decides what the music and the ambience should be doing. Pure: fed numbers, returns numbers. */
import type { BiomeId, GameState, MusicState, WeatherKind } from '../core/types';

export const THREAT_RADIUS = 30;
export const SAFE_DELAY = 4;

export interface ThreatSource {
  readonly alerted: boolean;
  readonly boss: boolean;
  readonly health: number;
  readonly position: { x: number; y: number; z: number };
}

export interface Threat {
  boss: boolean;
  near: boolean;
}

export function assessThreat(
  out: Threat,
  creatures: readonly ThreatSource[],
  x: number,
  y: number,
  z: number,
): Threat {
  out.boss = false;
  out.near = false;
  for (let i = 0; i < creatures.length; i++) {
    const c = creatures[i];
    if (!c.alerted || c.health <= 0) continue;
    if (c.boss) out.boss = true;
    const dx = c.position.x - x;
    const dy = c.position.y - y;
    const dz = c.position.z - z;
    if (dx * dx + dy * dy + dz * dz <= THREAT_RADIUS * THREAT_RADIUS) out.near = true;
  }
  return out;
}

export class MusicDirector {
  private current: MusicState = 'silent';
  private tension: 'danger' | 'boss' | null = null;
  private lastThreat = -Infinity;
  private override: MusicState | null = null;
  private overrideIn: GameState = 'boot';
  private outcome: 'victory' | 'defeat' | null = null;

  /** An explicit request; holds until the game state changes. */
  request(state: MusicState, gameState: GameState): void {
    this.override = state;
    this.overrideIn = gameState;
  }

  /** The run was won or lost; also used when a new run or a revive clears it. */
  setOutcome(outcome: 'victory' | 'defeat' | null): void {
    this.outcome = outcome;
    if (outcome) this.override = null;
  }

  decide(gameState: GameState, threat: Threat, now: number): MusicState {
    if (this.override !== null) {
      if (gameState === this.overrideIn) return this.override;
      this.override = null;
    }
    switch (gameState) {
      case 'menu':
      case 'camp':
        this.tension = null;
        this.outcome = null;
        this.current = gameState;
        break;
      case 'run': {
        if (this.outcome) {
          this.current = this.outcome;
          break;
        }
        const wanted = threat.boss ? 'boss' : threat.near ? 'danger' : null;
        if (wanted === 'boss' || (wanted === 'danger' && this.tension !== 'boss')) {
          this.tension = wanted;
          this.lastThreat = now;
        } else if (this.tension === 'boss' && wanted === 'danger') {
          // The boss has gone quiet but something else is still close: ease down after the delay.
          if (now - this.lastThreat >= SAFE_DELAY) this.tension = 'danger';
        } else if (this.tension && now - this.lastThreat >= SAFE_DELAY) {
          this.tension = null;
        }
        this.current = this.tension ?? 'explore';
        break;
      }
      case 'runOver':
        this.tension = null;
        this.current = this.outcome ?? 'defeat';
        break;
      // Paused keeps the run's music (ducked); boot keeps whatever was playing.
      default:
        break;
    }
    return this.current;
  }
}

export interface AmbienceInput {
  weather: WeatherKind;
  intensity: number;
  windSpeed: number;
  biome: BiomeId;
  /** 0..1: how close running water is. */
  water: number;
  /** 0..1: how close a campfire is. */
  fire: number;
  timeOfDay: number;
  /** 0..1: the relief after danger, when the valley makes itself heard. */
  calm?: number;
}

export interface AmbienceTargets {
  wind: number;
  windFreq: number;
  whistle: number;
  /** 0..1 depth of the gusting. */
  gust: number;
  rustle: number;
  river: number;
  drone: number;
  fire: number;
  /** A small nearby stream. */
  stream: number;
  /** Chance per second of each distant one-shot. */
  birds: number;
  chimes: number;
  groans: number;
  /** Chance per second of prayer flags snapping. */
  flags: number;
}

export function emptyAmbience(): AmbienceTargets {
  return { wind: 0, windFreq: 500, whistle: 0, gust: 0.2, rustle: 0, river: 0, drone: 0, fire: 0, stream: 0, birds: 0, chimes: 0, groans: 0, flags: 0 };
}

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);

export function ambienceTargets(out: AmbienceTargets, input: AmbienceInput): AmbienceTargets {
  const k = clamp01(input.intensity);
  const speed = clamp01(input.windSpeed / 15);
  let wind = 0.1;
  let freq = 420;
  let whistle = 0;
  let gust = 0.25;
  if (input.weather === 'mist') {
    wind = 0.08;
    freq = 360;
  } else if (input.weather === 'snow') {
    wind = 0.16 + 0.14 * k;
    freq = 520 + 120 * k;
    whistle = 0.05 * k;
    gust = 0.4;
  } else if (input.weather === 'blizzard') {
    wind = 0.45 + 0.4 * k;
    freq = 650 + 300 * k;
    whistle = 0.2 + 0.4 * k;
    gust = 0.65;
  }
  wind += 0.12 * speed;
  freq += 150 * speed;
  if (input.biome === 'glacier') {
    wind *= 1.3;
    whistle += 0.03;
  } else if (input.biome === 'forest') {
    wind *= 0.75;
  } else if (input.biome === 'camp') {
    wind *= 0.7;
  }
  const calm = input.weather === 'blizzard' ? 0 : 1;
  const day = input.timeOfDay >= 5.5 && input.timeOfDay <= 18.5 ? 1 : 0;
  out.wind = clamp01(wind);
  out.windFreq = freq;
  out.whistle = clamp01(whistle);
  out.gust = gust;
  out.rustle = input.biome === 'forest' ? clamp01(0.3 + wind) : 0;
  out.river = input.biome === 'valley' ? 0.1 + 0.9 * clamp01(input.water) : 0.7 * clamp01(input.water);
  out.drone = input.biome === 'ruins' ? 0.7 : 0;
  out.fire = clamp01(input.fire);
  out.birds = input.biome === 'forest' && day * calm ? (input.weather === 'clear' ? 0.22 : 0.1) : 0;
  out.chimes = input.biome === 'ruins' ? 0.06 : 0;
  out.groans = input.biome === 'glacier' ? 0.07 : 0;
  out.flags = input.biome === 'camp' ? 0.08 : input.biome === 'ruins' ? 0.04 : 0;
  out.stream = 0;
  const relief = clamp01(input.calm ?? 0) * calm;
  if (relief > 0) {
    const low = input.biome === 'valley' || input.biome === 'forest' || input.biome === 'camp';
    out.birds += low && day ? 0.4 * relief : 0;
    out.stream = low ? 0.6 * relief : 0;
    out.rustle = clamp01(out.rustle + (low ? 0.3 * relief : 0));
    out.chimes += 0.09 * relief;
    out.flags += 0.22 * relief;
    out.wind *= 1 - 0.25 * relief;
  }
  return out;
}
