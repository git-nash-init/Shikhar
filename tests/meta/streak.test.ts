import { describe, expect, it } from 'vitest';
import { dayNumber, dayText, localDay, weekNumber } from '../../src/meta/day';
import { STREAK, creditDay, emptyStreak, previewStreak, streakReward } from '../../src/meta/streak';
import { DAY, after, quick, setup } from './helpers';

const D = dayNumber(DAY)!;
const played = (...days: number[]) => {
  const s = emptyStreak();
  const changes = days.map((d) => creditDay(s, D + d));
  return { s, changes, last: changes[changes.length - 1] };
};
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

describe('calendar', () => {
  it('reads the local date and refuses what is not one', () => {
    expect(localDay(new Date(2026, 0, 5, 23, 59, 59))).toBe('2026-01-05');
    expect(dayNumber('2026-02-29')).toBeNull();
    expect(dayNumber('2028-02-29')).not.toBeNull();
    for (const bad of ['', 'today', '2026-1-5', null, 5, '1960-01-01']) expect(dayNumber(bad)).toBeNull();
    expect(dayText(dayNumber('2026-12-31')! + 1)).toBe('2027-01-01');
  });
  it('weeks start on Monday', () => {
    expect(weekNumber(D)).toBe(weekNumber(D + 6));
    expect(weekNumber(D - 1)).toBe(weekNumber(D) - 1);
  });
});

describe('streak', () => {
  it('rises for seven days, then loops', () => {
    const { s, changes } = played(...range(15));
    expect(s.count).toBe(15);
    const paid = changes.map((c) => (c.kind === 'same' ? 0 : c.stones));
    expect(paid.slice(0, 7)).toEqual([...STREAK.rewards]);
    expect(paid.slice(7, 14)).toEqual([...STREAK.rewards]);
    for (let i = 1; i < 7; i++) expect(streakReward(i + 1)).toBeGreaterThan(streakReward(i));
  });

  it('counts a day once: two runs on either side of midnight are two days', () => {
    expect(played(0, 0).s.count).toBe(1);
    expect(played(0, 1).s.count).toBe(2);
  });

  it('a rest day covers one missed day', () => {
    const { s, last } = played(...range(7), 8);
    expect(last).toMatchObject({ kind: 'rested', restUsed: 1 });
    expect(s).toMatchObject({ count: 8, rest: 0 });
  });

  it('without a rest day it resumes at half, never at zero', () => {
    expect(played(0, 1, 2, 3, 5).s.count).toBe(2);
    expect(played(0, 2).s.count).toBe(1);
  });

  it('holds at most two rest days', () => {
    expect(played(...range(35)).s.rest).toBe(2);
  });

  it('a year away costs the same as two days away', () => {
    const short = played(...range(12), 11 + 4);
    const long = played(...range(12), 11 + 365);
    expect(long.s.count).toBe(6);
    expect(long.s.count).toBe(short.s.count);
    expect(long.last).toMatchObject({ kind: 'halved', from: 12 });
  });

  it('flying west and back neither pays twice nor costs a day', () => {
    const { s, changes } = played(0, 1, 0, 1, 2);
    expect(changes.map((c) => c.kind)).toEqual(['started', 'extended', 'same', 'same', 'extended']);
    expect(s.count).toBe(3);
  });

  it('a clock that ran ahead and was put right goes on from the right date', () => {
    const { s, changes } = played(0, 1, 2, 1500, 3, 4, 5);
    expect(changes[3].kind).toBe('halved');
    // The first true day only sets the date; from then on days count as before.
    expect(changes[4].kind).toBe('same');
    expect(changes[5].kind).toBe('extended');
    expect(s.count).toBe(3);
  });

  it('turning the clock back and forth over paid days earns nothing', () => {
    const { s } = played(...range(10));
    let paid = 0;
    for (let round = 0; round < 5; round++) {
      for (const d of [2, 3, 4, 5, 6, 7, 8, 9]) {
        const c = creditDay(s, D + d);
        if (c.kind !== 'same') paid += c.stones;
      }
    }
    expect(paid).toBe(0);
    expect(s.count).toBe(10);
  });

  it('the preview changes nothing', () => {
    const { s } = played(0, 1, 2);
    const copy = structuredClone(s);
    expect(previewStreak(s, D + 3)).toEqual({ playedToday: false, next: 4, atRisk: false });
    expect(previewStreak(s, D + 4)).toEqual({ playedToday: false, next: 1, atRisk: true });
    expect(previewStreak(s, D + 2).playedToday).toBe(true);
    expect(s).toEqual(copy);
  });

  it('is paid in the layer once a day, and not for a run given up', () => {
    const { meta } = setup();
    expect(quick(meta, DAY, { outcome: 'abandoned' }).streak).toBeNull();
    expect(quick(meta, DAY).stones.streak).toBe(STREAK.rewards[0]);
    expect(quick(meta, DAY).stones.streak).toBe(0);
    expect(quick(meta, after(1)).stones.streak).toBe(STREAK.rewards[1]);
    const camp = meta.camp(after(2));
    expect(camp.streak).toMatchObject({ count: 2, next: 3, playedToday: false });
    expect(camp.streak.cells.map((c) => c.state)).toEqual(['done', 'done', 'today', 'ahead', 'ahead', 'ahead', 'ahead']);
  });

  it('a bad date is ignored: the last good day stands', () => {
    const { meta } = setup();
    quick(meta, DAY);
    expect(quick(meta, 'soon').streak!.change.kind).toBe('same');
  });
});
