/**
 * The tension systems that are heard from inside: heartbeat, breathing, the thin
 * wind of cold, and the pulse that rises as a hunter closes in.
 */
import type { CreatureKind } from '../core/types';
import { Loop } from './loops';
import type { Mixer } from './mixer';
import type { AnySfxId } from './sfx';
import { breathing, heartInterval, impactDelay, strikeSwell } from './tension';

export interface BodyState {
  lowHealth: number;
  cold: number;
  breathless: number;
  /** 0..1 from the nearest alerted creature. */
  proximity: number;
}

export function emptyBodyState(): BodyState {
  return { lowHealth: 0, cold: 0, breathless: 0, proximity: 0 };
}

export class Body {
  private heartIn = 0;
  private breathIn = 0;
  private strikeAge = -1;
  private strikeDelay = 0;
  /** 0..1 current strength of the proximity layer; read by tests and the status hook. */
  tension = 0;

  /** A creature has begun its wind-up. */
  strike(kind: CreatureKind, phase = 0): void {
    const delay = impactDelay(kind, phase);
    // A second attacker must not reset the swell of a blow about to land.
    if (this.strikeAge >= 0 && this.strikeDelay - this.strikeAge > 0 && this.strikeDelay - this.strikeAge < delay) return;
    this.strikeAge = 0;
    this.strikeDelay = delay;
  }

  update(state: BodyState, dt: number, emit: (id: AnySfxId, volume: number) => void): void {
    let swell = 0;
    if (this.strikeAge >= 0) {
      this.strikeAge += dt;
      swell = strikeSwell(this.strikeAge, this.strikeDelay);
      if (this.strikeAge > this.strikeDelay + 0.4) this.strikeAge = -1;
    }
    this.tension = Math.max(0, Math.min(1, Math.max(state.proximity * 0.65, swell * (0.4 + 0.6 * Math.max(0.5, state.proximity)))));

    this.heartIn -= dt;
    if (state.lowHealth > 0.02) {
      if (this.heartIn <= 0) {
        emit('heartbeat', 0.4 + 0.6 * state.lowHealth);
        this.heartIn = heartInterval(state.lowHealth);
      }
    } else {
      this.heartIn = 0;
    }

    this.breathIn -= dt;
    const breath = breathing(state.breathless, state.cold);
    if (breath && this.breathIn <= 0) {
      emit(breath.kind, breath.volume);
      this.breathIn = breath.interval;
    } else if (!breath) {
      this.breathIn = Math.min(this.breathIn, 0.6);
    }
  }

  reset(): void {
    this.strikeAge = -1;
    this.tension = 0;
    this.heartIn = 0;
    this.breathIn = 0;
  }
}

/** The continuous part: a dread drone under a hunter, and thin wind in the cold. */
export class BodyLoops {
  private readonly dread: Loop;
  private readonly cold: Loop;

  constructor(
    mixer: Mixer,
    rand: () => number = Math.random,
  ) {
    this.dread = new Loop(mixer.ac, mixer.over, () => mixer.store.loop('dread'), rand);
    this.cold = new Loop(mixer.ac, mixer.over, () => mixer.store.loop('cold'), rand);
  }

  /** The drone throbs faster, and rises, as the danger closes. */
  update(tension: number, cold: number, rate = 1, when?: number): void {
    this.dread.set(0.75 * Math.pow(tension, 1.4), rate * (0.85 + 0.35 * tension), when, 0.12);
    this.cold.set(cold, rate, when, 0.3);
  }

  stop(): void {
    this.dread.stop(0.3);
    this.cold.stop(0.3);
  }
}
