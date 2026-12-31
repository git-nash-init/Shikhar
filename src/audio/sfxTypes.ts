import type { Patch } from './synth';
import type { VoiceGroup } from './voices';

/** Mixer bus a sound plays into (see mixer.ts). */
export type SfxBus = 'sfx' | 'ui' | 'ambience' | 'bed' | 'stinger' | 'body';

export interface SfxSpec {
  synth: (p: Patch) => void;
  bus: SfxBus;
  priority: number;
  /** Limits how many of its kind sound at once. */
  group?: VoiceGroup;
  /** Reverb send, 0..1. */
  wet?: number;
  /** Random pitch spread (+-) and level spread, so repeats differ. */
  pitchVar?: number;
  levelVar?: number;
  /** Distance at which a positioned sound starts to fade, and where it is gone. */
  ref?: number;
  max?: number;
}
