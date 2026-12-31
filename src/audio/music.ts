/**
 * Plays the score from theory.ts with synthesised instruments. Each state plays
 * into its own section gain, so a change of state is a cross-fade that begins
 * on a beat of the music already playing.
 */
import { bell, BOWL_PARTIALS, createPatch, noise, tone, type Bank, type Patch } from './synth';
import { changeTime, composeBar, midiToHz, STYLES, type Instrument, type Note, type ScoreState } from './theory';

const FADE = 1.6;

interface Section {
  state: ScoreState;
  gain: GainNode;
  bar: number;
  barStart: number;
  notes: Note[];
  cursor: number;
  beat: number;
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

export class MusicPlayer {
  private section: Section | null = null;
  private wanted: ScoreState = 'silent';
  private level = 0;
  private retiring: { gain: GainNode; at: number }[] = [];
  private readonly rand: () => number;

  constructor(
    private ac: BaseAudioContext,
    private bank: Bank,
    private out: AudioNode,
    private seed = 1,
  ) {
    let s = (seed * 16807) % 2147483647 || 1;
    this.rand = () => (s = (s * 48271) % 2147483647) / 2147483647;
  }

  get state(): ScoreState {
    return this.wanted;
  }

  setState(state: ScoreState): void {
    this.wanted = state;
  }

  /** Phase of a boss fight, 0..2; heard from the next bar. */
  setIntensity(level: number): void {
    this.level = level;
  }

  /** Schedules every note that starts before `until` (context time). */
  advance(until: number): void {
    const now = this.ac.currentTime;
    for (let i = this.retiring.length - 1; i >= 0; i--) {
      if (this.retiring[i].at < now) {
        this.retiring[i].gain.disconnect();
        this.retiring.splice(i, 1);
      }
    }
    const playing = this.section?.state ?? 'silent';
    if (playing !== this.wanted) this.change(now, until);
    const section = this.section;
    if (!section) return;
    // After a stall (tab hidden, long frame) start afresh rather than pile up.
    if (section.barStart + STYLES[section.state].beatsPerBar * section.beat < now - 0.5) this.startBar(section, now + 0.05);
    for (;;) {
      while (section.cursor < section.notes.length) {
        const note = section.notes[section.cursor];
        const time = section.barStart + note.beat * section.beat;
        if (time >= until) return;
        section.cursor++;
        const patch = createPatch(this.ac, this.bank, section.gain, Math.max(time, now + 0.005), 1, this.rand);
        playNote(patch, note.inst, note.midi, note.length * section.beat, note.velocity);
      }
      const next = section.barStart + STYLES[section.state].beatsPerBar * section.beat;
      if (next >= until) return;
      section.bar++;
      this.startBar(section, next);
    }
  }

  private startBar(section: Section, at: number): void {
    section.barStart = at;
    section.notes = composeBar(section.state, section.bar, this.seed, this.level).sort((a, b) => a.beat - b.beat);
    section.cursor = 0;
  }

  /** Waits, still playing the old state, until its beat or bar line comes within reach. */
  private change(now: number, until: number): void {
    const old = this.section;
    let at = now + 0.05;
    if (old) {
      at = changeTime(now, old.barStart, old.beat, STYLES[old.state].beatsPerBar, URGENT.includes(this.wanted));
      if (at > until) return;
      old.gain.gain.cancelScheduledValues(now);
      old.gain.gain.setValueAtTime(old.gain.gain.value, now);
      old.gain.gain.setValueAtTime(old.gain.gain.value, at);
      old.gain.gain.linearRampToValueAtTime(0, at + FADE);
      this.retiring.push({ gain: old.gain, at: at + FADE + 0.1 });
      this.section = null;
    }
    if (this.wanted === 'silent') return;
    const gain = this.ac.createGain();
    // Fanfares and falls must land at once; the beds swell in.
    const fade = this.wanted === 'victory' || this.wanted === 'defeat' ? 0.05 : old ? FADE : 0.8;
    gain.gain.value = 0;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(STATE_GAIN[this.wanted], at + fade);
    gain.connect(this.out);
    const section: Section = { state: this.wanted, gain, bar: 0, barStart: at, notes: [], cursor: 0, beat: 60 / STYLES[this.wanted].bpm };
    this.startBar(section, at);
    this.section = section;
  }

  dispose(): void {
    this.section?.gain.disconnect();
    for (const r of this.retiring) r.gain.disconnect();
    this.retiring.length = 0;
    this.section = null;
    this.wanted = 'silent';
  }
}
