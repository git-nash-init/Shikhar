/**
 * Small building blocks for generated sound, used only to render buffers ahead of
 * time on an OfflineAudioContext; nothing here runs while the sound plays.
 * Every source gets an envelope that starts and ends at zero, so nothing clicks.
 */

import { fillNoise, type NoiseKind } from './dsp';

export type NoiseColor = 'white' | 'pink' | 'brown';
export type WaveName = 'sine' | 'triangle' | 'square' | 'sawtooth' | 'reed' | 'string';

/** Buffers and wave tables built once per context. */
export interface Bank {
  white: AudioBuffer;
  pink: AudioBuffer;
  brown: AudioBuffer;
  crackle: AudioBuffer;
  reed: PeriodicWave;
  string: PeriodicWave;
}

const NOISE_SECONDS: Record<NoiseKind, readonly [seconds: number, seed: number]> = { white: [2, 11], pink: [3, 23], brown: [3, 37], crackle: [4, 41] };

export type NoiseSet = Record<NoiseKind, AudioBuffer>;

/** The noise the synths draw on; a buffer may be shared by any number of contexts of the same rate. */
export function buildNoise(ac: BaseAudioContext): NoiseSet {
  const rate = ac.sampleRate;
  const made: Partial<NoiseSet> = {};
  // Each colour is made when first asked for, so no one job pays for all four.
  const make = (kind: NoiseKind) => {
    let buffer = made[kind];
    if (!buffer) {
      const [seconds, seed] = NOISE_SECONDS[kind];
      buffer = made[kind] = ac.createBuffer(1, Math.floor(rate * seconds), rate);
      fillNoise(buffer.getChannelData(0), kind, rate, seed);
    }
    return buffer;
  };
  return {
    get white() {
      return make('white');
    },
    get pink() {
      return make('pink');
    },
    get brown() {
      return make('brown');
    },
    get crackle() {
      return make('crackle');
    },
  };
}

/** Noise plus this context's wave tables, which are only made if a sound needs them. */
export function bankFor(ac: BaseAudioContext, noise: NoiseSet): Bank {
  const wave = (amps: readonly number[]) => {
    const real = new Float32Array(amps.length + 1);
    const imag = new Float32Array(amps.length + 1);
    for (let i = 0; i < amps.length; i++) imag[i + 1] = amps[i];
    return ac.createPeriodicWave(real, imag);
  };
  let reed: PeriodicWave | undefined;
  let string: PeriodicWave | undefined;
  return {
    get white() {
      return noise.white;
    },
    get pink() {
      return noise.pink;
    },
    get brown() {
      return noise.brown;
    },
    get crackle() {
      return noise.crackle;
    },
    get reed() {
      return (reed ??= wave([1, 0.55, 0.7, 0.45, 0.35, 0.3, 0.18, 0.12, 0.08, 0.06]));
    },
    get string() {
      return (string ??= wave([1, 0.7, 0.55, 0.42, 0.36, 0.3, 0.22, 0.2, 0.15, 0.12, 0.1, 0.08]));
    },
  };
}

/** One sound being built. */
export interface Patch {
  ac: BaseAudioContext;
  bank: Bank;
  out: AudioNode;
  /** Start time of the whole sound. */
  t: number;
  /** Multiplies every frequency. */
  pitch: number;
  rand: () => number;
  sources: AudioScheduledSourceNode[];
  /** Latest stop time of any source, and that source. */
  end: number;
  last: AudioScheduledSourceNode | null;
}

export function createPatch(
  ac: BaseAudioContext,
  bank: Bank,
  out: AudioNode,
  t: number,
  pitch: number,
  rand: () => number,
): Patch {
  return { ac, bank, out, t, pitch, rand, sources: [], end: t, last: null };
}

export interface Envelope {
  /** Offset from the start of the sound, seconds. */
  at?: number;
  attack?: number;
  hold?: number;
  decay: number;
  gain: number;
}

export interface FilterSpec {
  type: BiquadFilterType;
  freq: number;
  /** Frequency reached at the end of the sweep. */
  to?: number;
  q?: number;
}

export interface Tremolo {
  rate: number;
  /** 0..1 */
  depth: number;
}

export interface ToneSpec extends Envelope {
  wave?: WaveName;
  freq: number;
  to?: number;
  /** Seconds taken to reach `to`; defaults to the whole note. */
  glide?: number;
  filter?: FilterSpec;
  vibrato?: { rate: number; cents: number; delay?: number };
  tremolo?: Tremolo;
}

export interface NoiseSpec extends Envelope {
  color?: NoiseKind;
  filter?: FilterSpec;
  filter2?: FilterSpec;
  tremolo?: Tremolo;
}

const MIN_RAMP = 0.003;
const FLOOR = 0.001;

/** Writes a zero -> peak -> zero envelope and returns the time it reaches zero again. */
export function envelope(param: AudioParam, start: number, e: Envelope): number {
  const attack = Math.max(MIN_RAMP, e.attack ?? 0.005);
  const hold = e.hold ?? 0;
  const decay = Math.max(0.01, e.decay);
  const peak = Math.max(0.0001, e.gain);
  const top = start + attack;
  const fall = top + hold;
  const low = fall + decay;
  param.setValueAtTime(0, start);
  param.linearRampToValueAtTime(peak, top);
  if (hold > 0) param.setValueAtTime(peak, fall);
  param.exponentialRampToValueAtTime(peak * FLOOR * 4, low);
  param.linearRampToValueAtTime(0, low + 0.008);
  return low + 0.008;
}

function track(p: Patch, source: AudioScheduledSourceNode, stopAt: number): void {
  p.sources.push(source);
  if (stopAt >= p.end || !p.last) {
    p.end = stopAt;
    p.last = source;
  }
}

function filterNode(p: Patch, spec: FilterSpec, start: number, stop: number): BiquadFilterNode {
  const node = p.ac.createBiquadFilter();
  node.type = spec.type;
  node.Q.value = spec.q ?? 0.8;
  node.frequency.setValueAtTime(clampFreq(spec.freq * p.pitch, p.ac.sampleRate), start);
  if (spec.to !== undefined) node.frequency.exponentialRampToValueAtTime(clampFreq(spec.to * p.pitch, p.ac.sampleRate), stop);
  return node;
}

export function clampFreq(f: number, sampleRate = 44100): number {
  // Renders run at lower rates: keep under the Nyquist limit of this one.
  return Math.max(20, Math.min(18000, sampleRate * 0.45, f));
}

/** Gain stage that wobbles between 1 and 1 - depth. */
function tremoloNode(p: Patch, spec: Tremolo, start: number, stop: number): GainNode {
  const stage = p.ac.createGain();
  stage.gain.value = 1 - spec.depth / 2;
  const lfo = p.ac.createOscillator();
  lfo.frequency.value = spec.rate;
  const amount = p.ac.createGain();
  amount.gain.value = spec.depth / 2;
  lfo.connect(amount);
  amount.connect(stage.gain);
  lfo.start(start);
  lfo.stop(stop + 0.01);
  p.sources.push(lfo);
  return stage;
}

export function tone(p: Patch, s: ToneSpec): void {
  const start = p.t + (s.at ?? 0);
  const amp = p.ac.createGain();
  const stop = envelope(amp.gain, start, s);
  const osc = p.ac.createOscillator();
  const wave = s.wave ?? 'sine';
  if (wave === 'reed' || wave === 'string') osc.setPeriodicWave(p.bank[wave]);
  else osc.type = wave;
  osc.frequency.setValueAtTime(clampFreq(s.freq * p.pitch, p.ac.sampleRate), start);
  if (s.to !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(clampFreq(s.to * p.pitch, p.ac.sampleRate), s.glide !== undefined ? start + s.glide : stop);
  }
  if (s.vibrato) {
    const lfo = p.ac.createOscillator();
    lfo.frequency.value = s.vibrato.rate;
    const depth = p.ac.createGain();
    const delay = s.vibrato.delay ?? 0;
    depth.gain.setValueAtTime(0, start);
    depth.gain.linearRampToValueAtTime(s.vibrato.cents, start + delay + 0.15);
    lfo.connect(depth);
    depth.connect(osc.detune);
    lfo.start(start);
    lfo.stop(stop + 0.01);
    p.sources.push(lfo);
  }
  let head: AudioNode = osc;
  if (s.filter) {
    const f = filterNode(p, s.filter, start, stop);
    head.connect(f);
    head = f;
  }
  if (s.tremolo) {
    const stage = tremoloNode(p, s.tremolo, start, stop);
    head.connect(stage);
    head = stage;
  }
  head.connect(amp);
  amp.connect(p.out);
  osc.start(start);
  osc.stop(stop + 0.01);
  track(p, osc, stop + 0.01);
}

export function noise(p: Patch, s: NoiseSpec): void {
  const start = p.t + (s.at ?? 0);
  const amp = p.ac.createGain();
  const stop = envelope(amp.gain, start, s);
  const source = p.ac.createBufferSource();
  const buffer = p.bank[s.color ?? 'white'];
  source.buffer = buffer;
  source.loop = true;
  let head: AudioNode = source;
  if (s.filter) {
    const f = filterNode(p, s.filter, start, stop);
    head.connect(f);
    head = f;
  }
  if (s.filter2) {
    const f = filterNode(p, s.filter2, start, stop);
    head.connect(f);
    head = f;
  }
  if (s.tremolo) {
    const stage = tremoloNode(p, s.tremolo, start, stop);
    head.connect(stage);
    head = stage;
  }
  head.connect(amp);
  amp.connect(p.out);
  source.start(start, p.rand() * (buffer.duration || 1) * 0.9);
  source.stop(stop + 0.01);
  track(p, source, stop + 0.01);
}

/** Struck metal: inharmonic partials, the upper ones dying sooner. */
export function bell(
  p: Patch,
  freq: number,
  gain: number,
  decay: number,
  at = 0,
  partials: readonly (readonly [number, number, number])[] = BELL_PARTIALS,
): void {
  for (let i = 0; i < partials.length; i++) {
    const [ratio, level, length] = partials[i];
    tone(p, { freq: freq * ratio, gain: gain * level, decay: decay * length, at, attack: 0.004 });
  }
}

export const BELL_PARTIALS = [
  [1, 1, 1],
  [2.0, 0.5, 0.7],
  [2.76, 0.35, 0.5],
  [5.4, 0.15, 0.25],
] as const;

// ---------------------------------------------------------------- composites

/** A short run of grains, for crunching, crackling and splintering textures. */
export function grains(p: Patch, count: number, spacing: number, freq: number, q: number, decay: number, gain: number, at = 0): void {
  for (let i = 0; i < count; i++) {
    noise(p, {
      at: at + i * spacing * (0.7 + p.rand() * 0.6),
      gain: gain * (0.6 + p.rand() * 0.4),
      attack: 0.003,
      decay: decay * (0.7 + p.rand() * 0.6),
      filter: { type: 'bandpass', freq: freq * (0.75 + p.rand() * 0.5), q },
    });
  }
}

/** A hollow knock: stone or timber being struck. */
export function knock(p: Patch, at: number, freq: number, gain: number): void {
  tone(p, { wave: 'triangle', at, freq: freq * (0.95 + p.rand() * 0.1), to: freq * 0.55, gain, attack: 0.003, decay: 0.12 });
  noise(p, { at, gain: gain * 0.9, attack: 0.003, decay: 0.05, filter: { type: 'bandpass', freq: freq * 3.2, q: 1.2 } });
}

/** A heavy body landing: a pitched drop for the weight, a dull burst for the surface. */
export function thud(p: Patch, at: number, freq: number, gain: number, decay = 0.2): void {
  tone(p, { at, freq: freq * (0.92 + p.rand() * 0.16), to: freq * 0.4, gain, attack: 0.003, decay });
  noise(p, { at, color: 'pink', gain: gain * 1.1, attack: 0.003, decay: decay * 0.7, filter: { type: 'lowpass', freq: freq * 6, to: freq * 2.5 } });
}

export interface Formant {
  freq: number;
  to?: number;
  q: number;
  gain: number;
}

export interface VoiceSpec {
  at?: number;
  /** Fundamental of the vocal folds and where it ends. */
  freq: number;
  to?: number;
  formants: readonly Formant[];
  attack: number;
  hold: number;
  decay: number;
  gain: number;
  /** Rate (Hz) and depth of the growl in the throat. */
  rough?: Tremolo;
  /** Level of breath noise relative to the voiced source. */
  breath?: number;
}

/**
 * A creature's voice: a buzzing source with an unsteady pitch plus breath,
 * both pushed through the same few resonances of a throat.
 */
export function voiceBox(p: Patch, s: VoiceSpec): void {
  const start = p.t + (s.at ?? 0);
  const amp = p.ac.createGain();
  const stop = envelope(amp.gain, start, s);
  const throat = p.ac.createGain();
  const osc = p.ac.createOscillator();
  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(clampFreq(s.freq * p.pitch, p.ac.sampleRate), start);
  // Rise into the note, then sag: nothing alive holds a pitch.
  const span = stop - start;
  osc.frequency.exponentialRampToValueAtTime(clampFreq(s.freq * p.pitch * (1.05 + p.rand() * 0.08), p.ac.sampleRate), start + span * 0.3);
  osc.frequency.exponentialRampToValueAtTime(clampFreq((s.to ?? s.freq * 0.8) * p.pitch, p.ac.sampleRate), stop);
  const jitter = p.ac.createOscillator();
  jitter.frequency.value = 6 + p.rand() * 9;
  const cents = p.ac.createGain();
  cents.gain.value = 35 + p.rand() * 30;
  jitter.connect(cents);
  cents.connect(osc.detune);
  osc.connect(throat);

  const breath = p.ac.createBufferSource();
  breath.buffer = p.bank.pink;
  breath.loop = true;
  const air = p.ac.createGain();
  air.gain.value = s.breath ?? 0.6;
  breath.connect(air);
  air.connect(throat);

  let head: AudioNode = throat;
  if (s.rough) {
    const stage = tremoloNode(p, s.rough, start, stop);
    head.connect(stage);
    head = stage;
  }
  for (let i = 0; i < s.formants.length; i++) {
    const f = s.formants[i];
    const node = filterNode(p, { type: 'bandpass', freq: f.freq, to: f.to, q: f.q }, start, stop);
    const level = p.ac.createGain();
    level.gain.value = f.gain;
    head.connect(node);
    node.connect(level);
    level.connect(amp);
  }
  amp.connect(p.out);
  osc.start(start);
  osc.stop(stop + 0.01);
  jitter.start(start);
  jitter.stop(stop + 0.01);
  breath.start(start, p.rand() * 2);
  breath.stop(stop + 0.01);
  p.sources.push(jitter, breath);
  track(p, osc, stop + 0.01);
}

/** Air moving past: a band of noise that sweeps up through its swell and falls away. */
export function whoosh(p: Patch, at: number, from: number, to: number, attack: number, decay: number, gain: number, q = 1.8): void {
  noise(p, { at, gain, attack, decay, filter: { type: 'bandpass', freq: from, to, q } });
  noise(p, { at: at + attack * 0.5, color: 'pink', gain: gain * 0.7, attack: attack * 0.6, decay, filter: { type: 'bandpass', freq: from * 0.7, to: to * 0.35, q: 0.8 } });
}

/** A singing bowl: paired partials a few hertz apart, so it slowly beats. */
export const BOWL_PARTIALS = [
  [1, 1, 1],
  [1.004, 0.8, 1],
  [2.71, 0.55, 0.7],
  [2.722, 0.4, 0.7],
  [5.15, 0.2, 0.4],
] as const;
