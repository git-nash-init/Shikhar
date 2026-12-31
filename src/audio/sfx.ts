/**
 * Every sound effect, built from oscillators and noise. The character of each one
 * sits between 300 Hz and 5 kHz so that it survives a phone speaker.
 */
import type { SfxId } from '../core/types';
import { bell, noise, tone, type Patch } from './synth';

/** Sounds the module uses itself on top of the contract's list. */
export type ExtraSfxId = 'knock' | 'skitter' | 'snort' | 'creatureDown' | 'birdsong' | 'chime' | 'iceGroan';
export type AnySfxId = SfxId | ExtraSfxId;

export interface SfxDef {
  synth: (p: Patch) => void;
  bus: 'sfx' | 'ui' | 'ambience';
  /** Level trim, set from offline measurements. */
  level: number;
  priority: number;
  /** Reverb send, 0..1. */
  wet?: number;
  /** Random pitch spread (+-) and level spread, so repeats differ. */
  pitchVar?: number;
  levelVar?: number;
  /** Distance at which a positioned sound starts to fade, and where it is gone. */
  ref?: number;
  max?: number;
}

const BOWL = [
  [1, 1, 1],
  [1.004, 0.8, 1],
  [2.71, 0.55, 0.7],
  [2.722, 0.4, 0.7],
  [5.15, 0.2, 0.4],
] as const;

/** A short run of grains, for crunching and crackling textures. */
function grains(p: Patch, count: number, spacing: number, freq: number, q: number, decay: number, gain: number, at = 0): void {
  for (let i = 0; i < count; i++) {
    noise(p, {
      at: at + i * spacing * (0.7 + p.rand() * 0.6),
      gain: gain * (0.6 + p.rand() * 0.4),
      attack: 0.004,
      decay: decay * (0.7 + p.rand() * 0.6),
      filter: { type: 'bandpass', freq: freq * (0.75 + p.rand() * 0.5), q },
    });
  }
}

/** A hollow knock: stone or timber being struck. */
function knock(p: Patch, at: number, freq: number, gain: number): void {
  tone(p, { wave: 'triangle', at, freq, to: freq * 0.55, gain, attack: 0.003, decay: 0.12 });
  noise(p, { at, gain: gain * 0.9, attack: 0.003, decay: 0.05, filter: { type: 'bandpass', freq: freq * 3.2, q: 1.2 } });
}

export const SFX: Record<AnySfxId, SfxDef> = {
  // ------------------------------------------------------------ interface
  uiTap: {
    bus: 'ui',
    level: 1.58,
    priority: 3,
    synth: (p) => tone(p, { freq: 760, to: 940, gain: 0.3, attack: 0.005, decay: 0.06 }),
  },
  uiBack: {
    bus: 'ui',
    level: 1.61,
    priority: 3,
    synth: (p) => tone(p, { freq: 640, to: 430, gain: 0.3, attack: 0.005, decay: 0.09 }),
  },
  uiBuy: {
    bus: 'ui',
    level: 0.89,
    priority: 3,
    synth: (p) => {
      bell(p, 880, 0.2, 0.35);
      bell(p, 1320, 0.2, 0.55, 0.09);
    },
  },
  uiError: {
    bus: 'ui',
    level: 1.27,
    priority: 3,
    synth: (p) => {
      const filter = { type: 'lowpass', freq: 1200 } as const;
      tone(p, { wave: 'square', freq: 330, gain: 0.14, attack: 0.008, hold: 0.05, decay: 0.05, filter });
      tone(p, { wave: 'square', at: 0.13, freq: 294, gain: 0.14, attack: 0.008, hold: 0.06, decay: 0.08, filter });
    },
  },

  // ------------------------------------------------------------ footsteps
  stepGrass: {
    bus: 'sfx',
    level: 3.32,
    priority: 0,
    pitchVar: 0.12,
    levelVar: 0.25,
    synth: (p) => {
      noise(p, { gain: 0.22, attack: 0.018, decay: 0.09, filter: { type: 'bandpass', freq: 2600, to: 1600, q: 0.7 } });
      grains(p, 2, 0.028, 3600, 1.4, 0.025, 0.12, 0.015);
    },
  },
  stepSnow: {
    bus: 'sfx',
    level: 3.87,
    priority: 0,
    pitchVar: 0.14,
    levelVar: 0.25,
    synth: (p) => {
      noise(p, { color: 'pink', gain: 0.5, attack: 0.02, decay: 0.11, filter: { type: 'bandpass', freq: 900, q: 0.8 } });
      grains(p, 5, 0.019, 1700, 1.6, 0.022, 0.24, 0.008);
    },
  },
  stepRock: {
    bus: 'sfx',
    level: 3.46,
    priority: 0,
    pitchVar: 0.13,
    levelVar: 0.25,
    synth: (p) => {
      tone(p, { wave: 'triangle', freq: 430, to: 300, gain: 0.16, attack: 0.003, decay: 0.035 });
      noise(p, { gain: 0.34, attack: 0.004, decay: 0.05, filter: { type: 'bandpass', freq: 1500, q: 1.1 } });
      noise(p, { at: 0.022, gain: 0.16, attack: 0.012, decay: 0.06, filter: { type: 'bandpass', freq: 2800, to: 1900, q: 1.3 } });
    },
  },
  stepIce: {
    bus: 'sfx',
    level: 2.11,
    priority: 0,
    pitchVar: 0.1,
    levelVar: 0.2,
    synth: (p) => {
      noise(p, { gain: 0.32, attack: 0.003, decay: 0.03, filter: { type: 'highpass', freq: 3200 } });
      tone(p, { wave: 'triangle', at: 0.012, freq: 1750, to: 2500, gain: 0.09, attack: 0.012, decay: 0.06, tremolo: { rate: 70, depth: 0.7 } });
    },
  },
  stepWood: {
    bus: 'sfx',
    level: 2.13,
    priority: 0,
    pitchVar: 0.09,
    levelVar: 0.2,
    synth: (p) => {
      tone(p, { wave: 'triangle', freq: 340, to: 210, gain: 0.36, attack: 0.004, decay: 0.09 });
      tone(p, { freq: 620, to: 540, gain: 0.1, attack: 0.003, decay: 0.05 });
      noise(p, { gain: 0.22, attack: 0.003, decay: 0.035, filter: { type: 'bandpass', freq: 900, q: 1.5 } });
    },
  },
  stepWater: {
    bus: 'sfx',
    level: 2.95,
    priority: 0,
    pitchVar: 0.14,
    levelVar: 0.25,
    synth: (p) => {
      noise(p, { gain: 0.3, attack: 0.012, decay: 0.2, filter: { type: 'bandpass', freq: 900, to: 2600, q: 0.9 } });
      tone(p, { at: 0.03, freq: 480, to: 950, gain: 0.12, attack: 0.008, decay: 0.06 });
      grains(p, 3, 0.035, 3200, 3, 0.03, 0.1, 0.06);
    },
  },

  // ------------------------------------------------------------ the hero
  jump: {
    bus: 'sfx',
    level: 4.25,
    priority: 1,
    pitchVar: 0.06,
    synth: (p) => {
      noise(p, { gain: 0.24, attack: 0.05, decay: 0.12, filter: { type: 'bandpass', freq: 600, to: 1700, q: 1.2 } });
      tone(p, { wave: 'triangle', freq: 290, to: 460, gain: 0.14, attack: 0.012, decay: 0.12 });
    },
  },
  land: {
    bus: 'sfx',
    level: 2.93,
    priority: 1,
    pitchVar: 0.08,
    synth: (p) => {
      tone(p, { wave: 'triangle', freq: 260, to: 95, gain: 0.55, attack: 0.004, decay: 0.16 });
      noise(p, { color: 'pink', gain: 0.65, attack: 0.004, decay: 0.14, filter: { type: 'bandpass', freq: 650, q: 0.7 } });
      noise(p, { at: 0.02, gain: 0.14, attack: 0.008, decay: 0.09, filter: { type: 'bandpass', freq: 2200, q: 1 } });
    },
  },
  dodge: {
    bus: 'sfx',
    level: 3.46,
    priority: 1,
    pitchVar: 0.07,
    synth: (p) => {
      noise(p, { gain: 0.34, attack: 0.09, decay: 0.2, filter: { type: 'bandpass', freq: 450, to: 2300, q: 1.6 } });
      noise(p, { color: 'pink', at: 0.1, gain: 0.3, attack: 0.04, decay: 0.16, filter: { type: 'bandpass', freq: 800, to: 400, q: 0.8 } });
    },
  },
  axeSwing: {
    bus: 'sfx',
    level: 4.95,
    priority: 1,
    pitchVar: 0.08,
    synth: (p) => noise(p, { gain: 0.42, attack: 0.08, decay: 0.12, filter: { type: 'bandpass', freq: 750, to: 3600, q: 3 } }),
  },
  axeHit: {
    bus: 'sfx',
    level: 3.48,
    priority: 2,
    pitchVar: 0.07,
    wet: 0.1,
    synth: (p) => {
      tone(p, { wave: 'triangle', freq: 400, to: 130, gain: 0.6, attack: 0.003, decay: 0.16 });
      noise(p, { gain: 0.6, attack: 0.003, decay: 0.07, filter: { type: 'bandpass', freq: 1800, q: 0.8 } });
      tone(p, { freq: 1420, gain: 0.14, attack: 0.003, decay: 0.16 });
      tone(p, { freq: 2260, gain: 0.09, attack: 0.003, decay: 0.11 });
    },
  },
  hurt: {
    bus: 'sfx',
    level: 4.28,
    priority: 3,
    pitchVar: 0.06,
    synth: (p) => {
      tone(p, { wave: 'sawtooth', freq: 340, to: 210, gain: 0.55, attack: 0.012, hold: 0.05, decay: 0.16, filter: { type: 'bandpass', freq: 750, to: 520, q: 2.5 } });
      tone(p, { wave: 'square', freq: 172, to: 110, gain: 0.14, attack: 0.008, decay: 0.2, filter: { type: 'lowpass', freq: 1300 } });
      noise(p, { gain: 0.34, attack: 0.003, decay: 0.08, filter: { type: 'bandpass', freq: 1100, q: 0.9 } });
    },
  },
  death: {
    bus: 'sfx',
    level: 2.57,
    priority: 3,
    wet: 0.35,
    synth: (p) => {
      tone(p, { wave: 'reed', freq: 440, to: 147, gain: 0.3, attack: 0.04, hold: 0.25, decay: 1.2, filter: { type: 'lowpass', freq: 2200, to: 500 } });
      tone(p, { wave: 'triangle', freq: 523, to: 175, gain: 0.14, attack: 0.08, hold: 0.2, decay: 1.2 });
      knock(p, 0.02, 220, 0.4);
      knock(p, 0.5, 160, 0.25);
    },
  },
  revive: {
    bus: 'sfx',
    level: 1.74,
    priority: 3,
    wet: 0.5,
    synth: (p) => {
      const notes = [293.66, 369.99, 440, 587.33, 739.99];
      for (let i = 0; i < notes.length; i++) {
        tone(p, { wave: 'triangle', at: i * 0.14, freq: notes[i] * 0.97, to: notes[i], glide: 0.12, gain: 0.18, attack: 0.09, hold: 0.25, decay: 0.9 });
        tone(p, { at: i * 0.14, freq: notes[i] * 2, gain: 0.05, attack: 0.12, decay: 0.8 });
      }
      noise(p, { gain: 0.1, attack: 0.7, decay: 0.7, filter: { type: 'bandpass', freq: 600, to: 3200, q: 1 } });
    },
  },

  // ------------------------------------------------------------ items
  pickup: {
    bus: 'sfx',
    level: 1.67,
    priority: 2,
    pitchVar: 0.02,
    wet: 0.2,
    synth: (p) => {
      bell(p, 987.77, 0.24, 0.24);
      bell(p, 1479.98, 0.22, 0.36, 0.07);
    },
  },
  relic: {
    bus: 'sfx',
    level: 1.37,
    priority: 3,
    wet: 0.6,
    synth: (p) => {
      bell(p, 329.63, 0.3, 2.8, 0, BOWL);
      tone(p, { freq: 164.81, gain: 0.14, attack: 0.05, decay: 2 });
      noise(p, { gain: 0.12, attack: 0.003, decay: 0.04, filter: { type: 'bandpass', freq: 2400, q: 2 } });
    },
  },
  flare: {
    bus: 'sfx',
    level: 1.18,
    priority: 2,
    synth: (p) => {
      noise(p, { gain: 0.55, attack: 0.003, decay: 0.09, filter: { type: 'bandpass', freq: 1400, q: 0.7 } });
      noise(p, { at: 0.05, gain: 0.26, attack: 0.12, hold: 0.8, decay: 1.1, filter: { type: 'highpass', freq: 2200, to: 3800 }, tremolo: { rate: 23, depth: 0.35 } });
      noise(p, { color: 'crackle', at: 0.08, gain: 0.55, attack: 0.05, hold: 0.9, decay: 0.8, filter: { type: 'highpass', freq: 900 } });
      noise(p, { color: 'pink', gain: 0.25, attack: 0.04, decay: 0.5, filter: { type: 'bandpass', freq: 500, to: 1400, q: 1 } });
    },
  },
  tea: {
    bus: 'sfx',
    level: 3.84,
    priority: 2,
    synth: (p) => {
      noise(p, { gain: 0.14, attack: 0.08, hold: 0.45, decay: 0.18, filter: { type: 'bandpass', freq: 900, to: 2100, q: 2.2 }, tremolo: { rate: 19, depth: 0.6 } });
      for (let i = 0; i < 9; i++) {
        const f = 420 + i * 55 + p.rand() * 160;
        tone(p, { at: 0.04 + i * 0.068, freq: f, to: f * 1.5, gain: 0.11, attack: 0.008, decay: 0.05 });
      }
      noise(p, { at: 0.92, gain: 0.2, attack: 0.1, decay: 0.1, filter: { type: 'bandpass', freq: 1300, to: 2600, q: 3 } });
      tone(p, { at: 1.18, wave: 'triangle', freq: 392, to: 330, gain: 0.1, attack: 0.06, decay: 0.3 });
    },
  },
  lantern: {
    bus: 'sfx',
    level: 3.03,
    priority: 2,
    synth: (p) => {
      noise(p, { gain: 0.42, attack: 0.003, decay: 0.018, filter: { type: 'highpass', freq: 2500 } });
      tone(p, { freq: 2350, gain: 0.14, attack: 0.003, decay: 0.05 });
      noise(p, { color: 'pink', at: 0.09, gain: 0.45, attack: 0.09, decay: 0.45, filter: { type: 'bandpass', freq: 500, to: 900, q: 0.7 }, tremolo: { rate: 11, depth: 0.4 } });
      noise(p, { color: 'crackle', at: 0.15, gain: 0.3, attack: 0.05, decay: 0.45, filter: { type: 'highpass', freq: 1500 } });
    },
  },

  // ------------------------------------------------------------ hazards
  iceCrack: {
    bus: 'sfx',
    level: 2.12,
    priority: 2,
    pitchVar: 0.08,
    wet: 0.3,
    ref: 10,
    synth: (p) => {
      noise(p, { gain: 0.65, attack: 0.003, decay: 0.05, filter: { type: 'highpass', freq: 1800 } });
      tone(p, { wave: 'triangle', freq: 3100, to: 700, glide: 0.16, gain: 0.22, attack: 0.003, decay: 0.2 });
      grains(p, 7, 0.055, 2600, 2.5, 0.03, 0.4, 0.07);
      noise(p, { color: 'pink', at: 0.05, gain: 0.3, attack: 0.02, decay: 0.5, filter: { type: 'bandpass', freq: 700, q: 1 } });
    },
  },
  rockfall: {
    bus: 'sfx',
    level: 1.54,
    priority: 2,
    wet: 0.3,
    ref: 14,
    max: 130,
    synth: (p) => {
      noise(p, { color: 'brown', gain: 0.55, attack: 0.2, hold: 0.7, decay: 1.2, filter: { type: 'lowpass', freq: 900 }, tremolo: { rate: 13, depth: 0.5 } });
      noise(p, { color: 'pink', gain: 0.28, attack: 0.25, hold: 0.6, decay: 1, filter: { type: 'bandpass', freq: 650, q: 0.8 } });
      for (let i = 0; i < 11; i++) knock(p, 0.08 + i * 0.15 + p.rand() * 0.1, 200 + p.rand() * 330, 0.22 + p.rand() * 0.18);
    },
  },
  avalanche: {
    bus: 'sfx',
    level: 1.62,
    priority: 3,
    wet: 0.3,
    ref: 40,
    max: 250,
    synth: (p) => {
      noise(p, { color: 'brown', gain: 0.6, attack: 2.6, hold: 1.2, decay: 2, filter: { type: 'lowpass', freq: 300, to: 1100 } });
      noise(p, { color: 'pink', gain: 0.55, attack: 3, hold: 0.8, decay: 2, filter: { type: 'bandpass', freq: 420, to: 1100, q: 0.6 }, tremolo: { rate: 7, depth: 0.4 } });
      noise(p, { at: 1, gain: 0.14, attack: 2.4, hold: 0.5, decay: 1.8, filter: { type: 'highpass', freq: 2000 } });
      for (let i = 0; i < 8; i++) knock(p, 1.8 + i * 0.32 + p.rand() * 0.2, 170 + p.rand() * 250, 0.2 + i * 0.015);
    },
  },
  bridgeSnap: {
    bus: 'sfx',
    level: 2.44,
    priority: 2,
    wet: 0.2,
    ref: 10,
    synth: (p) => {
      // Rope and timber creaking, then the break.
      tone(p, { wave: 'sawtooth', freq: 95, to: 165, gain: 0.55, attack: 0.08, hold: 0.25, decay: 0.12, filter: { type: 'bandpass', freq: 1100, to: 1500, q: 7 }, tremolo: { rate: 31, depth: 0.9 } });
      noise(p, { at: 0.48, gain: 0.7, attack: 0.003, decay: 0.09, filter: { type: 'bandpass', freq: 2100, q: 0.7 } });
      knock(p, 0.48, 390, 0.5);
      knock(p, 0.66, 270, 0.34);
      tone(p, { wave: 'sawtooth', at: 0.72, freq: 150, to: 80, gain: 0.3, attack: 0.06, decay: 0.5, filter: { type: 'bandpass', freq: 900, q: 6 }, tremolo: { rate: 24, depth: 0.9 } });
    },
  },
  trap: {
    bus: 'sfx',
    level: 2.38,
    priority: 2,
    ref: 8,
    synth: (p) => {
      noise(p, { gain: 0.55, attack: 0.003, decay: 0.018, filter: { type: 'bandpass', freq: 3200, q: 2 } });
      noise(p, { at: 0.07, gain: 0.7, attack: 0.003, decay: 0.05, filter: { type: 'bandpass', freq: 1900, q: 1 } });
      tone(p, { wave: 'triangle', at: 0.08, freq: 520, to: 760, gain: 0.34, attack: 0.004, decay: 0.45, vibrato: { rate: 34, cents: 320 } });
      tone(p, { at: 0.08, freq: 1730, gain: 0.1, attack: 0.003, decay: 0.3 });
    },
  },

  // ------------------------------------------------------------ creatures
  growl: {
    bus: 'sfx',
    level: 2.35,
    priority: 2,
    pitchVar: 0.08,
    wet: 0.15,
    ref: 9,
    synth: (p) => {
      const tremolo = { rate: 27, depth: 0.75 };
      const env = { attack: 0.12, hold: 0.35, decay: 0.4 };
      tone(p, { ...env, wave: 'sawtooth', freq: 108, to: 88, gain: 0.55, filter: { type: 'bandpass', freq: 520, to: 700, q: 1.6 }, tremolo });
      tone(p, { ...env, wave: 'sawtooth', freq: 115, to: 96, gain: 0.35, filter: { type: 'bandpass', freq: 1350, q: 2.5 }, tremolo });
      noise(p, { ...env, color: 'pink', gain: 0.32, filter: { type: 'bandpass', freq: 900, q: 1.4 }, tremolo });
    },
  },
  roar: {
    bus: 'sfx',
    level: 2.52,
    priority: 3,
    pitchVar: 0.05,
    wet: 0.45,
    ref: 22,
    max: 180,
    synth: (p) => {
      const tremolo = { rate: 33, depth: 0.6 };
      const env = { attack: 0.16, hold: 0.8, decay: 0.85 };
      tone(p, { ...env, wave: 'sawtooth', freq: 150, to: 92, gain: 0.55, filter: { type: 'bandpass', freq: 480, to: 380, q: 1.5 }, tremolo });
      tone(p, { ...env, wave: 'sawtooth', freq: 203, to: 121, gain: 0.45, filter: { type: 'bandpass', freq: 980, to: 720, q: 2 }, tremolo });
      tone(p, { ...env, wave: 'sawtooth', freq: 101, to: 63, gain: 0.3, filter: { type: 'lowpass', freq: 2600, to: 900 }, tremolo });
      noise(p, { ...env, gain: 0.3, filter: { type: 'bandpass', freq: 1900, to: 1100, q: 1.1 }, tremolo });
      noise(p, { ...env, color: 'pink', gain: 0.45, filter: { type: 'bandpass', freq: 520, q: 0.8 } });
    },
  },
  howl: {
    bus: 'sfx',
    level: 1.71,
    priority: 2,
    pitchVar: 0.08,
    wet: 0.6,
    ref: 22,
    max: 180,
    synth: (p) => {
      const vibrato = { rate: 5.2, cents: 28, delay: 0.6 };
      tone(p, { wave: 'triangle', freq: 370, to: 700, glide: 0.5, gain: 0.3, attack: 0.18, hold: 0.8, decay: 1, vibrato });
      tone(p, { freq: 742, to: 1404, glide: 0.5, gain: 0.08, attack: 0.25, hold: 0.7, decay: 0.9, vibrato });
      noise(p, { gain: 0.07, attack: 0.2, hold: 0.8, decay: 0.8, filter: { type: 'bandpass', freq: 800, to: 1100, q: 6 } });
    },
  },
  wraith: {
    bus: 'sfx',
    level: 2.96,
    priority: 2,
    pitchVar: 0.1,
    wet: 0.7,
    ref: 12,
    synth: (p) => {
      noise(p, { gain: 0.5, attack: 0.35, hold: 0.25, decay: 0.9, filter: { type: 'bandpass', freq: 1500, to: 2600, q: 11 } });
      noise(p, { gain: 0.35, attack: 0.5, hold: 0.1, decay: 0.8, filter: { type: 'bandpass', freq: 3400, to: 1900, q: 14 } });
      tone(p, { freq: 1760, to: 1320, gain: 0.06, attack: 0.4, decay: 1, vibrato: { rate: 6.5, cents: 45 } });
      tone(p, { freq: 1772, to: 1340, gain: 0.05, attack: 0.5, decay: 0.9 });
    },
  },
  stoneWake: {
    bus: 'sfx',
    level: 1.85,
    priority: 2,
    wet: 0.4,
    ref: 12,
    synth: (p) => {
      noise(p, { color: 'pink', gain: 0.7, attack: 0.25, hold: 0.75, decay: 0.4, filter: { type: 'bandpass', freq: 380, to: 720, q: 2.4 }, tremolo: { rate: 17, depth: 0.8 } });
      noise(p, { gain: 0.14, attack: 0.3, hold: 0.6, decay: 0.4, filter: { type: 'bandpass', freq: 2100, to: 1500, q: 3 }, tremolo: { rate: 29, depth: 0.9 } });
      tone(p, { wave: 'sawtooth', freq: 62, to: 84, gain: 0.2, attack: 0.3, hold: 0.6, decay: 0.4, filter: { type: 'lowpass', freq: 700 } });
      knock(p, 0.05, 240, 0.4);
      knock(p, 1.22, 180, 0.55);
    },
  },
  knock: {
    bus: 'sfx',
    level: 2.10,
    priority: 2,
    pitchVar: 0.08,
    wet: 0.2,
    ref: 10,
    synth: (p) => {
      knock(p, 0, 230, 0.6);
      knock(p, 0.17, 185, 0.45);
      noise(p, { color: 'brown', gain: 0.4, attack: 0.01, decay: 0.4, filter: { type: 'lowpass', freq: 800 } });
    },
  },
  skitter: {
    bus: 'sfx',
    level: 4.69,
    priority: 1,
    pitchVar: 0.12,
    ref: 7,
    max: 50,
    synth: (p) => {
      for (let i = 0; i < 9; i++) {
        const at = i * 0.035 + p.rand() * 0.018;
        noise(p, { at, gain: 0.35, attack: 0.003, decay: 0.012, filter: { type: 'bandpass', freq: 2200 + p.rand() * 2200, q: 4 } });
        if (i % 3 === 0) tone(p, { wave: 'triangle', at, freq: 1200 + p.rand() * 500, gain: 0.08, attack: 0.003, decay: 0.02 });
      }
    },
  },
  snort: {
    bus: 'sfx',
    level: 2.01,
    priority: 1,
    pitchVar: 0.1,
    ref: 12,
    synth: (p) => {
      noise(p, { color: 'pink', gain: 0.65, attack: 0.02, decay: 0.2, filter: { type: 'bandpass', freq: 700, to: 420, q: 1.3 }, tremolo: { rate: 38, depth: 0.7 } });
      tone(p, { wave: 'sawtooth', at: 0.2, freq: 92, to: 74, gain: 0.45, attack: 0.08, hold: 0.15, decay: 0.45, filter: { type: 'bandpass', freq: 420, q: 1.2 }, tremolo: { rate: 14, depth: 0.6 } });
      noise(p, { color: 'brown', at: 0.15, gain: 0.45, attack: 0.15, decay: 0.6, filter: { type: 'lowpass', freq: 650 } });
    },
  },
  creatureDown: {
    bus: 'sfx',
    level: 2.69,
    priority: 2,
    pitchVar: 0.06,
    wet: 0.3,
    ref: 10,
    synth: (p) => {
      tone(p, { wave: 'triangle', freq: 420, to: 150, gain: 0.3, attack: 0.02, decay: 0.45 });
      noise(p, { color: 'pink', at: 0.2, gain: 0.55, attack: 0.02, decay: 0.35, filter: { type: 'bandpass', freq: 700, to: 350, q: 0.8 } });
    },
  },

  // ------------------------------------------------------------ milestones
  checkpoint: {
    bus: 'sfx',
    level: 1.37,
    priority: 3,
    wet: 0.55,
    synth: (p) => {
      bell(p, 880, 0.3, 1.7);
      bell(p, 1108.73, 0.18, 1.3, 0.16);
    },
  },
  summit: {
    bus: 'sfx',
    level: 1.57,
    priority: 3,
    wet: 0.55,
    synth: (p) => {
      bell(p, 587.33, 0.24, 2.2);
      bell(p, 880, 0.2, 2.2, 0.28);
      bell(p, 1174.66, 0.18, 2.6, 0.56);
      const notes = [293.66, 440, 587.33];
      for (let i = 0; i < notes.length; i++) {
        tone(p, { wave: 'reed', at: 0.5 + i * 0.22, freq: notes[i], gain: 0.13, attack: 0.55, hold: 0.9, decay: 1.1, filter: { type: 'lowpass', freq: 600, to: 2600 }, vibrato: { rate: 4.6, cents: 12, delay: 0.7 } });
      }
    },
  },

  // ------------------------------------------------------------ distant ambience
  birdsong: {
    bus: 'ambience',
    level: 1.08,
    priority: 0,
    pitchVar: 0.18,
    levelVar: 0.4,
    wet: 0.5,
    synth: (p) => {
      const notes = 2 + Math.floor(p.rand() * 4);
      for (let i = 0; i < notes; i++) {
        const f = 2200 + p.rand() * 1600;
        tone(p, { at: i * (0.11 + p.rand() * 0.06), freq: f, to: f * (p.rand() > 0.5 ? 1.35 : 0.75), gain: 0.14, attack: 0.012, decay: 0.07 });
      }
    },
  },
  chime: {
    bus: 'ambience',
    level: 0.77,
    priority: 0,
    pitchVar: 0.12,
    levelVar: 0.3,
    wet: 0.8,
    synth: (p) => {
      bell(p, 1046.5, 0.14, 2.2);
      bell(p, 1568, 0.08, 1.8, 0.35);
    },
  },
  iceGroan: {
    bus: 'ambience',
    level: 1.72,
    priority: 0,
    pitchVar: 0.2,
    levelVar: 0.3,
    wet: 0.7,
    synth: (p) => {
      tone(p, { wave: 'sawtooth', freq: 190, to: 95, gain: 0.3, attack: 0.3, hold: 0.3, decay: 1.2, filter: { type: 'bandpass', freq: 600, to: 340, q: 7 }, tremolo: { rate: 9, depth: 0.5 } });
      noise(p, { color: 'brown', gain: 0.4, attack: 0.4, decay: 1.4, filter: { type: 'lowpass', freq: 700 } });
      grains(p, 3, 0.2, 2200, 4, 0.03, 0.14, 0.5);
    },
  },
};

/** The contract's ids, for the measurement hook and tests. */
export const SFX_IDS: readonly SfxId[] = [
  'uiTap', 'uiBack', 'uiBuy', 'uiError',
  'stepGrass', 'stepSnow', 'stepRock', 'stepIce', 'stepWood', 'stepWater',
  'jump', 'land', 'dodge', 'axeSwing', 'axeHit', 'hurt', 'death', 'revive',
  'pickup', 'relic', 'flare', 'tea', 'lantern',
  'iceCrack', 'rockfall', 'avalanche', 'bridgeSnap', 'trap',
  'growl', 'roar', 'howl', 'wraith', 'stoneWake',
  'checkpoint', 'summit',
];

export const EXTRA_IDS: readonly ExtraSfxId[] = ['knock', 'skitter', 'snort', 'creatureDown', 'birdsong', 'chime', 'iceGroan'];
