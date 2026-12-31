/**
 * The music as data: a pentatonic mountain scale (the notes of Raga Bhoopali),
 * a seeded phrase generator and one bar of score per music state. Pure.
 */
import { Rng, hash32, hashString } from '../core/rng';
import type { MusicState } from '../core/types';

/** Sa Re Ga Pa Dha, in semitones above the tonic. */
export const SCALE = [0, 2, 4, 7, 9] as const;
/** Sa = D4. */
export const TONIC = 62;

/** MIDI note of a scale degree; degrees run past the octave in both directions. */
export function degreeToMidi(degree: number): number {
  const octave = Math.floor(degree / SCALE.length);
  return TONIC + octave * 12 + SCALE[degree - octave * SCALE.length];
}

export function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function inScale(midi: number): boolean {
  return (SCALE as readonly number[]).includes((((midi - TONIC) % 12) + 12) % 12);
}

export type Instrument = 'drone' | 'pad' | 'flute' | 'pluck' | 'bell' | 'drum' | 'rim' | 'heart' | 'horn';

export interface Note {
  inst: Instrument;
  /** Beats from the start of the bar. */
  beat: number;
  /** Length in beats. */
  length: number;
  midi: number;
  /** 0..1 */
  velocity: number;
}

const DURATIONS = [0.5, 1, 1, 1.5, 2] as const;
/** Degrees a phrase may rest on: Sa, Ga, Pa and the octave. */
const RESTING = [0, 2, 3, 5] as const;

/** A short melodic line: mostly steps, the odd leap, ending on a resting note. */
export function makePhrase(rng: Rng, beats: number, inst: Instrument, velocity: number, octave = 0, startBeat = 0): Note[] {
  const notes: Note[] = [];
  let degree: number = rng.pick(RESTING);
  let beat = 0;
  while (beat < beats - 0.01) {
    let length: number = rng.pick(DURATIONS);
    const left = beats - beat;
    const final = left <= length + 1;
    if (final) {
      length = left;
      let best: number = RESTING[0];
      for (const rest of RESTING) if (Math.abs(rest - degree) < Math.abs(best - degree)) best = rest;
      degree = best;
    }
    notes.push({
      inst,
      beat: startBeat + beat,
      length,
      midi: degreeToMidi(degree + octave * SCALE.length),
      velocity: velocity * (0.8 + rng.next() * 0.2),
    });
    beat += length;
    const step = rng.chance(0.78) ? (rng.chance(0.5) ? 1 : -1) : rng.chance(0.5) ? 2 : -2;
    degree += step;
    if (degree > 7) degree = 6;
    if (degree < -2) degree = -1;
  }
  return notes;
}

/** The main theme: two bars of question, two of answer. [degree, beat, length] */
const THEME: readonly (readonly (readonly [number, number, number])[])[] = [
  [[0, 0, 1.5], [1, 1.5, 0.5], [2, 2, 2]],
  [[3, 0, 1], [4, 1, 1], [3, 2, 2]],
  [[5, 0, 1.5], [4, 1.5, 0.5], [3, 2, 1], [2, 3, 1]],
  [[1, 0, 1], [2, 1, 0.5], [1, 2.5, 0.5], [0, 3, 1]],
];

export interface StateStyle {
  bpm: number;
  beatsPerBar: number;
}

export const STYLES: Record<MusicState, StateStyle> = {
  silent: { bpm: 60, beatsPerBar: 4 },
  menu: { bpm: 70, beatsPerBar: 4 },
  camp: { bpm: 58, beatsPerBar: 4 },
  explore: { bpm: 64, beatsPerBar: 4 },
  danger: { bpm: 84, beatsPerBar: 4 },
  boss: { bpm: 104, beatsPerBar: 4 },
  victory: { bpm: 92, beatsPerBar: 4 },
  defeat: { bpm: 58, beatsPerBar: 4 },
};

/** Tanpura cycle: Pa, Sa, Sa, low Sa. */
function tanpura(notes: Note[], velocity: number): void {
  const strings = [TONIC - 5, TONIC, TONIC, TONIC - 12];
  for (let i = 0; i < 4; i++) notes.push({ inst: 'drone', beat: i, length: 4, midi: strings[i], velocity });
}

function add(notes: Note[], inst: Instrument, beat: number, length: number, degree: number, velocity: number): void {
  notes.push({ inst, beat, length, midi: degreeToMidi(degree), velocity });
}

/** The score for bar `bar` of a state. Same seed, state and bar give the same notes. */
export function composeBar(state: MusicState, bar: number, seed: number): Note[] {
  const notes: Note[] = [];
  const rng = new Rng(hash32(seed, hashString(state), bar));
  switch (state) {
    case 'silent':
      break;
    case 'menu': {
      tanpura(notes, 0.5);
      if (bar % 2 === 0) {
        add(notes, 'pad', 0, 8, -5, 0.45);
        add(notes, 'pad', 0, 8, (bar % 8 < 4 ? 3 : 4) - 5, 0.3);
      }
      const phrase = bar % 12;
      if (phrase >= 2 && phrase < 6) {
        for (const [degree, beat, length] of THEME[phrase - 2]) add(notes, 'flute', beat, length, degree, 0.8);
      } else if (phrase >= 8 && phrase < 10) {
        notes.push(...makePhrase(rng, 4, 'flute', 0.65));
      }
      if (bar % 2 === 1) {
        add(notes, 'pluck', 2, 2, 5, 0.3);
        add(notes, 'pluck', 2.5, 2, 7, 0.25);
        add(notes, 'pluck', 3, 2, 8, 0.2);
      }
      break;
    }
    case 'camp': {
      tanpura(notes, 0.35);
      if (bar % 2 === 0) add(notes, 'pad', 0, 8, -3, 0.3);
      if (bar % 2 === 1) notes.push(...makePhrase(rng, 4, 'pluck', 0.55));
      if (bar % 6 === 4) notes.push(...makePhrase(rng, 4, 'flute', 0.45));
      break;
    }
    case 'explore': {
      tanpura(notes, 0.32);
      if (bar % 4 === 0) add(notes, 'pad', 0, 8, -5, 0.3);
      if (bar % 4 === 2) notes.push(...makePhrase(rng, 4, rng.chance(0.65) ? 'flute' : 'pluck', 0.55));
      if (bar % 8 === 7 && rng.chance(0.6)) add(notes, 'bell', 2, 2, 10, 0.16);
      break;
    }
    case 'danger': {
      for (let beat = 0; beat < 4; beat += 2) {
        notes.push({ inst: 'heart', beat, length: 0.5, midi: TONIC - 24, velocity: 0.9 });
        notes.push({ inst: 'heart', beat: beat + 0.45, length: 0.5, midi: TONIC - 24, velocity: 0.55 });
      }
      if (bar % 2 === 0) {
        add(notes, 'pad', 0, 8, -5, 0.5);
        add(notes, 'pad', 0, 8, -4, 0.3);
      }
      notes.push({ inst: 'drone', beat: 0, length: 4, midi: TONIC - 12, velocity: 0.4 });
      if (bar % 4 === 3) for (let i = 0; i < 4; i++) add(notes, 'pluck', 2 + i * 0.5, 0.5, -1 + (i % 2), 0.3);
      break;
    }
    case 'boss': {
      const hits: readonly (readonly [number, number])[] = [[0, 1], [0.75, 0.55], [1.5, 0.75], [2, 0.95], [3, 0.7], [3.5, 0.6]];
      for (const [beat, velocity] of hits) notes.push({ inst: 'drum', beat, length: 0.5, midi: TONIC - 24, velocity });
      for (const beat of [1, 2.5, 3.75]) notes.push({ inst: 'rim', beat, length: 0.25, midi: TONIC, velocity: 0.5 });
      notes.push({ inst: 'drone', beat: 0, length: 4, midi: TONIC - 12, velocity: 0.45 });
      if (bar % 2 === 0) {
        const root = bar % 8 === 6 ? -2 : bar % 8 === 4 ? -1 : -5;
        add(notes, 'horn', 0, 6, root, 0.75);
        add(notes, 'horn', 0, 6, root + 3, 0.45);
      }
      for (let i = 0; i < 8; i++) add(notes, 'pluck', i * 0.5, 0.5, i % 4 === 3 ? 1 : 0, i % 2 ? 0.2 : 0.3);
      break;
    }
    case 'victory': {
      if (bar === 0) {
        const rise = [0, 2, 3, 5, 7, 8, 10];
        rise.forEach((degree, i) => add(notes, 'flute', i * 0.5, i === rise.length - 1 ? 2 : 0.6, degree, 0.85));
        add(notes, 'horn', 0, 4, -5, 0.6);
        add(notes, 'horn', 2, 3, -2, 0.45);
        for (let i = 0; i < 4; i++) add(notes, 'bell', 0.5 + i, 3, 5 + i * 2, 0.45);
      } else if (bar === 1) {
        add(notes, 'flute', 0, 3, 5, 0.6);
        add(notes, 'bell', 0, 4, 10, 0.4);
        add(notes, 'pad', 0, 8, -5, 0.45);
        add(notes, 'pad', 0, 8, -3, 0.35);
      } else {
        tanpura(notes, 0.3);
        if (bar % 3 === 0) notes.push(...makePhrase(rng, 4, 'pluck', 0.4));
      }
      break;
    }
    case 'defeat': {
      if (bar === 0) {
        add(notes, 'flute', 0, 1.5, 3, 0.7);
        add(notes, 'flute', 1.5, 1.5, 2, 0.65);
        add(notes, 'flute', 3, 1.5, 1, 0.55);
        add(notes, 'pad', 0, 8, -5, 0.4);
        notes.push({ inst: 'drone', beat: 0, length: 4, midi: TONIC - 12, velocity: 0.45 });
      } else if (bar === 1) {
        add(notes, 'flute', 0.5, 3.5, 0, 0.5);
        notes.push({ inst: 'drone', beat: 0, length: 4, midi: TONIC - 12, velocity: 0.3 });
      } else if (bar === 2) {
        notes.push({ inst: 'drone', beat: 0, length: 4, midi: TONIC - 12, velocity: 0.15 });
      }
      break;
    }
  }
  return notes;
}
