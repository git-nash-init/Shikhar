/** How loud and how muffled each part of the mix should be, from everything going on. Pure. */

export interface MixInput {
  paused: boolean;
  /** Play-time multiplier while in slow motion (1 normally). Hit-stops are not fed in. */
  timeScale: number;
  /** 0..1 how close to death: narrows and muffles the world. */
  lowHealth: number;
  /** Silence before a boss: 0..1. */
  hush: number;
  /** Low-pass forced by a set piece (whiteout), Hz; 0 for none. */
  cover: number;
  /** 0..1 muffled aftermath of being caught, fading away. */
  stunned: number;
}

export interface Mix {
  worldGain: number;
  worldCutoff: number;
  musicGain: number;
  /** Multiplies stereo pan. */
  width: number;
  pauseGain: number;
  pauseCutoff: number;
}

export const OPEN_CUTOFF = 18000;

export function emptyMix(): Mix {
  return { worldGain: 1, worldCutoff: OPEN_CUTOFF, musicGain: 1, width: 1, pauseGain: 1, pauseCutoff: OPEN_CUTOFF };
}

export function emptyMixInput(): MixInput {
  return { paused: false, timeScale: 1, lowHealth: 0, hush: 0, cover: 0, stunned: 0 };
}

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);
/** Blends two cut-offs on a musical (logarithmic) scale. */
const sweep = (to: number, amount: number) => OPEN_CUTOFF * Math.pow(to / OPEN_CUTOFF, clamp01(amount));

export function composeMix(out: Mix, input: MixInput): Mix {
  const slow = clamp01((1 - input.timeScale) / 0.6);
  const low = clamp01(input.lowHealth);
  const hush = clamp01(input.hush);
  const stunned = clamp01(input.stunned);
  out.worldGain = (1 - 0.5 * slow) * (1 - 0.3 * low) * (1 - 0.88 * hush) * (1 - 0.4 * stunned);
  let cutoff = Math.min(sweep(900, slow), sweep(2400, low), sweep(600, stunned));
  if (input.cover > 0) cutoff = Math.min(cutoff, input.cover);
  out.worldCutoff = cutoff;
  out.musicGain = (1 - 0.3 * slow) * (1 - 0.2 * low) * (1 - hush) * (1 - 0.5 * stunned);
  out.width = 1 - 0.6 * low;
  out.pauseGain = input.paused ? 0.5 : 1;
  out.pauseCutoff = input.paused ? 900 : OPEN_CUTOFF;
  return out;
}

/** Pitch and speed of looping layers and world effects in slow motion. */
export function slowRate(timeScale: number): number {
  return timeScale >= 1 || !(timeScale > 0) ? 1 : 0.45 + 0.55 * timeScale;
}
