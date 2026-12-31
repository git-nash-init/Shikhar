/**
 * Decides whether the one full-screen ad may follow a finished run. Pure: no
 * DOM, no Capacitor, no clock of its own.
 */
import type { RunOutcome } from '../core/types';

export const AD_RULES = {
  /** No full-screen ad during this many first finished runs, ever. */
  graceRuns: 2,
  /** Minimum time between two full-screen ads. */
  minGapMs: 180_000,
  /** At most one ad per this many finished runs. */
  runsPerAd: 2,
  /** Runs shorter than this are never followed by an ad. */
  minRunSeconds: 30,
} as const;

export interface AdPolicyState {
  /** Runs that ended in death or summit, ever. */
  finishedRuns: number;
  /** Finished runs since the last full-screen ad. */
  runsSinceAd: number;
  /** Wall-clock time (ms) the last full-screen ad was on screen, or null. */
  lastAdAt: number | null;
}

export type AdDecisionReason =
  | 'show'
  | 'abandoned'
  | 'ads-removed'
  | 'grace-period'
  | 'short-run'
  | 'run-spacing'
  | 'clock-backwards'
  | 'too-soon'
  | 'no-ad';

export interface AdDecisionInput {
  result: { outcome: RunOutcome; elapsed: number };
  state: AdPolicyState;
  now: number;
  adsRemoved: boolean;
  adReady: boolean;
  /** Monotonic ms since the last ad in this app session; guards against the wall clock jumping forward. */
  sinceAdThisSessionMs?: number;
}

export interface AdDecision {
  show: boolean;
  reason: AdDecisionReason;
  /** State to persist. It does not yet record an ad: call markAdShown when one is shown. */
  state: AdPolicyState;
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/** Turns whatever was persisted into a usable state. Damage errs towards fewer ads. */
export function sanitizeAdState(raw: unknown): AdPolicyState {
  const data = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const at = data.lastAdAt;
  return {
    finishedRuns: count(data.finishedRuns),
    runsSinceAd: count(data.runsSinceAd),
    lastAdAt: typeof at === 'number' && Number.isFinite(at) && at >= 0 ? at : null,
  };
}

export function decideInterstitial(input: AdDecisionInput): AdDecision {
  const { result, now, adsRemoved, adReady, sinceAdThisSessionMs } = input;
  const previous = sanitizeAdState(input.state);
  // Only death and summit finish a run; anything else neither counts nor shows.
  if (result.outcome !== 'died' && result.outcome !== 'summit') {
    return { show: false, reason: 'abandoned', state: previous };
  }
  const state: AdPolicyState = {
    ...previous,
    finishedRuns: previous.finishedRuns + 1,
    runsSinceAd: previous.runsSinceAd + 1,
  };
  const skip = (reason: AdDecisionReason): AdDecision => ({ show: false, reason, state });

  if (adsRemoved) return skip('ads-removed');
  if (state.finishedRuns <= AD_RULES.graceRuns) return skip('grace-period');
  if (!(result.elapsed >= AD_RULES.minRunSeconds)) return skip('short-run');
  if (state.runsSinceAd < AD_RULES.runsPerAd) return skip('run-spacing');
  if (state.lastAdAt !== null) {
    if (now < state.lastAdAt) {
      // The device clock was set back: restart the waiting time from now.
      state.lastAdAt = now;
      return skip('clock-backwards');
    }
    if (now - state.lastAdAt < AD_RULES.minGapMs) return skip('too-soon');
  }
  if (sinceAdThisSessionMs !== undefined && sinceAdThisSessionMs < AD_RULES.minGapMs) return skip('too-soon');
  if (!adReady) return skip('no-ad');
  return { show: true, reason: 'show', state };
}

export function markAdShown(state: AdPolicyState, now: number): AdPolicyState {
  return { finishedRuns: state.finishedRuns, runsSinceAd: 0, lastAdAt: now };
}
