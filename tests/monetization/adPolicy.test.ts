import { describe, expect, it } from 'vitest';
import {
  AD_RULES,
  decideInterstitial,
  markAdShown,
  sanitizeAdState,
  type AdDecisionInput,
  type AdPolicyState,
} from '../../src/monetization/adPolicy';
import type { RunOutcome } from '../../src/core/types';

const NOW = 1_800_000_000_000;
const ready: AdPolicyState = { finishedRuns: 10, runsSinceAd: 5, lastAdAt: null };

function decide(over: Partial<AdDecisionInput> = {}, outcome: RunOutcome = 'died', elapsed = 120) {
  return decideInterstitial({ result: { outcome, elapsed }, state: ready, now: NOW, adsRemoved: false, adReady: true, ...over });
}

describe('interstitial policy', () => {
  it('uses the numbers the owner gave', () => {
    expect(AD_RULES).toEqual({ graceRuns: 2, minGapMs: 180_000, runsPerAd: 2, minRunSeconds: 30 });
  });

  it('shows after a death or a summit', () => {
    expect(decide({}, 'died').reason).toBe('show');
    expect(decide({}, 'summit').show).toBe(true);
  });

  it('never shows for an abandoned run and does not count it', () => {
    const d = decide({}, 'abandoned');
    expect(d).toMatchObject({ show: false, reason: 'abandoned' });
    expect(d.state).toEqual(ready);
  });

  it('counts every finished run', () => {
    expect(decide().state).toMatchObject({ finishedRuns: 11, runsSinceAd: 6 });
  });

  it('shows nothing when ads are removed, but still counts the run', () => {
    const d = decide({ adsRemoved: true });
    expect(d).toMatchObject({ show: false, reason: 'ads-removed' });
    expect(d.state.finishedRuns).toBe(11);
  });

  it('shows nothing in the first two finished runs ever', () => {
    let state = sanitizeAdState(undefined);
    const reasons: string[] = [];
    for (let i = 0; i < 3; i++) {
      const d = decide({ state });
      reasons.push(d.reason);
      state = d.state;
    }
    expect(reasons).toEqual(['grace-period', 'grace-period', 'show']);
  });

  it('allows at most one ad per two finished runs', () => {
    let state = sanitizeAdState(undefined);
    let now = NOW;
    const shown: number[] = [];
    for (let run = 1; run <= 9; run++) {
      now += 400_000;
      const d = decide({ state, now });
      state = d.show ? markAdShown(d.state, now) : d.state;
      if (d.show) shown.push(run);
    }
    expect(shown).toEqual([3, 5, 7, 9]);
  });

  it('keeps 180 s between two ads', () => {
    const state = { ...ready, lastAdAt: NOW - AD_RULES.minGapMs + 1 };
    expect(decide({ state }).reason).toBe('too-soon');
    expect(decide({ state: { ...state, lastAdAt: NOW - AD_RULES.minGapMs } }).show).toBe(true);
  });

  it('also measures the gap on the monotonic clock', () => {
    expect(decide({ sinceAdThisSessionMs: 10_000 }).reason).toBe('too-soon');
    expect(decide({ sinceAdThisSessionMs: AD_RULES.minGapMs }).show).toBe(true);
  });

  it('skips runs under 30 s', () => {
    expect(decide({}, 'died', 29.9).reason).toBe('short-run');
    expect(decide({}, 'died', 30).show).toBe(true);
    expect(decide({}, 'died', NaN).reason).toBe('short-run');
  });

  it('shows nothing when no ad is loaded', () => {
    expect(decide({ adReady: false }).reason).toBe('no-ad');
  });

  it('waits again after the clock is set back, then recovers', () => {
    const d = decide({ state: { ...ready, lastAdAt: NOW + 86_400_000 } });
    expect(d).toMatchObject({ show: false, reason: 'clock-backwards' });
    expect(d.state.lastAdAt).toBe(NOW);
    expect(decide({ state: d.state, now: NOW + 179_000 }).reason).toBe('too-soon');
    expect(decide({ state: d.state, now: NOW + 180_000 }).show).toBe(true);
  });

  it('records a shown ad', () => {
    expect(markAdShown(ready, NOW)).toEqual({ finishedRuns: 10, runsSinceAd: 0, lastAdAt: NOW });
  });
});

describe('corrupted state', () => {
  it.each([undefined, null, 7, 'x', [], {}])('%j starts over with the grace period', (raw) => {
    expect(sanitizeAdState(raw)).toEqual({ finishedRuns: 0, runsSinceAd: 0, lastAdAt: null });
  });

  it('repairs bad fields', () => {
    expect(sanitizeAdState({ finishedRuns: -3, runsSinceAd: 'many', lastAdAt: -1 })).toEqual({
      finishedRuns: 0,
      runsSinceAd: 0,
      lastAdAt: null,
    });
    expect(sanitizeAdState({ finishedRuns: 4.9, runsSinceAd: Infinity, lastAdAt: NaN })).toEqual({
      finishedRuns: 4,
      runsSinceAd: 0,
      lastAdAt: null,
    });
  });

  it('decides safely from a damaged state', () => {
    const d = decide({ state: { finishedRuns: NaN, runsSinceAd: NaN, lastAdAt: NaN } });
    expect(d.reason).toBe('grace-period');
    expect(d.state).toEqual({ finishedRuns: 1, runsSinceAd: 1, lastAdAt: null });
  });
});
