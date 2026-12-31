/**
 * The six set pieces as data and the bed that plays them: looping layers that
 * build, small sounds scattered over them at a rising rate, and a tidy end.
 */
import type { SetPieceKind } from '../core/types';
import { Loop } from './loops';
import type { Mixer } from './mixer';
import type { AnySfxId } from './sfx';
import type { Bank, NoiseColor } from './synth';

/** [at the start, when fully built] */
type Ramp = readonly [number, number];

export interface BedLayer {
  noise?: NoiseColor | 'crackle';
  wave?: OscillatorType;
  pitch?: number;
  type: BiquadFilterType;
  q: number;
  freq: Ramp;
  level: Ramp;
  /** Slow swell of the level: rate in Hz and depth 0..1. */
  swell?: readonly [number, number];
}

export interface BedGrain {
  id: AnySfxId;
  /** Average plays per second. */
  rate: Ramp;
  volume: Ramp;
  /** Seconds into the set piece before the first one. */
  after?: number;
}

export interface SetPieceSpec {
  stinger: AnySfxId;
  /** Seconds to reach full strength. */
  build: number;
  layers: readonly BedLayer[];
  grains: readonly BedGrain[];
  /** Low-pass over the rest of the world while it lasts, Hz; 0 for none. */
  cover: number;
  /** 0..1 forced river loudness. */
  river: number;
}

export const SET_PIECES: Record<SetPieceKind, SetPieceSpec> = {
  avalancheChase: {
    stinger: 'stingAvalanche',
    build: 9,
    layers: [
      { noise: 'brown', type: 'lowpass', q: 0, freq: [180, 700], level: [0.15, 0.75], swell: [3.1, 0.3] },
      { noise: 'pink', type: 'bandpass', q: 0.6, freq: [300, 900], level: [0.05, 0.55], swell: [6.3, 0.35] },
      { noise: 'white', type: 'highpass', q: 0, freq: [4200, 2000], level: [0, 0.11] },
      { wave: 'sine', pitch: 43, type: 'lowpass', q: 0, freq: [200, 200], level: [0.05, 0.25], swell: [1.7, 0.5] },
    ],
    grains: [{ id: 'debrisThud', rate: [0.4, 4], volume: [0.25, 1], after: 1.5 }],
    cover: 0,
    river: 0,
  },
  stampede: {
    stinger: 'stingStampede',
    build: 8,
    layers: [
      { noise: 'brown', type: 'lowpass', q: 0, freq: [130, 420], level: [0.25, 0.6], swell: [7.4, 0.6] },
      { noise: 'pink', type: 'bandpass', q: 0.8, freq: [350, 800], level: [0, 0.22], swell: [9.2, 0.7] },
    ],
    grains: [
      { id: 'hoof', rate: [2, 8], volume: [0.2, 1] },
      { id: 'yakBell', rate: [0.3, 2.4], volume: [0.2, 0.8], after: 1.5 },
      { id: 'snort', rate: [0.1, 0.8], volume: [0.2, 0.9], after: 2.5 },
    ],
    cover: 0,
    river: 0,
  },
  bridgeCollapse: {
    stinger: 'stingBridge',
    build: 6,
    layers: [
      { noise: 'pink', type: 'bandpass', q: 0.5, freq: [800, 1300], level: [0.2, 0.5], swell: [0.7, 0.2] },
      { noise: 'pink', type: 'bandpass', q: 9, freq: [480, 620], level: [0.05, 0.3], swell: [0.45, 0.8] },
    ],
    grains: [
      { id: 'creak', rate: [0.7, 2], volume: [0.5, 1] },
      { id: 'ropeTwang', rate: [0.25, 1], volume: [0.4, 1], after: 1 },
      { id: 'plankCrack', rate: [0.3, 2.2], volume: [0.4, 1], after: 1.2 },
    ],
    cover: 0,
    river: 1,
  },
  rockslide: {
    stinger: 'stingRockslide',
    build: 5,
    layers: [
      { noise: 'brown', type: 'lowpass', q: 0, freq: [300, 700], level: [0.2, 0.5], swell: [5.5, 0.5] },
      { noise: 'crackle', type: 'bandpass', q: 0.7, freq: [900, 1700], level: [0.1, 0.45] },
    ],
    grains: [
      { id: 'rockBounce', rate: [0.8, 2.2], volume: [0.4, 1] },
      { id: 'rockClatter', rate: [1, 3], volume: [0.3, 0.9], after: 0.6 },
    ],
    cover: 0,
    river: 0,
  },
  blizzardFront: {
    stinger: 'stingBlizzard',
    build: 7,
    layers: [
      { noise: 'pink', type: 'bandpass', q: 0.5, freq: [420, 900], level: [0.2, 0.85], swell: [0.33, 0.45] },
      { noise: 'white', type: 'bandpass', q: 14, freq: [900, 1500], level: [0.02, 0.22], swell: [0.21, 0.8] },
      { noise: 'white', type: 'highpass', q: 0, freq: [5200, 2800], level: [0, 0.09], swell: [0.57, 0.5] },
      { noise: 'brown', type: 'lowpass', q: 0, freq: [250, 500], level: [0.15, 0.4] },
    ],
    grains: [
      { id: 'wraithVoice', rate: [0.15, 0.55], volume: [0.3, 0.9], after: 2.5 },
      { id: 'gustHit', rate: [0.3, 0.7], volume: [0.5, 1], after: 1 },
    ],
    cover: 2600,
    river: 0,
  },
  iceBreakup: {
    stinger: 'stingIce',
    build: 7,
    layers: [
      { noise: 'brown', type: 'lowpass', q: 0, freq: [160, 380], level: [0.2, 0.55], swell: [0.9, 0.5] },
      { noise: 'pink', type: 'bandpass', q: 1.2, freq: [700, 1200], level: [0.03, 0.22], swell: [1.4, 0.7] },
    ],
    grains: [
      { id: 'iceBoom', rate: [0.25, 0.8], volume: [0.5, 1] },
      { id: 'crackRun', rate: [0.5, 2.4], volume: [0.35, 1], after: 0.8 },
      { id: 'waterSlap', rate: [0.3, 1.6], volume: [0.3, 0.9], after: 2 },
    ],
    cover: 0,
    river: 0.35,
  },
};

export const SET_PIECE_KINDS = Object.keys(SET_PIECES) as SetPieceKind[];

export const rampAt = (ramp: Ramp, k: number) => ramp[0] + (ramp[1] - ramp[0]) * Math.max(0, Math.min(1, k));

/** How built-up a set piece is after `age` seconds. */
export function buildUp(spec: SetPieceSpec, age: number): number {
  const x = Math.max(0, Math.min(1, age / spec.build));
  return x * x * (3 - 2 * x);
}

/** Decides when each scattered sound of a bed plays. Pure but for the random source. */
export class GrainClock {
  private readonly next: number[];

  constructor(
    private spec: SetPieceSpec,
    private rand: () => number = Math.random,
  ) {
    this.next = spec.grains.map((g) => (g.after ?? 0) + rand() * 0.3);
  }

  tick(age: number, emit: (id: AnySfxId, volume: number) => void): void {
    const k = buildUp(this.spec, age);
    for (let i = 0; i < this.spec.grains.length; i++) {
      const grain = this.spec.grains[i];
      if (age < this.next[i]) continue;
      const rate = Math.max(0.05, rampAt(grain.rate, k));
      this.next[i] = age + (0.55 + this.rand() * 0.9) / rate;
      emit(grain.id, rampAt(grain.volume, k) * (0.75 + this.rand() * 0.25));
    }
  }
}

/** Longest a bed may run if 'setPiece:ended' never arrives. */
export const SET_PIECE_TIMEOUT = 60;

export class SetPieceBed {
  private readonly loops: Loop[];
  private readonly clock: GrainClock;
  readonly spec: SetPieceSpec;

  constructor(
    private mixer: Mixer,
    readonly kind: SetPieceKind,
    rand: () => number = Math.random,
  ) {
    this.spec = SET_PIECES[kind];
    this.loops = this.spec.layers.map(
      (layer) =>
        new Loop(
          mixer.ac,
          mixer.bed,
          {
            buffer: layer.noise ? mixer.bank[layer.noise as keyof Bank & NoiseColor] : undefined,
            wave: layer.wave,
            pitch: layer.pitch,
            type: layer.type,
            freq: layer.freq[0],
            q: layer.q,
          },
          rand,
        ),
    );
    this.clock = new GrainClock(this.spec, rand);
  }

  /** `age` in seconds since it began, `rate` below 1 in slow motion. */
  update(age: number, rate: number, emit: (id: AnySfxId, volume: number) => void, when?: number): void {
    const k = buildUp(this.spec, age);
    const time = when ?? this.mixer.ac.currentTime;
    for (let i = 0; i < this.loops.length; i++) {
      const layer = this.spec.layers[i];
      let level = rampAt(layer.level, k);
      if (layer.swell) level *= 1 + layer.swell[1] * Math.sin(age * layer.swell[0] * Math.PI * 2 + i * 1.7);
      this.loops[i].set(level * BED_LEVEL, rampAt(layer.freq, k), rate, time);
    }
    this.clock.tick(age, emit);
  }

  stop(fade: number): void {
    for (const loop of this.loops) loop.stop(fade);
  }
}

/** Overall level of the set-piece layers, set from offline measurements. */
const BED_LEVEL = 0.42;
