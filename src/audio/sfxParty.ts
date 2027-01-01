/**
 * The sounds of playing together: who comes and goes, the countdown, a mark on the mountain,
 * and a friend who falls or gets up. Soft glass like the rest of the interface, each with its
 * own shape: coming rises, going falls, trouble is two low knocks.
 */
import type { SfxSpec } from './sfxTypes';
import { bell, knock, noise, thud, tone, whoosh, type Patch } from './synth';

export type PartySfxId = 'partyJoin' | 'partyLeave' | 'partyReady' | 'partyCount' | 'partyPing' | 'partyDowned' | 'partyRevived';

const ui = (synth: (p: Patch) => void, extra: Partial<SfxSpec> = {}): SfxSpec => ({ bus: 'ui', priority: 3, pitchVar: 0, synth, ...extra });

function glass(p: Patch, at: number, freq: number, gain: number, decay: number): void {
  tone(p, { at, freq: freq * (0.995 + p.rand() * 0.01), gain, attack: 0.006, decay });
  tone(p, { at, freq: freq * 2.01, gain: gain * 0.18, attack: 0.008, decay: decay * 0.6 });
}

export const PARTY_SFX: Record<PartySfxId, SfxSpec> = {
  partyJoin: ui((p) => {
    glass(p, 0, 587.33, 0.2, 0.16);
    glass(p, 0.1, 880, 0.2, 0.3);
  }),
  partyLeave: ui((p) => {
    glass(p, 0, 740, 0.18, 0.14);
    glass(p, 0.1, 493.88, 0.2, 0.28);
  }),
  partyReady: ui((p) => {
    thud(p, 0, 170, 0.16, 0.1);
    glass(p, 0, 880, 0.2, 0.12);
    glass(p, 0.06, 1174.66, 0.18, 0.24);
  }),
  partyCount: ui((p) => {
    knock(p, 0, 420, 0.3);
    glass(p, 0, 659.25, 0.22, 0.14);
  }),
  partyPing: ui((p) => {
    glass(p, 0, 1174.66, 0.22, 0.09);
    glass(p, 0.11, 1174.66, 0.18, 0.22);
    noise(p, { gain: 0.06, attack: 0.004, decay: 0.04, filter: { type: 'bandpass', freq: 3600, q: 3 } });
  }),
  partyDowned: ui((p) => {
    knock(p, 0, 240, 0.4);
    knock(p, 0.2, 190, 0.4);
    glass(p, 0, 440, 0.2, 0.2);
    glass(p, 0.2, 349.23, 0.22, 0.45);
  }, { wet: 0.2 }),
  partyRevived: ui((p) => {
    whoosh(p, 0, 500, 2000, 0.14, 0.16, 0.12, 1);
    const notes = [440, 587.33, 880];
    for (let i = 0; i < notes.length; i++) bell(p, notes[i], 0.13, 0.7, 0.06 + i * 0.1);
  }, { wet: 0.3 }),
};
