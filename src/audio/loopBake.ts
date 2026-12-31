/**
 * Every continuous sound as a short loop of samples: ambience, the body, and two
 * layers for each set piece. Each is periodic by construction (periodic noise,
 * filters run round the loop, whole numbers of swells and cycles), so there is no
 * point at which it can click. Pure.
 */
import type { SetPieceKind } from '../core/types';
import { chatter, fillNoise, filterLoop, swell, toneLoop, type FilterKind, type NoiseKind } from './dsp';
import { SET_PIECES, SET_PIECE_KINDS, type BedLayer } from './setpieces';

export interface LoopLayer {
  noise?: NoiseKind;
  /** A steady tone instead of noise; a sawtooth when `saw`. */
  tone?: number;
  saw?: boolean;
  filter?: readonly [FilterKind, number, number];
  level: number;
  /** [swells over the whole loop, depth] */
  swell?: readonly [number, number];
  /** [steps over the whole loop, depth] */
  chatter?: readonly [number, number];
}

export interface LoopDef {
  seconds: number;
  rate: number;
  layers: readonly LoopLayer[];
}

export type AmbienceLoopId = 'wind' | 'whistle' | 'rustle' | 'river' | 'fire' | 'stream' | 'drone';
export type BodyLoopId = 'dread' | 'cold';
export type BedPart = 'low' | 'high';
export type BedLoopId = `${SetPieceKind}:${BedPart}`;
export type LoopId = AmbienceLoopId | BodyLoopId | BedLoopId;

/** Pitch at which the wind and whistle loops were filtered; playback rate moves it. */
export const WIND_FREQ = 600;
export const WHISTLE_FREQ = 1150;

const FIXED: Record<AmbienceLoopId | BodyLoopId, LoopDef> = {
  wind: { seconds: 3, rate: 12000, layers: [{ noise: 'pink', filter: ['bandpass', WIND_FREQ, 0.7], level: 1 }] },
  whistle: { seconds: 2, rate: 12000, layers: [{ noise: 'white', filter: ['bandpass', WHISTLE_FREQ, 18], level: 1 }] },
  rustle: { seconds: 1.5, rate: 22050, layers: [{ noise: 'white', filter: ['highpass', 2600, 0.7], level: 1, chatter: [11, 0.35] }] },
  river: { seconds: 2.5, rate: 16000, layers: [{ noise: 'pink', filter: ['bandpass', 1100, 0.6], level: 1, chatter: [17, 0.2] }] },
  fire: {
    seconds: 3,
    rate: 16000,
    layers: [
      { noise: 'crackle', filter: ['highpass', 700, 0.7], level: 1 },
      { noise: 'brown', filter: ['bandpass', 420, 0.7], level: 0.4, chatter: [22, 0.3] },
    ],
  },
  stream: { seconds: 2.5, rate: 12000, layers: [{ noise: 'white', filter: ['bandpass', 2100, 2.2], level: 1, chatter: [31, 0.8] }] },
  drone: {
    seconds: 3,
    rate: 8000,
    layers: [
      { noise: 'pink', filter: ['bandpass', 294, 45], level: 1 },
      { noise: 'pink', filter: ['bandpass', 441, 45], level: 1 },
    ],
  },
  dread: {
    seconds: 2,
    rate: 8000,
    layers: [
      { tone: 73.5, saw: true, filter: ['bandpass', 500, 1], level: 0.3, swell: [4, 0.3] },
      { tone: 78, saw: true, filter: ['bandpass', 800, 1.2], level: 0.22, swell: [4, 0.3] },
      { noise: 'white', filter: ['bandpass', 2400, 7], level: 0.16 },
    ],
  },
  cold: { seconds: 2, rate: 12000, layers: [{ noise: 'white', filter: ['bandpass', 2500, 9], level: 0.22, swell: [1, 0.25] }] },
};

/** Overall level of the set-piece layers, set from offline measurements. */
export const BED_LEVEL = 0.42;
export const BED_SECONDS = 2.5;
const BED_RATE: Record<BedPart, number> = { low: 6000, high: 12000 };

/** The rumble goes in one loop and everything that hisses, groans or roars in the other. */
export function bedPart(layer: BedLayer): BedPart {
  return layer.wave || layer.noise === 'brown' ? 'low' : 'high';
}

function bedDef(kind: SetPieceKind, part: BedPart): LoopDef {
  const layers = SET_PIECES[kind].layers
    .filter((l) => bedPart(l) === part)
    .map(
      (l): LoopLayer => ({
        noise: l.noise,
        tone: l.wave ? l.pitch : undefined,
        // Baked nearer the built-up colour; the playback rate sweeps up to it.
        filter: [l.type as FilterKind, l.freq[0] + (l.freq[1] - l.freq[0]) * 0.75, l.q],
        level: l.level[1] * BED_LEVEL,
        swell: l.swell ? [l.swell[0] * BED_SECONDS, l.swell[1]] : undefined,
      }),
    );
  return { seconds: BED_SECONDS, rate: BED_RATE[part], layers };
}

export const LOOP_DEFS = {
  ...FIXED,
  ...Object.fromEntries(
    SET_PIECE_KINDS.flatMap((kind) =>
      (['low', 'high'] as const).filter((part) => SET_PIECES[kind].layers.some((l) => bedPart(l) === part)).map((part) => [`${kind}:${part}`, bedDef(kind, part)]),
    ),
  ),
} as Record<LoopId, LoopDef>;

/** Renders one layer of a loop into `out`; called once per layer so that no step is long. */
export function bakeLayer(out: Float32Array, rate: number, layer: LoopLayer, seed: number): void {
  let data = layer.tone !== undefined ? toneLoop(out.length, rate, layer.tone, layer.saw ? 24 : 1) : fillNoise(new Float32Array(out.length), layer.noise ?? 'white', rate, seed);
  if (layer.filter) data = filterLoop(data, rate, layer.filter[0], layer.filter[1], layer.filter[2]);
  if (layer.swell) swell(data, layer.swell[0], layer.swell[1], seed % 6);
  if (layer.chatter) chatter(data, layer.chatter[0], layer.chatter[1], seed + 3);
  for (let i = 0; i < out.length; i++) out[i] += data[i] * layer.level;
}

export function bakeLoop(id: LoopId): Float32Array {
  const def = LOOP_DEFS[id];
  const out = new Float32Array(Math.round(def.seconds * def.rate));
  def.layers.forEach((layer, i) => bakeLayer(out, def.rate, layer, 101 + i * 977));
  return out;
}
