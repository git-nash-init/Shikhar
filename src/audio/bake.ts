/**
 * Turns the synths and the score into buffers on an OfflineAudioContext. Nothing
 * here touches the live graph: it all runs ahead of time, in the background.
 */
import { takesOf } from './catalog';
import { foldInto, lehmer } from './dsp';
import { playNote } from './music';
import { SFX, type AnySfxId } from './sfx';
import { bankFor, createPatch, type Bank, type NoiseSet } from './synth';
import { composeBar, STYLES, type Note, type ScoreState } from './theory';

/** The browser pieces the renderer needs, so that tests can stand in for them. */
export interface RenderEnv {
  offline(length: number, rate: number): OfflineAudioContext;
  /** A mono buffer holding these samples. */
  buffer(data: Float32Array, rate: number): AudioBuffer;
  noise(rate: number): NoiseSet;
  /** Lets go of the noise once everything asked for has been made. */
  release(): void;
}

// ------------------------------------------------------------ a dry run

const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {} });
const node = () => ({ connect() {}, disconnect() {}, start() {}, stop() {}, setPeriodicWave() {}, gain: param(), frequency: param(), Q: param(), detune: param() });
const DRY = { createGain: node, createOscillator: node, createBufferSource: node, createBiquadFilter: node } as unknown as BaseAudioContext;
const DRY_BANK = { white: {}, pink: {}, brown: {}, crackle: {}, reed: {}, string: {} } as unknown as Bank;

/** Seconds a build lasts, found by building it once against nothing. */
function lengthOf(build: (ac: BaseAudioContext, bank: Bank, out: AudioNode) => number): number {
  return build(DRY, DRY_BANK, node() as unknown as AudioNode);
}

/** The same random numbers every time for one take of one sound. */
export function takeSeed(id: string, take: number): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return (Math.abs(h + take * 7919) % 2147483000) + 1;
}

export function buildSfx(id: AnySfxId, take: number, ac: BaseAudioContext, bank: Bank, out: AudioNode): number {
  const rand = lehmer(takeSeed(id, take));
  // Takes differ a little in pitch as well as in their noise.
  const spread = takesOf(id) > 1 ? (SFX[id].pitchVar ?? 0) * 0.6 : 0;
  const patch = createPatch(ac, bank, out, 0, 1 + (rand() * 2 - 1) * spread, rand);
  SFX[id].synth(patch);
  return patch.end;
}

export async function renderSfx(env: RenderEnv, id: AnySfxId, take: number, rate: number): Promise<AudioBuffer> {
  const seconds = lengthOf((ac, bank, out) => buildSfx(id, take, ac, bank, out));
  const ac = env.offline(Math.ceil((seconds + 0.005) * rate), rate);
  buildSfx(id, take, ac, bankFor(ac, env.noise(rate)), ac.destination);
  return trim(env, await ac.startRendering(), rate);
}

/** Cuts the part of a tail that is too quiet to be heard, which is memory for nothing. */
export function trim(env: RenderEnv, buffer: AudioBuffer, rate: number): AudioBuffer {
  const data = buffer.getChannelData(0);
  let peak = 0;
  for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
  const floor = peak * 0.006;
  let last = data.length - 1;
  while (last > 0 && Math.abs(data[last]) <= floor) last--;
  const fade = Math.round(rate * 0.012);
  if (peak === 0 || last + fade >= data.length) return buffer;
  const kept = data.slice(0, last + fade);
  for (let i = 0; i < fade; i++) kept[kept.length - 1 - i] *= i / fade;
  return env.buffer(kept, rate);
}

// ------------------------------------------------------------ music

export interface MusicSpec {
  state: ScoreState;
  /** Boss phase, 0..2. */
  level: number;
  bars: number;
  /** Bar the loop returns to; -1 for a piece that plays once. */
  loopBar: number;
  rate: number;
  /** Seconds kept after the last bar of a piece that plays once. */
  tail?: number;
}

export type MusicKey = 'menu' | 'camp' | 'explore' | 'danger' | 'setpiece' | 'boss0' | 'boss1' | 'boss2' | 'victory' | 'defeat';

const loop = (state: ScoreState, bars: number, level = 0, rate = 16000): MusicSpec => ({ state, level, bars, loopBar: 0, rate });

export const MUSIC: Record<MusicKey, MusicSpec> = {
  menu: loop('menu', 8, 0, 12000),
  camp: loop('camp', 6, 0, 12000),
  explore: loop('explore', 8, 0, 12000),
  danger: loop('danger', 4, 0, 12000),
  setpiece: loop('setpiece', 4),
  boss0: loop('boss', 4, 0),
  boss1: loop('boss', 4, 1),
  boss2: loop('boss', 4, 2),
  // Fanfare, then a calm loop that begins once the fanfare has rung out.
  victory: { state: 'victory', level: 0, bars: 7, loopBar: 4, rate: 12000 },
  defeat: { state: 'defeat', level: 0, bars: 3, loopBar: -1, rate: 12000, tail: 2 },
};

export const barSeconds = (state: ScoreState) => (STYLES[state].beatsPerBar * 60) / STYLES[state].bpm;

function buildNotes(notes: readonly Note[], beat: number, seed: number, ac: BaseAudioContext, bank: Bank, out: AudioNode): number {
  const rand = lehmer(seed);
  let end = 0.05;
  for (const note of notes) {
    const patch = createPatch(ac, bank, out, note.beat * beat, 1, rand);
    playNote(patch, note.inst, note.midi, note.length * beat, note.velocity);
    end = Math.max(end, patch.end);
  }
  return end;
}

/** Delay times of the little room the score is played in, seconds. */
const ROOM = [0.0497, 0.0613, 0.0797] as const;
const ROOM_LEVEL = 0.09;
const ROOM_FEEDBACK = 0.55;
/** Seconds the room is left to die away after a bar's last note. */
const ROOM_TAIL = 0.8;

/**
 * A bar's way out, with the room built into the render: the ring of one bar is
 * folded into the next with everything else, so it has no seam either.
 */
function room(ac: BaseAudioContext): AudioNode {
  const input = ac.createGain();
  input.connect(ac.destination);
  for (const time of ROOM) {
    const delay = ac.createDelay(0.2);
    delay.delayTime.value = time;
    const back = ac.createGain();
    back.gain.value = ROOM_FEEDBACK;
    const out = ac.createGain();
    out.gain.value = ROOM_LEVEL;
    input.connect(delay);
    delay.connect(back);
    back.connect(delay);
    delay.connect(out);
    out.connect(ac.destination);
  }
  return input;
}

/** A piece of music in the making: one step per bar, then one to finish. */
export interface MusicBake {
  steps: (() => void | Promise<void>)[];
  result(): AudioBuffer;
}

export function bakeMusic(env: RenderEnv, key: MusicKey, seed: number): MusicBake {
  const spec = MUSIC[key];
  const bar = barSeconds(spec.state);
  const barLength = Math.round(bar * spec.rate);
  const length = barLength * spec.bars + Math.round((spec.tail ?? 0) * spec.rate);
  const data = new Float32Array(length);
  const beat = 60 / STYLES[spec.state].bpm;
  let out: AudioBuffer | null = null;
  const steps: MusicBake['steps'] = [];
  /** Bars still being rendered: the last step waits for them all. */
  const bars: Promise<void>[] = [];
  for (let i = 0; i < spec.bars; i++) {
    const renderBar = async () => {
      const notes = composeBar(spec.state, i, seed, spec.level);
      if (notes.length === 0) return;
      const noteSeed = takeSeed(key, i);
      const seconds = lengthOf((ac, bank, to) => buildNotes(notes, beat, noteSeed, ac, bank, to));
      const ac = env.offline(Math.ceil((seconds + ROOM_TAIL) * spec.rate), spec.rate);
      buildNotes(notes, beat, noteSeed, ac, bankFor(ac, env.noise(spec.rate)), room(ac));
      const rendered = (await ac.startRendering()).getChannelData(0);
      const at = i * barLength;
      if (spec.loopBar >= 0) {
        // What rings past the end is heard at the start of the next time round.
        foldInto(data, rendered, at, spec.loopBar * barLength, length);
      } else {
        for (let k = 0; k < rendered.length && at + k < length; k++) data[at + k] += rendered[k];
      }
    };
    steps.push(() => {
      const bar = renderBar();
      bars.push(bar);
      return bar;
    });
  }
  const finish = () => {
    if (spec.loopBar < 0) {
      // A piece that stops must not stop with a click.
      const fade = Math.min(data.length, Math.round(spec.rate * 0.4));
      for (let k = 0; k < fade; k++) data[data.length - 1 - k] *= k / fade;
    }
    out = env.buffer(data, spec.rate);
  };
  steps.push(() => Promise.all(bars).then(finish));
  return {
    steps,
    result: () => out as AudioBuffer,
  };
}
