import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdSession, type AdEvent, type AdOutcome } from '../../src/monetization/adSession';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function open(rewardGraceMs = 1000) {
  const onClosed = vi.fn();
  const onLateReward = vi.fn();
  const session = new AdSession({
    settleByMs: 43_000,
    rewardGraceMs,
    abandonMs: 180_000,
    returnGraceMs: 3000,
    onClosed,
    onLateReward,
  });
  const settled: AdOutcome[] = [];
  void session.result.then((o) => settled.push(o));
  const send = async (...events: AdEvent[]) => {
    for (const e of events) session.handle(e);
    await vi.advanceTimersByTimeAsync(0);
  };
  return { session, settled, send, onClosed, onLateReward };
}

describe('full-screen ad settlement', () => {
  it.each<[string, AdEvent[], AdOutcome]>([
    ['reward then dismiss', ['rewarded', 'dismissed'], { shown: true, rewarded: true }],
    ['dismiss then reward', ['dismissed', 'rewarded'], { shown: true, rewarded: true }],
    ['failed to show', ['failed'], { shown: false, rewarded: false }],
    ['failed twice and dismissed', ['failed', 'failed', 'dismissed'], { shown: false, rewarded: false }],
    ['duplicates', ['rewarded', 'rewarded', 'dismissed', 'dismissed', 'failed'], { shown: true, rewarded: true }],
    ['reward then failure', ['rewarded', 'failed'], { shown: true, rewarded: true }],
  ])('%s settles once', async (_name, events, outcome) => {
    const t = open();
    await t.send(...events);
    await vi.advanceTimersByTimeAsync(200_000);
    expect(t.settled).toEqual([outcome]);
    expect(t.onClosed).toHaveBeenCalledTimes(1);
  });

  it('gives a late reward a moment after dismissal', async () => {
    const t = open();
    await t.send('dismissed');
    expect(t.settled).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.settled).toEqual([{ shown: true, rewarded: false }]);
    await t.send('rewarded', 'rewarded');
    expect(t.onLateReward).toHaveBeenCalledTimes(1);
    expect(t.settled).toHaveLength(1);
  });

  it('settles an interstitial as soon as it is dismissed', async () => {
    const t = open(0);
    await t.send('dismissed');
    expect(t.settled).toEqual([{ shown: true, rewarded: false }]);
  });

  it('settles before the flow gives up but stays open until the ad goes', async () => {
    const t = open();
    await vi.advanceTimersByTimeAsync(43_000);
    expect(t.settled).toEqual([{ shown: true, rewarded: false }]);
    expect(t.onClosed).not.toHaveBeenCalled();
    await t.send('rewarded', 'dismissed');
    expect(t.onLateReward).toHaveBeenCalledTimes(1);
    expect(t.onClosed).toHaveBeenCalledTimes(1);
  });

  it('closes after a timeout when no event ever arrives', async () => {
    const t = open();
    await vi.advanceTimersByTimeAsync(180_000);
    expect(t.settled).toHaveLength(1);
    expect(t.onClosed).toHaveBeenCalledTimes(1);
  });

  it('closes when the app is back and the dismissal event got lost', async () => {
    const t = open();
    t.session.appReturned();
    await vi.advanceTimersByTimeAsync(3000);
    expect(t.settled).toHaveLength(1);
    expect(t.onClosed).toHaveBeenCalledTimes(1);
  });

  it('ignores a touch before the promise has settled', async () => {
    const t = open();
    t.session.userInteracted();
    expect(t.onClosed).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(43_000);
    t.session.userInteracted();
    expect(t.onClosed).toHaveBeenCalledTimes(1);
  });
});
