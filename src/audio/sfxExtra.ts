/**
 * Creature and ambience sounds of the module's own, and the interface family.
 * Ids that are not in the contract's SfxId are played by this module itself.
 */
import type { SfxSpec } from './sfxTypes';
import { bell, BOWL_PARTIALS, grains, knock, noise, thud, tone, voiceBox, whoosh, type Patch } from './synth';

export type ExtraSfxId =
  | 'knock'
  | 'skitter'
  | 'snort'
  | 'creatureDown'
  | 'birdsong'
  | 'chime'
  | 'iceGroan'
  | 'uiTab'
  | 'uiOpen'
  | 'uiClose'
  | 'uiSelect'
  | 'uiTick'
  | 'uiLocked'
  | 'uiToast'
  | 'uiReveal'
  | 'uiBest'
  | 'flowStep'
  | 'flowToken'
  | 'gradeStamp'
  | 'medalTap'
  | 'chestOpen'
  | 'rankUp';

const ui = (synth: (p: Patch) => void, extra: Partial<SfxSpec> = {}): SfxSpec => ({ bus: 'ui', priority: 3, pitchVar: 0.02, synth, ...extra });

/** The same soft glass voice as tap and back. */
function glass(p: Patch, at: number, freq: number, gain: number, decay: number): void {
  tone(p, { at, freq: freq * (0.99 + p.rand() * 0.02), gain, attack: 0.006, decay });
  tone(p, { at, freq: freq * 2.01, gain: gain * 0.18, attack: 0.008, decay: decay * 0.6 });
}

export const EXTRA_SFX: Record<ExtraSfxId, SfxSpec> = {
  knock: {
    bus: 'sfx',
    priority: 2,
    pitchVar: 0.08,
    wet: 0.25,
    ref: 10,
    synth: (p) => {
      knock(p, 0, 230, 0.6);
      knock(p, 0.17, 185, 0.45);
      thud(p, 0, 130, 0.35, 0.3);
      noise(p, { color: 'brown', gain: 0.4, attack: 0.01, decay: 0.4, filter: { type: 'lowpass', freq: 800 } });
    },
  },
  skitter: {
    bus: 'sfx',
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
      voiceBox(p, { at: 0.1, freq: 420, to: 560, formants: [{ freq: 2400, q: 6, gain: 1 }], attack: 0.03, hold: 0.05, decay: 0.12, gain: 0.2, rough: { rate: 55, depth: 0.9 }, breath: 2 });
    },
  },
  snort: {
    bus: 'sfx',
    priority: 1,
    group: 'bed',
    pitchVar: 0.1,
    wet: 0.2,
    ref: 12,
    synth: (p) => {
      noise(p, { color: 'pink', gain: 0.65, attack: 0.02, decay: 0.2, filter: { type: 'bandpass', freq: 700, to: 420, q: 1.3 }, tremolo: { rate: 38, depth: 0.7 } });
      voiceBox(p, { at: 0.2, freq: 95, to: 72, formants: [{ freq: 360, q: 3, gain: 1 }, { freq: 850, q: 4, gain: 0.5 }], attack: 0.08, hold: 0.15, decay: 0.4, gain: 0.45, rough: { rate: 14, depth: 0.6 }, breath: 1 });
      noise(p, { color: 'brown', at: 0.15, gain: 0.45, attack: 0.15, decay: 0.6, filter: { type: 'lowpass', freq: 650 } });
    },
  },
  creatureDown: {
    bus: 'sfx',
    priority: 2,
    pitchVar: 0.06,
    wet: 0.35,
    ref: 10,
    synth: (p) => {
      voiceBox(p, { freq: 260, to: 110, formants: [{ freq: 700, to: 400, q: 4, gain: 1 }, { freq: 1500, to: 900, q: 5, gain: 0.4 }], attack: 0.02, hold: 0.05, decay: 0.4, gain: 0.35, breath: 1.5 });
      thud(p, 0.28, 130, 0.4, 0.25);
      noise(p, { color: 'pink', at: 0.3, gain: 0.45, attack: 0.02, decay: 0.35, filter: { type: 'bandpass', freq: 700, to: 350, q: 0.8 } });
    },
  },

  // ------------------------------------------------------------ distant ambience
  birdsong: {
    bus: 'ambience',
    priority: 0,
    pitchVar: 0.18,
    levelVar: 0.4,
    wet: 0.5,
    synth: (p) => {
      const notes = 2 + Math.floor(p.rand() * 4);
      let at = 0;
      for (let i = 0; i < notes; i++) {
        const f = 2200 + p.rand() * 1600;
        tone(p, { at, freq: f, to: f * (p.rand() > 0.5 ? 1.35 : 0.75), gain: 0.14, attack: 0.012, decay: 0.07, vibrato: { rate: 38, cents: 60 } });
        at += 0.1 + p.rand() * 0.08;
      }
    },
  },
  chime: {
    bus: 'ambience',
    priority: 0,
    pitchVar: 0.08,
    levelVar: 0.3,
    wet: 0.8,
    synth: (p) => {
      // A monastery bell a valley away.
      bell(p, 523.25, 0.14, 2.6, 0, BOWL_PARTIALS);
      bell(p, 784, 0.06, 1.8, 0.4);
    },
  },
  iceGroan: {
    bus: 'ambience',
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

  // ------------------------------------------------------------ interface
  uiTab: ui((p) => {
    whoosh(p, 0, 1400, 3200, 0.02, 0.05, 0.12, 1.4);
    glass(p, 0.015, 880, 0.24, 0.06);
  }),
  uiOpen: ui((p) => {
    whoosh(p, 0, 500, 2200, 0.08, 0.1, 0.16, 1);
    glass(p, 0.03, 587.33, 0.18, 0.14);
    glass(p, 0.09, 880, 0.16, 0.16);
  }),
  uiClose: ui((p) => {
    whoosh(p, 0, 2200, 500, 0.04, 0.12, 0.14, 1);
    glass(p, 0.01, 660, 0.16, 0.1);
    glass(p, 0.06, 440, 0.18, 0.13);
  }),
  uiSelect: ui((p) => {
    glass(p, 0, 587.33, 0.24, 0.16);
    glass(p, 0.07, 880, 0.2, 0.26);
    noise(p, { color: 'pink', gain: 0.2, attack: 0.01, decay: 0.12, filter: { type: 'bandpass', freq: 800, q: 0.9 } });
    thud(p, 0, 160, 0.14, 0.1);
  }),
  uiTick: ui((p) => glass(p, 0, 1318.5, 0.2, 0.025), { pitchVar: 0.03, levelVar: 0.15 }),
  uiLocked: ui((p) => {
    knock(p, 0, 210, 0.3);
    knock(p, 0.09, 180, 0.26);
    noise(p, { at: 0.01, gain: 0.1, attack: 0.004, decay: 0.05, filter: { type: 'bandpass', freq: 3200, q: 5 } });
  }),
  uiToast: ui((p) => {
    glass(p, 0, 1046.5, 0.14, 0.18);
    glass(p, 0.09, 1318.5, 0.12, 0.26);
  }),
  uiReveal: ui((p) => {
    whoosh(p, 0, 300, 2400, 0.35, 0.3, 0.18, 0.9);
    for (let i = 0; i < 4; i++) glass(p, 0.22 + i * 0.07, [293.66, 440, 587.33, 880][i], 0.16, 0.5);
    thud(p, 0.2, 120, 0.2, 0.3);
  }, { wet: 0.3, pitchVar: 0 }),
  uiBest: ui(
    (p) => {
      const notes = [587.33, 739.99, 880, 1174.66, 1479.98];
      for (let i = 0; i < notes.length; i++) bell(p, notes[i], 0.14, 0.9, i * 0.09);
      grains(p, 8, 0.07, 6500, 6, 0.08, 0.07, 0.3);
      thud(p, 0, 150, 0.2, 0.2);
    },
    { wet: 0.45, pitchVar: 0 },
  ),
  // Flow in a run: one warm note, played higher for each step and lower when one is lost.
  flowStep: ui((p) => {
    glass(p, 0, 440, 0.2, 0.24);
    glass(p, 0.05, 659.25, 0.13, 0.3);
  }, { wet: 0.2, pitchVar: 0, priority: 1 }),
  flowToken: ui((p) => {
    glass(p, 0, 1174.66, 0.15, 0.35);
    glass(p, 0.07, 1760, 0.1, 0.5);
  }, { wet: 0.35, pitchVar: 0, priority: 1 }),
  // The results: a wooden stamp, a struck medal, a latch and lid, three notes up.
  gradeStamp: ui((p) => {
    thud(p, 0, 130, 0.5, 0.16);
    knock(p, 0.004, 240, 0.34);
    noise(p, { at: 0.03, color: 'pink', gain: 0.1, attack: 0.01, decay: 0.14, filter: { type: 'bandpass', freq: 1500, q: 0.8 } });
  }, { wet: 0.15 }),
  medalTap: ui((p) => {
    bell(p, 1567.98, 0.12, 0.34);
    knock(p, 0, 900, 0.12);
  }, { pitchVar: 0.05 }),
  chestOpen: ui((p) => {
    knock(p, 0, 420, 0.3);
    knock(p, 0.07, 300, 0.26);
    noise(p, { at: 0.16, color: 'pink', gain: 0.16, attack: 0.12, decay: 0.24, filter: { type: 'bandpass', freq: 420, to: 900, q: 4 } });
    for (let i = 0; i < 3; i++) glass(p, 0.34 + i * 0.06, [587.33, 880, 1174.66][i], 0.11, 0.45);
  }, { wet: 0.25, pitchVar: 0 }),
  rankUp: ui((p) => {
    const notes = [587.33, 739.99, 880];
    for (let i = 0; i < 3; i++) bell(p, notes[i], 0.16, i === 2 ? 1 : 0.45, i * 0.14);
    thud(p, 0.28, 150, 0.16, 0.2);
  }, { wet: 0.35, pitchVar: 0 }),
};
