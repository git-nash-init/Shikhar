/**
 * Plays the score. Every state is a loop baked ahead of time from theory.ts with
 * the instruments below; a change of state is a cross-fade between two loops that
 * begins on a beat of the one already playing.
 */
import { barSeconds, MUSIC, type MusicKey } from './bake';
import type { SoundStore } from './store';
import { bell, BOWL_PARTIALS, noise, tone, type Patch } from './synth';
import { changeTime, midiToHz, STYLES, type Instrument, type ScoreState } from './theory';

const FADE = 1.6;

interface Section {
  key: MusicKey;
  state: ScoreState;
  source: AudioBufferSourceNode;
  gain: GainNode;
  /** Context time of the first sample. */
  start: number;
}

/** Overall level of each instrument. */
const LEVEL: Record<Instrument, number> = {
  drone: 0.18,
  pad: 0.15,
  flute: 0.49,
  pluck: 0.38,
  bell: 0.3,
  drum: 0.84,
  rim: 0.27,
  heart: 0.97,
  horn: 0.23,
  bowed: 0.3,
  bowl: 0.34,
};

/** Level of each state: the run's music sits well under the gameplay cues. */
const STATE_GAIN: Record<ScoreState, number> = {
  silent: 0,
  menu: 0.42,
  camp: 0.48,
  explore: 0.58,
  danger: 0.34,
  setpiece: 0.32,
  boss: 0.36,
  victory: 0.46,
  defeat: 0.4,
};

/** These arrive on the next beat; calmer states wait for the bar line. */
const URGENT: readonly ScoreState[] = ['danger', 'boss', 'setpiece', 'victory', 'defeat', 'silent'];

export function playNote(p: Patch, inst: Instrument, midi: number, seconds: number, velocity: number): void {
  const f = midiToHz(midi);
  const g = LEVEL[inst] * velocity;
  switch (inst) {
    case 'drone':
      tone(p, { wave: 'string', freq: f, gain: g, attack: 0.09, decay: Math.max(2, seconds * 1.1), filter: { type: 'bandpass', freq: f * 7, to: f * 3, q: 0.7 } });
      tone(p, { freq: f * 2.003, gain: g * 0.3, attack: 0.2, decay: seconds });
      break;
    case 'pad':
      tone(p, { wave: 'triangle', freq: f * 2, gain: g, attack: seconds * 0.3, hold: seconds * 0.35, decay: seconds * 0.45 });
      tone(p, { wave: 'triangle', freq: f * 2.008, gain: g * 0.8, attack: seconds * 0.35, hold: seconds * 0.3, decay: seconds * 0.45 });
      break;
    case 'flute': {
      const attack = Math.min(0.11, seconds * 0.3);
      const hold = Math.max(0, seconds * 0.8 - attack);
      const vibrato = { rate: 5, cents: 16, delay: 0.3 };
      tone(p, { freq: f, gain: g, attack, hold, decay: 0.3, vibrato });
      tone(p, { wave: 'triangle', freq: f * 2, gain: g * 0.14, attack: attack * 1.4, hold, decay: 0.22, vibrato });
      noise(p, { gain: g * 0.5, attack: attack * 0.6, hold: hold * 0.7, decay: 0.2, filter: { type: 'bandpass', freq: f * 2, q: 5 } });
      break;
    }
    case 'pluck':
      tone(p, { wave: 'string', freq: f, gain: g, attack: 0.005, decay: 0.3 + seconds * 0.6, filter: { type: 'lowpass', freq: Math.min(7000, f * 9), to: f * 1.5, q: 0.6 } });
      break;
    case 'bell':
      bell(p, f, g, 1.8);
      break;
    case 'drum':
      // Frame drum: the skin's drop, its rim mode, the slap of the beater and the jingles.
      tone(p, { freq: 185, to: 82, glide: 0.11, gain: g, attack: 0.003, decay: 0.28 });
      tone(p, { wave: 'triangle', freq: 302, to: 205, gain: g * 0.4, attack: 0.002, decay: 0.13 });
      noise(p, { gain: g * 0.55, attack: 0.002, decay: 0.045, filter: { type: 'bandpass', freq: 900, q: 0.9 } });
      noise(p, { at: 0.004, gain: g * 0.1, attack: 0.003, decay: 0.09, filter: { type: 'highpass', freq: 5200 } });
      break;
    case 'rim':
      noise(p, { gain: g, attack: 0.003, decay: 0.035, filter: { type: 'bandpass', freq: 2300, q: 3 } });
      break;
    case 'heart':
      tone(p, { freq: 115, to: 62, gain: g, attack: 0.012, decay: 0.24 });
      // The upper layer is what a phone speaker can actually reproduce.
      tone(p, { wave: 'triangle', freq: 330, to: 150, gain: g * 0.45, attack: 0.008, decay: 0.13 });
      break;
    case 'bowed': {
      // A sarangi-like string: slow to speak, a vowel-like body, vibrato late.
      const attack = Math.min(0.18, seconds * 0.3);
      const hold = Math.max(0, seconds * 0.7 - attack);
      const vibrato = { rate: 5.4, cents: 22, delay: 0.25 };
      tone(p, { wave: 'string', freq: f, gain: g, attack, hold, decay: seconds * 0.35, vibrato, filter: { type: 'bandpass', freq: Math.max(500, f * 3), q: 1.3 } });
      tone(p, { wave: 'reed', freq: f * 1.004, gain: g * 0.3, attack: attack * 1.5, hold, decay: seconds * 0.3, vibrato, filter: { type: 'lowpass', freq: 2400 } });
      noise(p, { gain: g * 0.1, attack, hold, decay: 0.15, filter: { type: 'bandpass', freq: f * 5, q: 3 } });
      break;
    }
    case 'bowl':
      bell(p, f, g, 4.5, 0, BOWL_PARTIALS);
      noise(p, { gain: g * 0.25, attack: 0.003, decay: 0.03, filter: { type: 'bandpass', freq: f * 5, q: 3 } });
      break;
    case 'horn':
      for (let i = 0; i < 2; i++) {
        tone(p, { wave: 'reed', freq: f * (i ? 1.006 : 1), gain: g * (i ? 0.7 : 1), attack: seconds * 0.4, hold: seconds * 0.25, decay: seconds * 0.4, filter: { type: 'lowpass', freq: 500, to: 1900 } });
      }
      break;
  }
}

const BOSS_KEYS = ['boss0', 'boss1', 'boss2'] as const;

/** The loop for a state; a boss fight has one for each phase. */
export function musicKey(state: ScoreState, level: number): MusicKey | null {
  if (state === 'silent') return null;
  if (state === 'boss') return BOSS_KEYS[Math.max(0, Math.min(2, Math.round(level)))];
  return state;
}

/** How far ahead a change is committed to, seconds. */
const LOOKAHEAD = 0.3;

export class MusicPlayer {
  private section: Section | null = null;
  private wanted: ScoreState = 'silent';
  private level = 0;

  constructor(
    private ac: BaseAudioContext,
    private store: SoundStore,
    private out: AudioNode,
  ) {}

  get state(): ScoreState {
    return this.wanted;
  }

  /** The loop now sounding. */
  get playing(): MusicKey | null {
    return this.section?.key ?? null;
  }

  setState(state: ScoreState): void {
    this.wanted = state;
  }

  /** Phase of a boss fight, 0..2; heard from the next bar. */
  setIntensity(level: number): void {
    this.level = level;
  }

  /** Makes any change that is due. The old loop plays on until the new one is ready. */
  update(): void {
    const key = musicKey(this.wanted, this.level);
    const old = this.section;
    if (key === (old?.key ?? null)) return;
    const buffer = key ? this.store.piece(key) : undefined;
    if (key && !buffer) return;

    const now = this.ac.currentTime;
    let at = now + 0.05;
    const samePiece = !!old && this.wanted === old.state;
    if (old) {
      const beat = 60 / STYLES[old.state].bpm;
      const bar = barSeconds(old.state);
      const barStart = old.start + Math.floor(Math.max(0, now - old.start) / bar) * bar;
      at = changeTime(now, barStart, beat, STYLES[old.state].beatsPerBar, !samePiece && URGENT.includes(this.wanted));
      if (at > now + LOOKAHEAD) return;
      old.gain.gain.cancelScheduledValues(now);
      old.gain.gain.setValueAtTime(old.gain.gain.value, now);
      old.gain.gain.setValueAtTime(old.gain.gain.value, at);
      old.gain.gain.linearRampToValueAtTime(0, at + FADE);
      const { source, gain } = old;
      source.onended = () => {
        source.disconnect();
        gain.disconnect();
      };
      source.stop(at + FADE + 0.1);
      this.section = null;
    }
    if (!key || !buffer) return;

    const spec = MUSIC[key];
    const source = this.ac.createBufferSource();
    source.buffer = buffer;
    if (spec.loopBar >= 0) {
      source.loop = true;
      // Whole samples, as the loop was folded.
      source.loopStart = (spec.loopBar * Math.round(barSeconds(spec.state) * spec.rate)) / spec.rate;
      source.loopEnd = buffer.duration;
    }
    const gain = this.ac.createGain();
    // Fanfares and falls must land at once; the beds swell in.
    const fade = this.wanted === 'victory' || this.wanted === 'defeat' ? 0.05 : old ? FADE : 0.8;
    gain.gain.value = 0;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(STATE_GAIN[this.wanted], at + fade);
    source.connect(gain);
    gain.connect(this.out);
    // A new phase of the same fight carries on from the same place.
    const offset = samePiece && old ? (at - old.start) % buffer.duration : 0;
    source.start(at, offset);
    this.section = { key, state: this.wanted, source, gain, start: at - offset };
  }

  dispose(): void {
    if (this.section) {
      try {
        this.section.source.stop();
      } catch {
        /* already stopped */
      }
      this.section.source.disconnect();
      this.section.gain.disconnect();
    }
    this.section = null;
    this.wanted = 'silent';
  }
}
