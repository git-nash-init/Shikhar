/** Thrill cues, set-piece stingers and the small sounds scattered over their beds, and the hero's body. */
import type { SfxSpec } from './sfxTypes';
import { bell, BOWL_PARTIALS, grains, knock, noise, thud, tone, voiceBox, whoosh, type Patch } from './synth';

const stinger = (synth: (p: Patch) => void, extra: Partial<SfxSpec> = {}): SfxSpec => ({ bus: 'stinger', priority: 3, wet: 0.3, synth, ...extra });
/** A scattered set-piece sound: capped together, and never able to steal an important voice. */
const scatter = (synth: (p: Patch) => void, extra: Partial<SfxSpec> = {}): SfxSpec => ({ bus: 'bed', priority: 1, group: 'bed', wet: 0.25, pitchVar: 0.15, levelVar: 0.3, synth, ...extra });

export type ThrillSfxId =
  | 'nearMiss'
  | 'slowIn'
  | 'slowOut'
  | 'hitStop'
  | 'bossDrone'
  | 'bossRoar'
  | 'bossFinal'
  | 'bossTail'
  | 'summitScore'
  | 'flagFlap'
  | 'cineSweep'
  | 'release'
  | 'caughtImpact'
  | 'stingAvalanche'
  | 'stingStampede'
  | 'stingBridge'
  | 'stingRockslide'
  | 'stingBlizzard'
  | 'stingIce'
  | 'debrisThud'
  | 'hoof'
  | 'yakBell'
  | 'creak'
  | 'ropeTwang'
  | 'plankCrack'
  | 'rockBounce'
  | 'rockClatter'
  | 'wraithVoice'
  | 'gustHit'
  | 'iceBoom'
  | 'crackRun'
  | 'waterSlap'
  | 'heartbeat'
  | 'breathHard'
  | 'breathShiver';

export const THRILL_SFX: Record<ThrillSfxId, SfxSpec> = {
  // ------------------------------------------------------------ moments
  nearMiss: stinger(
    (p) => {
      // A tight pass, then a short rising shimmer.
      whoosh(p, 0, 700, 4200, 0.07, 0.11, 0.5, 2.4);
      const notes = [1760, 2217, 2637, 3520];
      for (let i = 0; i < notes.length; i++) tone(p, { at: 0.09 + i * 0.035, freq: notes[i], to: notes[i] * 1.12, gain: 0.07, attack: 0.02, decay: 0.18, tremolo: { rate: 23 + i * 3, depth: 0.6 } });
    },
    { pitchVar: 0.04, wet: 0.45 },
  ),
  slowIn: stinger((p) => {
    // The floor drops away. The upper layer is what a phone can play.
    tone(p, { freq: 130, to: 34, glide: 0.5, gain: 0.6, attack: 0.008, hold: 0.05, decay: 0.7 });
    tone(p, { wave: 'triangle', freq: 420, to: 90, glide: 0.45, gain: 0.25, attack: 0.008, decay: 0.55 });
    whoosh(p, 0, 2600, 250, 0.03, 0.5, 0.22, 1.2);
  }),
  slowOut: stinger(
    (p) => {
      whoosh(p, 0, 300, 3200, 0.11, 0.07, 0.3, 1.5);
      noise(p, { at: 0.11, gain: 0.2, attack: 0.002, decay: 0.03, filter: { type: 'highpass', freq: 2500 } });
      thud(p, 0.11, 190, 0.25, 0.09);
    },
    { wet: 0.1 },
  ),
  hitStop: stinger(
    (p) => {
      noise(p, { gain: 0.55, attack: 0.002, decay: 0.022, filter: { type: 'bandpass', freq: 2600, q: 1 } });
      tone(p, { wave: 'square', freq: 210, to: 70, gain: 0.25, attack: 0.002, decay: 0.05, filter: { type: 'lowpass', freq: 1400 } });
      thud(p, 0, 150, 0.45, 0.07);
    },
    { wet: 0, pitchVar: 0.06 },
  ),

  // ------------------------------------------------------------ cinematics
  cineSweep: stinger((p) => {
    whoosh(p, 0, 250, 1400, 0.35, 0.4, 0.25, 1.1);
    tone(p, { freq: 90, to: 60, gain: 0.25, attack: 0.3, decay: 0.6 });
  }),
  bossDrone: stinger(
    (p) => {
      // Two low reeds a few hertz apart, swelling under the quiet.
      for (const f of [73.42, 74.3, 110.4]) tone(p, { wave: 'reed', freq: f, gain: 0.3, attack: 1.3, hold: 0.5, decay: 1.2, filter: { type: 'lowpass', freq: 250, to: 1400 } });
      noise(p, { color: 'brown', gain: 0.35, attack: 1.4, hold: 0.3, decay: 1, filter: { type: 'lowpass', freq: 200, to: 700 } });
      tone(p, { wave: 'triangle', freq: 293.66, to: 311, gain: 0.05, attack: 1.4, decay: 1.2, tremolo: { rate: 6, depth: 0.7 } });
    },
    { wet: 0.5 },
  ),
  bossRoar: stinger(
    (p) => {
      voiceBox(p, { freq: 125, to: 66, formants: [{ freq: 500, to: 360, q: 2.5, gain: 1 }, { freq: 980, to: 700, q: 3, gain: 0.75 }, { freq: 2300, to: 1400, q: 4, gain: 0.3 }], attack: 0.1, hold: 1.1, decay: 1.2, gain: 0.8, rough: { rate: 29, depth: 0.7 }, breath: 1 });
      voiceBox(p, { at: 0.04, freq: 62, to: 40, formants: [{ freq: 290, q: 2, gain: 1 }, { freq: 640, q: 3, gain: 0.6 }], attack: 0.15, hold: 1, decay: 1.1, gain: 0.5, rough: { rate: 18, depth: 0.55 }, breath: 0.4 });
      voiceBox(p, { at: 0.1, freq: 255, to: 150, formants: [{ freq: 1500, to: 1100, q: 4, gain: 1 }], attack: 0.1, hold: 0.7, decay: 0.8, gain: 0.3, rough: { rate: 41, depth: 0.7 }, breath: 1.5 });
      thud(p, 0, 120, 0.4, 0.6);
    },
    { wet: 0.7 },
  ),
  bossFinal: stinger(
    (p) => {
      noise(p, { gain: 0.6, attack: 0.002, decay: 0.05, filter: { type: 'highpass', freq: 2000 } });
      thud(p, 0, 200, 0.7, 0.5);
      tone(p, { freq: 90, to: 32, glide: 0.9, gain: 0.5, attack: 0.005, hold: 0.1, decay: 1.1 });
      noise(p, { color: 'pink', gain: 0.4, attack: 0.004, decay: 0.7, filter: { type: 'bandpass', freq: 1200, to: 200, q: 0.6 } });
    },
    { wet: 0.5 },
  ),
  bossTail: stinger(
    (p) => {
      // The long slow exhale of it going down, then the air clearing.
      voiceBox(p, { freq: 95, to: 45, formants: [{ freq: 420, to: 250, q: 3, gain: 1 }, { freq: 800, to: 500, q: 4, gain: 0.5 }], attack: 0.25, hold: 0.4, decay: 1.4, gain: 0.4, rough: { rate: 12, depth: 0.7 }, breath: 1.4 });
      thud(p, 1.3, 120, 0.45, 0.6);
      bell(p, 293.66, 0.16, 2.6, 1.9, BOWL_PARTIALS);
      bell(p, 440, 0.1, 2.2, 2.3, BOWL_PARTIALS);
      whoosh(p, 1.8, 300, 1800, 0.8, 1.2, 0.08, 0.8);
    },
    { wet: 0.7 },
  ),
  summitScore: stinger(
    (p) => {
      // Wind over the top, then a warm resolved chord: Sa, Pa, Sa, Ga.
      noise(p, { color: 'pink', gain: 0.3, attack: 0.9, hold: 1.2, decay: 2, filter: { type: 'bandpass', freq: 450, to: 900, q: 0.8 }, tremolo: { rate: 0.8, depth: 0.5 } });
      const notes = [146.83, 220, 293.66, 369.99];
      for (let i = 0; i < notes.length; i++) {
        tone(p, { wave: 'string', at: 0.7 + i * 0.16, freq: notes[i], gain: 0.13, attack: 0.5, hold: 1.4, decay: 1.8, filter: { type: 'lowpass', freq: 500, to: 2200 }, vibrato: { rate: 4.4, cents: 9, delay: 0.8 } });
        tone(p, { at: 0.7 + i * 0.16, freq: notes[i] * 2.003, gain: 0.04, attack: 0.8, hold: 1, decay: 1.6 });
      }
      bell(p, 587.33, 0.09, 3, 1.5, BOWL_PARTIALS);
    },
    { wet: 0.6 },
  ),
  flagFlap: {
    bus: 'ambience',
    priority: 0,
    pitchVar: 0.2,
    levelVar: 0.35,
    wet: 0.2,
    synth: (p) => {
      // Cloth snapping in gusts.
      let at = 0;
      const snaps = 3 + Math.floor(p.rand() * 4);
      for (let i = 0; i < snaps; i++) {
        noise(p, { at, gain: 0.25 + p.rand() * 0.2, attack: 0.006, decay: 0.045, filter: { type: 'bandpass', freq: 500 + p.rand() * 900, q: 0.8 } });
        noise(p, { at: at + 0.01, color: 'pink', gain: 0.18, attack: 0.02, decay: 0.07, filter: { type: 'lowpass', freq: 700 } });
        at += 0.07 + p.rand() * 0.13;
      }
    },
  },

  // ------------------------------------------------------------ set pieces: endings
  release: stinger(
    (p) => {
      // A long breath out, and the air settling.
      voiceBox(p, { freq: 140, to: 100, formants: [{ freq: 850, to: 550, q: 2.5, gain: 1 }, { freq: 2300, q: 4, gain: 0.35 }], attack: 0.18, hold: 0.15, decay: 0.8, gain: 0.2, breath: 4 });
      bell(p, 293.66, 0.12, 2.4, 0.5, BOWL_PARTIALS);
      bell(p, 440, 0.07, 2, 0.75, BOWL_PARTIALS);
      whoosh(p, 0, 1400, 300, 0.2, 1.1, 0.1, 0.7);
    },
    { wet: 0.5 },
  ),
  caughtImpact: stinger(
    (p) => {
      thud(p, 0, 180, 0.7, 0.45);
      noise(p, { gain: 0.5, attack: 0.002, decay: 0.12, filter: { type: 'bandpass', freq: 900, to: 250, q: 0.6 } });
      noise(p, { color: 'brown', at: 0.05, gain: 0.45, attack: 0.02, decay: 1.2, filter: { type: 'lowpass', freq: 600, to: 120 } });
      // Ringing ears.
      tone(p, { at: 0.15, freq: 3150, gain: 0.035, attack: 0.25, decay: 2.2 });
      tone(p, { at: 0.15, freq: 3170, gain: 0.02, attack: 0.3, decay: 1.8 });
    },
    { wet: 0.2 },
  ),

  // ------------------------------------------------------------ set pieces: stingers
  stingAvalanche: stinger(
    (p) => {
      // A crack far up the slope, its echo, then the weight starting to move.
      noise(p, { gain: 0.6, attack: 0.002, decay: 0.09, filter: { type: 'bandpass', freq: 1700, to: 600, q: 0.7 } });
      noise(p, { at: 0.34, gain: 0.22, attack: 0.01, decay: 0.2, filter: { type: 'bandpass', freq: 900, q: 0.8 } });
      thud(p, 0.02, 140, 0.45, 0.5);
      noise(p, { color: 'brown', at: 0.2, gain: 0.5, attack: 0.9, decay: 1.4, filter: { type: 'lowpass', freq: 250, to: 600 } });
    },
    { wet: 0.7 },
  ),
  stingStampede: stinger(
    (p) => {
      voiceBox(p, { freq: 118, to: 92, formants: [{ freq: 380, to: 520, q: 4, gain: 1 }, { freq: 900, q: 5, gain: 0.5 }], attack: 0.15, hold: 0.45, decay: 0.6, gain: 0.55, rough: { rate: 16, depth: 0.5 }, breath: 0.6 });
      bell(p, 523, 0.1, 0.5, 0.35);
      bell(p, 622, 0.08, 0.4, 0.62);
      noise(p, { color: 'brown', gain: 0.4, attack: 0.8, decay: 0.9, filter: { type: 'lowpass', freq: 250 }, tremolo: { rate: 8, depth: 0.8 } });
    },
    { wet: 0.55 },
  ),
  stingBridge: stinger((p) => {
    tone(p, { wave: 'string', freq: 110, to: 82, gain: 0.45, attack: 0.003, decay: 0.8, filter: { type: 'bandpass', freq: 900, to: 400, q: 2 }, vibrato: { rate: 11, cents: 90 } });
    noise(p, { gain: 0.45, attack: 0.002, decay: 0.07, filter: { type: 'bandpass', freq: 2100, q: 0.8 } });
    knock(p, 0.04, 300, 0.4);
    tone(p, { wave: 'sawtooth', at: 0.3, freq: 80, to: 135, gain: 0.3, attack: 0.15, decay: 0.55, filter: { type: 'bandpass', freq: 1000, q: 8 }, tremolo: { rate: 27, depth: 0.9 } });
  }),
  stingRockslide: stinger(
    (p) => {
      noise(p, { gain: 0.55, attack: 0.002, decay: 0.06, filter: { type: 'highpass', freq: 1400 } });
      thud(p, 0, 160, 0.4, 0.3);
      for (let i = 0; i < 5; i++) knock(p, 0.18 + i * i * 0.035, 380 - i * 35, 0.45 - i * 0.04);
      noise(p, { color: 'pink', at: 0.1, gain: 0.3, attack: 0.4, decay: 0.8, filter: { type: 'bandpass', freq: 500, q: 0.7 } });
    },
    { wet: 0.6 },
  ),
  stingBlizzard: stinger(
    (p) => {
      whoosh(p, 0, 250, 1600, 0.8, 1.2, 0.5, 0.9);
      noise(p, { at: 0.3, gain: 0.25, attack: 0.6, decay: 1, filter: { type: 'bandpass', freq: 1100, to: 1900, q: 13 } });
      voiceBox(p, { at: 0.7, freq: 420, to: 300, formants: [{ freq: 820, to: 600, q: 9, gain: 1 }, { freq: 2500, q: 10, gain: 0.4 }], attack: 0.5, hold: 0.1, decay: 0.8, gain: 0.25, breath: 2 });
    },
    { wet: 0.6 },
  ),
  stingIce: stinger(
    (p) => {
      tone(p, { freq: 140, to: 38, glide: 0.5, gain: 0.55, attack: 0.004, decay: 0.9 });
      thud(p, 0, 200, 0.45, 0.3);
      tone(p, { wave: 'triangle', at: 0.08, freq: 2400, to: 300, glide: 0.35, gain: 0.22, attack: 0.003, decay: 0.45 });
      grains(p, 9, 0.06, 2500, 4, 0.025, 0.4, 0.1);
    },
    { wet: 0.7 },
  ),

  // ------------------------------------------------------------ set pieces: scattered sounds
  debrisThud: scatter((p) => {
    thud(p, 0, 140 + p.rand() * 90, 0.5, 0.2);
    grains(p, 3, 0.05, 900, 1.5, 0.04, 0.2, 0.03);
  }),
  hoof: scatter(
    (p) => {
      // One beast's gait: three or four strikes.
      for (let i = 0; i < 3; i++) {
        const at = i * (0.06 + p.rand() * 0.04);
        const weight = 120 + p.rand() * 60;
        tone(p, { at, freq: weight, to: weight * 0.4, gain: 0.45, attack: 0.003, decay: 0.08 });
        noise(p, { at, gain: 0.22, attack: 0.002, decay: 0.02, filter: { type: 'bandpass', freq: 900 + p.rand() * 900, q: 2.5 } });
      }
    },
    { wet: 0.2 },
  ),
  yakBell: scatter((p) => {
    const f = 480 + p.rand() * 260;
    bell(p, f, 0.2, 0.4);
    bell(p, f, 0.12, 0.3, 0.09 + p.rand() * 0.08);
  }),
  creak: scatter((p) => {
    const f = 90 + p.rand() * 90;
    tone(p, { wave: 'sawtooth', freq: f, to: f * (1.3 + p.rand() * 0.5), gain: 0.4, attack: 0.1, hold: 0.1, decay: 0.3, filter: { type: 'bandpass', freq: 700 + p.rand() * 700, to: 1500, q: 9 }, tremolo: { rate: 22 + p.rand() * 20, depth: 0.95 } });
    noise(p, { gain: 0.08, attack: 0.1, decay: 0.3, filter: { type: 'bandpass', freq: 2400, q: 3 }, tremolo: { rate: 34, depth: 0.9 } });
  }),
  ropeTwang: scatter((p) => {
    const f = 100 + p.rand() * 80;
    tone(p, { wave: 'string', freq: f * 1.15, to: f, glide: 0.08, gain: 0.45, attack: 0.003, decay: 0.6, filter: { type: 'bandpass', freq: f * 7, to: f * 3, q: 1.5 }, vibrato: { rate: 9, cents: 60 } });
    noise(p, { gain: 0.25, attack: 0.002, decay: 0.03, filter: { type: 'bandpass', freq: 1800, q: 1.5 } });
  }),
  plankCrack: scatter((p) => {
    noise(p, { gain: 0.6, attack: 0.002, decay: 0.035, filter: { type: 'bandpass', freq: 1900 + p.rand() * 900, q: 0.9 } });
    knock(p, 0.005, 260 + p.rand() * 160, 0.45);
    grains(p, 4, 0.035, 1500, 4, 0.02, 0.22, 0.03);
  }),
  rockBounce: scatter(
    (p) => {
      // A boulder coming down: the gaps shorten, the blows grow.
      const f = 150 + p.rand() * 160;
      let at = 0;
      let gap = 0.22 + p.rand() * 0.1;
      for (let i = 0; i < 4; i++) {
        knock(p, at, f * (1 + i * 0.03), 0.2 + i * 0.09);
        thud(p, at, f * 0.6, 0.12 + i * 0.06, 0.1);
        at += gap;
        gap *= 0.68;
      }
    },
    { wet: 0.4 },
  ),
  rockClatter: scatter((p) => {
    for (let i = 0; i < 7; i++) knock(p, i * 0.05 + p.rand() * 0.05, 500 + p.rand() * 900, 0.1 + p.rand() * 0.15);
    noise(p, { color: 'crackle', gain: 0.25, attack: 0.05, decay: 0.35, filter: { type: 'bandpass', freq: 2200, q: 0.8 } });
  }),
  wraithVoice: scatter(
    (p) => {
      const f = 330 + p.rand() * 260;
      voiceBox(p, { freq: f, to: f * 0.7, formants: [{ freq: 750 + p.rand() * 300, to: 600, q: 9, gain: 1 }, { freq: 2600, to: 2100, q: 11, gain: 0.5 }], attack: 0.5, hold: 0.15, decay: 0.8, gain: 0.5, breath: 1.8 });
    },
    { wet: 0.8 },
  ),
  gustHit: scatter((p) => {
    whoosh(p, 0, 300 + p.rand() * 200, 1100 + p.rand() * 700, 0.35, 0.6, 0.4, 0.9);
  }),
  iceBoom: scatter(
    (p) => {
      // The lake speaking: a deep report with a singing edge.
      tone(p, { freq: 110 + p.rand() * 30, to: 36, glide: 0.4, gain: 0.55, attack: 0.004, decay: 0.8 });
      thud(p, 0, 180, 0.3, 0.2);
      tone(p, { freq: 1500 + p.rand() * 600, to: 280, glide: 0.25, gain: 0.1, attack: 0.004, decay: 0.3 });
    },
    { wet: 0.6 },
  ),
  crackRun: scatter((p) => {
    // A crack racing away: ticks that speed up and fall in pitch.
    let at = 0;
    for (let i = 0; i < 9; i++) {
      noise(p, { at, gain: 0.45 - i * 0.025, attack: 0.002, decay: 0.014, filter: { type: 'bandpass', freq: 4200 - i * 330, q: 3.5 } });
      at += 0.055 * Math.pow(0.86, i) * (0.7 + p.rand() * 0.6);
    }
    tone(p, { wave: 'triangle', freq: 2600, to: 900, gain: 0.08, attack: 0.02, decay: 0.3 });
  }),
  waterSlap: scatter((p) => {
    noise(p, { color: 'pink', gain: 0.55, attack: 0.015, decay: 0.3, filter: { type: 'bandpass', freq: 600, to: 1800, q: 0.7 } });
    thud(p, 0, 120, 0.25, 0.14);
    grains(p, 3, 0.05, 2900, 3, 0.03, 0.12, 0.08);
  }),

  // ------------------------------------------------------------ the body
  heartbeat: {
    bus: 'body',
    priority: 3,
    group: 'body',
    synth: (p) => {
      // Lub, dub. The triangles carry it on a phone speaker.
      for (const [at, f, g] of [
        [0, 82, 0.6],
        [0.2, 70, 0.42],
      ] as const) {
        tone(p, { at, freq: f, to: f * 0.6, gain: g, attack: 0.012, decay: 0.13 });
        tone(p, { wave: 'triangle', at, freq: f * 2.7, to: f * 1.6, gain: g * 0.45, attack: 0.01, decay: 0.09 });
        noise(p, { at, color: 'brown', gain: g * 0.7, attack: 0.01, decay: 0.08, filter: { type: 'lowpass', freq: 380 } });
      }
    },
  },
  breathHard: {
    bus: 'body',
    priority: 2,
    group: 'body',
    pitchVar: 0.08,
    levelVar: 0.2,
    synth: (p) => {
      // In, sharp; out, heavy.
      voiceBox(p, { freq: 190, to: 210, formants: [{ freq: 1500, to: 1900, q: 3, gain: 1 }, { freq: 3100, q: 4, gain: 0.4 }], attack: 0.18, hold: 0.04, decay: 0.16, gain: 0.3, breath: 8 });
      voiceBox(p, { at: 0.42, freq: 150, to: 115, formants: [{ freq: 850, to: 620, q: 3, gain: 1 }, { freq: 2200, q: 4, gain: 0.35 }], attack: 0.07, hold: 0.05, decay: 0.28, gain: 0.45, breath: 5 });
    },
  },
  breathShiver: {
    bus: 'body',
    priority: 2,
    group: 'body',
    pitchVar: 0.08,
    levelVar: 0.2,
    synth: (p) => {
      noise(p, { gain: 0.25, attack: 0.3, decay: 0.35, filter: { type: 'bandpass', freq: 1900, to: 2500, q: 1.8 }, tremolo: { rate: 11, depth: 0.75 } });
      voiceBox(p, { at: 0.7, freq: 165, to: 135, formants: [{ freq: 750, to: 560, q: 3, gain: 1 }, { freq: 1900, q: 4, gain: 0.4 }], attack: 0.1, hold: 0.15, decay: 0.45, gain: 0.35, rough: { rate: 9.5, depth: 0.85 }, breath: 6 });
      grains(p, 5, 0.065, 3200, 6, 0.012, 0.07, 0.15);
    },
  },
};
