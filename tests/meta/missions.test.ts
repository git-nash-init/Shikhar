import { describe, expect, it } from 'vitest';
import { ROUTES } from '../../src/core/constants';
import type { RouteId } from '../../src/core/types';
import { dayNumber } from '../../src/meta/day';
import { DAILY_POOL, WEEKLY_POOL, dailyMissions, isPossible, mission, rerollMission, weeklyMissions } from '../../src/meta/missions';
import { DAY, after, quick, setup } from './helpers';

const all: RouteId[] = ROUTES.map((r) => r.id);
const first = dayNumber(DAY)!;

describe('daily missions', () => {
  for (const [name, routes] of [['one route', ['route1']], ['every route', all]] as [string, RouteId[]][]) {
    it(`60 days with ${name}: one of each level, possible, no two alike, and varied`, () => {
      const seen = new Map<string, number>();
      for (let d = 0; d < 60; d++) {
        const ids = dailyMissions(first + d, routes);
        const defs = ids.map((id) => mission(id)!);
        expect(defs.map((m) => m.level)).toEqual(['easy', 'medium', 'hard']);
        expect(new Set(defs.map((m) => m.family)).size).toBe(3);
        for (const m of defs) expect(isPossible(m, routes), m.id).toBe(true);
        expect(ids).toEqual(dailyMissions(first + d, routes));
        for (const id of ids) seen.set(id, (seen.get(id) ?? 0) + 1);
      }
      const possible = DAILY_POOL.filter((m) => isPossible(m, routes));
      expect(seen.size).toBeGreaterThanOrEqual(possible.length - 1);
      expect(Math.max(...seen.values())).toBeLessThanOrEqual(14);
    });
  }

  it('needs only what the first route has, unless it says so', () => {
    const biomes = ROUTES[0].biomes;
    expect(DAILY_POOL.filter((m) => m.needs && !biomes.includes(m.needs)).map((m) => m.id)).toEqual(['medium.relic', 'hard.guardians']);
    // Every level keeps enough choice for a new player.
    for (const level of ['easy', 'medium', 'hard']) {
      expect(DAILY_POOL.filter((m) => m.level === level && isPossible(m, ['route1'])).length).toBeGreaterThanOrEqual(8);
    }
  });

  it('a re-roll keeps the level and never doubles a family', () => {
    for (let d = 0; d < 60; d++) {
      const ids = dailyMissions(first + d, ['route1']);
      for (let i = 0; i < 3; i++) {
        const next = rerollMission(first + d, ids, i, ['route1'])!;
        expect(next).not.toBe(ids[i]);
        const after = ids.map((id, j) => mission(j === i ? next : id)!);
        expect(after.map((m) => m.level)).toEqual(['easy', 'medium', 'hard']);
        expect(new Set(after.map((m) => m.family)).size).toBe(3);
      }
    }
  });

  it('weekly: five different ones, changing with the week', () => {
    const weeks = Array.from({ length: 10 }, (_, w) => weeklyMissions(2900 + w, all));
    for (const ids of weeks) expect(new Set(ids.map((id) => mission(id)!.family)).size).toBe(5);
    expect(new Set(weeks.map(String)).size).toBe(10);
    expect(new Set(WEEKLY_POOL.map((m) => m.family)).size).toBe(WEEKLY_POOL.length);
  });
});

/** Does everything a mission could ask for. */
const everything = (meta: ReturnType<typeof setup>['meta']) => () => {
  for (let i = 0; i < 200; i++) meta.onEvent('item:collected', { kind: 'stone', amount: 5 });
  for (const kind of ['wolf', 'crawler', 'guardian'] as const) for (let i = 0; i < 40; i++) meta.onEvent('creature:died', { kind });
  for (let i = 0; i < 40; i++) {
    meta.onEvent('thrill:nearMiss', { source: 'wolf' });
    meta.onEvent('thrill:nearMiss', { source: 'rockfall' });
    meta.onEvent('item:used', { kind: 'tea' });
    meta.onEvent('item:used', { kind: 'flare' });
    meta.onEvent('item:collected', { kind: 'relic', amount: 1 });
    meta.onEvent('hazard:cleared', { kind: 'crevasse', untouched: true });
    meta.onEvent('setPiece:ended', { kind: 'stampede', survived: true });
    meta.update(2);
  }
  for (let i = 1; i <= 8; i++) {
    meta.onEvent('checkpoint:reached', { index: i });
    for (let k = 0; k < 9; k++) meta.onEvent('hazard:cleared', { kind: 'crevasse', untouched: true });
  }
};
const big = { outcome: 'summit', distance: 20_000 } as const;

describe('missions in the layer', () => {
  it('advance, finish, pay once, and can be collected only when done', () => {
    const { meta, save } = setup();
    quick(meta, DAY);
    const camp = meta.camp(DAY);
    expect(camp.missions).toHaveLength(3);
    expect(meta.claim(camp.missions[0].claimId)).toBeNull();
    const report = quick(meta, DAY, big, everything(meta));
    expect(report.missions.every((m) => m.done && m.before === 0)).toBe(true);
    const before = save.data.stones;
    const got = meta.claim(report.missions[0].claimId)!;
    expect(got.stones).toBe(report.missions[0].stones);
    expect(save.data.stones).toBe(before + got.stones);
    expect(meta.claim(report.missions[0].claimId)).toBeNull();
    expect(meta.claim('daily:nonsense')).toBeNull();
    expect(meta.claim('')).toBeNull();
  });

  it('pays finished missions that were not collected when the day turns', () => {
    const { meta, save } = setup();
    quick(meta, DAY);
    const owed = quick(meta, DAY, big, everything(meta)).missions.reduce((sum, m) => sum + m.stones, 0);
    const before = save.data.stones;
    expect(meta.camp(after(1)).autoPaid).toBe(owed);
    expect(save.data.stones).toBe(before + owed);
    expect(meta.camp(after(1)).autoPaid).toBe(0);
  });

  it('allows one swap a day, and not of a finished mission', () => {
    const { meta } = setup();
    quick(meta, DAY);
    const before = meta.camp(DAY).missions.map((m) => m.id);
    expect(meta.reroll(1, DAY)).toBe(true);
    const now = meta.camp(DAY);
    expect(now.missions[1].id).not.toBe(before[1]);
    expect(now.canReroll).toBe(false);
    expect(meta.reroll(0, DAY)).toBe(false);
    expect(meta.reroll(0, after(1))).toBe(true);
    quick(meta, after(2), big, everything(meta));
    expect(meta.reroll(0, after(2))).toBe(false);
  });

  it('a clock set back gives no second list and no second payment', () => {
    const { meta, save } = setup();
    quick(meta, DAY);
    quick(meta, DAY, big, everything(meta));
    meta.claim('all');
    quick(meta, after(1));
    const second = meta.camp(after(1)).missions.map((m) => m.id);
    // Back over midnight to a day already played: that day's own list, already paid.
    const { stones } = save.data;
    expect(meta.camp(DAY).missions.every((m) => m.claimed)).toBe(true);
    expect(meta.claim('all')).toBeNull();
    expect(save.data.stones).toBe(stones);
    // Back to a day never seen: the newest list stays.
    expect(meta.camp(after(-1)).missions.map((m) => m.id)).toEqual(meta.camp(after(1)).missions.map((m) => m.id));
    expect(meta.camp(after(1)).missions.map((m) => m.id)).toEqual(second);
  });

  it('five weekly missions and a bonus for all of them', () => {
    const { meta } = setup();
    for (let i = 0; i < 3; i++) quick(meta, DAY);
    for (let i = 0; i < 4; i++) for (let k = 0; k < 3; k++) quick(meta, after(i), { ...big, daily: true }, everything(meta));
    const { weekly } = meta.camp(after(3));
    expect(weekly).toMatchObject({ done: 5, ready: true, claimed: false, daysLeft: 4 });
    expect(meta.claim(weekly!.claimId)!.stones).toBe(weekly!.stones);
    expect(meta.claim(weekly!.claimId)).toBeNull();
    expect(meta.camp(after(7)).weekly).toMatchObject({ done: 0, claimed: false });
  });
});
