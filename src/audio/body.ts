/**
 * The tension systems that are heard from inside: heartbeat, breathing, the thin
 * wind of cold, and the pulse that rises as a hunter closes in.
 */
import type { CreatureKind } from '../core/types';
import { Loop } from './loops';
import type { Mixer } from './mixer';
import type { AnySfxId } from './sfx';
import { breathing, heartInterval, IMPACT_DELAY, strikeSwell } from './tension';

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
  strike(kind: CreatureKind): void {
    // A second attacker must not reset the swell of a blow about to land.
    if (this.strikeAge >= 0 && this.strikeDelay - this.strikeAge > 0 && this.strikeDelay - this.strikeAge < IMPACT_DELAY[kind]) return;
    this.strikeAge = 0;
    this.strikeDelay = IMPACT_DELAY[kind];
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
  private readonly loops: Loop[];
  private phase = 0;

  constructor(
    private mixer: Mixer,
    rand: () => number = Math.random,
  ) {
    const { ac, bank } = mixer;
    this.loops = [
      new Loop(ac, mixer.stinger, { wave: 'sawtooth', pitch: 73.4, type: 'bandpass', freq: 300, q: 1 }, rand),
      new Loop(ac, mixer.stinger, { wave: 'sawtooth', pitch: 77.8, type: 'bandpass', freq: 420, q: 1.2 }, rand),
      new Loop(ac, mixer.stinger, { buffer: bank.white, type: 'bandpass', freq: 1800, q: 7 }, rand),
      new Loop(ac, mixer.body, { buffer: bank.white, type: 'bandpass', freq: 2500, q: 9 }, rand),
    ];
  }

  update(tension: number, cold: number, dt: number, rate = 1, when = this.mixer.ac.currentTime): void {
    // The drone throbs, faster as the danger closes.
    this.phase += dt * (1.2 + 5 * tension);
    const throb = 0.7 + 0.3 * Math.sin(this.phase * Math.PI * 2);
    const level = Math.pow(tension, 1.4);
    this.loops[0].set(level * 0.3 * throb, 300 + 500 * tension, rate, when, 0.08);
    this.loops[1].set(level * 0.22 * throb, 420 + 800 * tension, rate, when, 0.08);
    this.loops[2].set(Math.pow(tension, 2.2) * 0.26, 1500 + 1500 * tension, rate, when, 0.08);
    this.loops[3].set(cold * 0.22 * (0.75 + 0.25 * Math.sin(this.phase * 0.9)), 2300 + 500 * Math.sin(this.phase * 0.37), rate, when, 0.3);
  }

  stop(): void {
    for (const loop of this.loops) loop.stop(0.3);
  }
}
