import { describe, expect, it } from 'vitest';
import { I18n } from '../../src/core/i18n';
import { ACHIEVEMENTS, ACHIEVEMENT_IDS, TIER_NAMES } from '../../src/meta/achievements';
import { chestFloor, openChest } from '../../src/meta/chest';
import { COLLECTIONS, RELIC_IDS, nameRelics } from '../../src/meta/collections';
import { COSMETICS, SLOTS, WOVEN } from '../../src/meta/cosmetics';
import { DAILY_POOL, WEEKLY_POOL } from '../../src/meta/missions';
import { MAX_RANK, RANK, RANK_REWARDS, gearDiscount, rankCost, rankFor, rankTotal } from '../../src/meta/rank';
import { defaultState, repairState } from '../../src/meta/state';
import { META_KEYS, metaStrings, sayLine } from '../../src/meta/strings';
import { ACTIONS, CHEST, CHEST_TIERS, FLOW_STEPS, GRADES, MEDAL_IDS, SCORE_GROUPS } from '../../src/meta/tables';
import { createMeta } from '../../src/meta';
import { DAY, after, quick, result, setup, start } from './helpers';

describe('rank', () => {
  it('totals follow the curve, and every rank gives something', () => {
    let sum = 0;
    for (let r = 1; r < MAX_RANK; r++) {
      expect(rankTotal(r)).toBe(sum);
      expect(rankFor(sum).rank).toBe(r);
      if (r > 1) expect(rankFor(sum - 1).rank).toBe(r - 1);
      sum += rankCost(r);
    }
    expect(rankTotal(MAX_RANK)).toBe(sum);
    expect(rankFor(sum + 2 * RANK.star + 5)).toMatchObject({ rank: MAX_RANK, stars: 2, into: 5 });
    expect(RANK_REWARDS).toHaveLength(MAX_RANK - 1);
    for (const r of RANK_REWARDS) expect(r.stones + r.discount + r.cosmetics.length).toBeGreaterThan(0);
    for (const r of RANK_REWARDS.filter((x) => x.stones <= 10)) expect(r.discount + r.cosmetics.length, `rank ${r.rank}`).toBeGreaterThan(0);
    expect(gearDiscount(MAX_RANK)).toBe(10);
  });
});

describe('chest', () => {
  it('always holds its floor, and better tiers hold more', () => {
    for (const grade of GRADES) {
      for (let medals = 0; medals <= 10; medals++) {
        for (let seed = 0; seed < 40; seed++) {
          const c = openChest(grade, medals, 'route1', seed, { threads: 0, woven: 0 });
          expect(c.stones).toBeGreaterThanOrEqual(chestFloor(c.tierIndex, 'route1'));
          expect(c.stones).toBeLessThanOrEqual(Math.ceil(chestFloor(c.tierIndex, 'route1') * (1 + CHEST.luck)) + 0);
          expect(c.cards.map((x) => x.order)).toEqual(c.cards.map((_, i) => i));
          expect(c.tierIndex).toBeGreaterThanOrEqual(GRADES.indexOf(grade));
        }
      }
    }
    for (let t = 1; t < CHEST_TIERS.length; t++) expect(chestFloor(t, 'route1')).toBeGreaterThan(chestFloor(t - 1, 'route1'));
    expect(chestFloor(0, 'route5')).toBeGreaterThan(chestFloor(0, 'route1'));
  });

  it('weaves every piece in a fixed order, then pays stones', () => {
    const spool = { threads: 0, woven: 0 };
    const pieces: string[] = [];
    let stones = 0;
    for (let i = 0; i < 100; i++) {
      for (const card of openChest('A', 3, 'route1', i, spool).cards) {
        if (card.kind === 'cosmetic') pieces.push(card.cosmeticId!);
        if (card.kind === 'spoolStones') stones += card.value;
      }
    }
    expect(pieces).toEqual(WOVEN.map((c) => c.id));
    expect(stones).toBeGreaterThan(0);
  });

  it('a bad run still gives one; a run given up does not', () => {
    const { meta } = setup();
    expect(quick(meta, DAY, { distance: 70 })).toMatchObject({ grade: 'D', chest: { tier: 'cloth' } });
    expect(quick(meta, DAY, { distance: 70, outcome: 'abandoned' })).toMatchObject({ grade: null, chest: null });
    expect(quick(meta, DAY, { distance: 5 }).chest).toBeNull();
  });
});

describe('the first runs', () => {
  it('each open something, and the third brings rank 2', () => {
    const { meta } = setup();
    expect(meta.camp(DAY)).toMatchObject({ missions: [], weekly: null, opensIn: { missions: 1, wardrobe: 2, daily: 3, weekly: 3 } });
    expect(quick(meta, DAY).unlocks).toEqual(['missions']);
    expect(meta.camp(DAY).missions).toHaveLength(3);
    const second = quick(meta, DAY);
    expect(second.unlocks).toEqual(['wardrobe']);
    expect(second.cosmetics).toEqual(['jacket.marigold']);
    const third = quick(meta, DAY);
    expect(third.unlocks).toEqual(['daily', 'weekly']);
    expect(third.xp.after.rank).toBeGreaterThanOrEqual(2);
    expect(third.rankUps[0]).toMatchObject({ rank: 2, cosmetics: ['emote.wave'] });
    expect(quick(meta, DAY).unlocks).toEqual([]);
  });
});

describe('what is owned', () => {
  it('is nothing at first, what was earned later, and everything in the owner\'s test build', () => {
    const { meta } = setup();
    expect(meta.owns('emote.dance')).toBe(false);
    expect(meta.owns('emote.snowball')).toBe(false);
    quick(meta, DAY);
    quick(meta, DAY);
    expect(meta.owns('jacket.marigold')).toBe(true);
    expect(meta.owns('emote.dance')).toBe(false);
    meta.unlockWardrobe();
    for (const def of COSMETICS) expect(meta.owns(def.id), def.id).toBe(true);
    expect(meta.camp(DAY).wardrobe.every((w) => w.owned)).toBe(true);
    // Asked again it adds nothing twice.
    meta.unlockWardrobe();
    expect(meta.camp(DAY).wardrobe).toHaveLength(COSMETICS.length);
    expect(meta.equip('emote', 'emote.dance')).toBe(true);
  });
});

describe('end of a run', () => {
  it('asked twice, answers the same and pays once', () => {
    const { meta, save } = setup();
    start(meta);
    const a = meta.endRun(result(), DAY);
    const { stones } = save.data;
    expect(stones).toBe(a.stones.total);
    expect(meta.endRun(result(), DAY)).toBe(a);
    expect(save.data.stones).toBe(stones);
  });

  it('leaves a cairn at the last fall and pays for passing it', () => {
    const { meta } = setup();
    quick(meta, DAY, { distance: 40 });
    expect(meta.lastFall('route1')).toBeNull();
    quick(meta, DAY, { distance: 512.7, seed: 9 });
    expect(meta.lastFall('route1')).toEqual({ z: 512, stage: 1, seed: 9 });
    const r = quick(meta, DAY, { outcome: 'summit', distance: 1200 }, () => {
      meta.onEvent('cairn:passed', {});
      meta.onEvent('cairn:passed', {});
    });
    expect(r.stones.cairn).toBe(5);
    expect(meta.lastFall('route1')).toBeNull();
  });

  it('keeps bests per route and for the day', () => {
    const { meta } = setup();
    expect(quick(meta, DAY, { distance: 300 }).bests).toEqual([]);
    const better = quick(meta, DAY, { distance: 900, daily: true });
    expect(better.bests.map((b) => b.kind)).toEqual(['score', 'distance']);
    expect(quick(meta, DAY, { distance: 950, daily: true }).bests.map((b) => b.kind)).toContain('dailyScore');
    expect(meta.camp(DAY).dailyBest!.distance).toBe(950);
    expect(meta.camp(after(1)).dailyBest).toBeNull();
    expect(meta.camp(DAY).bests.route1).toMatchObject({ distance: 950, stage: 1, time: 0 });
  });

  it('says only true things about what was near', () => {
    const { meta } = setup();
    quick(meta, DAY, { distance: 1000 });
    const r = quick(meta, DAY, { distance: 900 });
    const line = r.nearMisses.find((l) => l.key === 'meta.near.best')!;
    expect(line.params!.n).toBe(meta.camp(DAY).bests.route1!.score - r.score);
    const grade = quick(meta, DAY, { distance: 2400 });
    expect(grade.nearMisses[0]).toEqual({ key: 'meta.near.grade', params: { n: grade.nextGradeAt! - grade.score, grade: 'C' } });
    expect(quick(meta, DAY, { distance: 1e6 }).nearMisses[0].key).toBe('meta.near.passForS');
  });

  it('works without any start event', () => {
    const { meta } = setup();
    expect(meta.endRun(result({ distance: 500 }), DAY).score).toBe(500);
  });
});

describe('collections, achievements and the wardrobe', () => {
  it('every relic is new until the set is complete, then it is traded', () => {
    const { meta, state } = setup();
    const found: string[] = [];
    for (let i = 0; i < 3; i++) found.push(...quick(meta, DAY, { relics: 1, seed: i }).relics.found);
    expect(new Set(found).size).toBe(3);
    expect(state().relics.sort()).toEqual([...found].sort());
    const r = quick(meta, DAY, { relics: 2 });
    expect(r.relics).toEqual({ found: [], spare: 2 });
    expect(r.stones.relics).toBe(10);
    expect(meta.perks().flowGrace).toBe(1);
    expect(nameRelics('route2', 2, 5, [])).toEqual(nameRelics('route2', 2, 5, []));
  });

  it('reports a set in the run that completes it', () => {
    const { meta, save } = setup({ data: { journal: ['r1p1', 'r1p2'] } });
    expect(quick(meta, DAY).collectionsDone).toEqual([]);
    const r = quick(meta, DAY, {}, () => save.data.journal.push('r1p3'));
    expect(r.collectionsDone.map((c) => c.id)).toEqual(['chapter1']);
    expect(quick(meta, DAY).collectionsDone).toEqual([]);
    expect(meta.perks().maxStamina).toBe(5);
  });

  it('has 42 achievements over six categories, each with a rising bar', () => {
    expect(ACHIEVEMENT_IDS).toHaveLength(42);
    expect(new Set(ACHIEVEMENTS.map((a) => a.category)).size).toBe(6);
    for (const a of ACHIEVEMENTS) expect(a.tiers[0] < a.tiers[1] && a.tiers[1] < a.tiers[2]).toBe(true);
    const pages = ACHIEVEMENTS.find((a) => a.id === 'pages')!;
    expect(pages.tiers[2]).toBe(COLLECTIONS.filter((c) => c.kind === 'chapter').flatMap((c) => c.items).length);
    expect(ACHIEVEMENTS.find((a) => a.id === 'relics')!.tiers[2]).toBe(RELIC_IDS.length);
  });

  it('reaches, shows and pays an achievement once', () => {
    const { meta } = setup();
    const r = quick(meta, DAY, {}, () => {
      for (let i = 0; i < 30; i++) meta.onEvent('creature:died', { kind: 'crawler' });
    });
    expect(r.achievements.map((a) => a.claimId)).toContain('achievement:kills.1');
    expect(quick(meta, DAY).achievements).toEqual([]);
    expect(meta.camp(DAY).waiting).toBeGreaterThan(0);
    expect(meta.claim('achievement:kills.2')).toBeNull();
    expect(meta.claim('achievement:kills.1')!.stones).toBe(15);
    expect(meta.claim('achievement:kills.1')).toBeNull();
  });

  it('wears only what is owned, in its own slot', () => {
    const { meta } = setup();
    expect(meta.equip('jacket', 'jacket.marigold')).toBe(false);
    quick(meta, DAY);
    quick(meta, DAY);
    expect(meta.equip('hat', 'jacket.marigold')).toBe(false);
    expect(meta.equip('jacket', 'jacket.marigold')).toBe(true);
    expect(meta.camp(DAY).equipped).toEqual({ jacket: 'jacket.marigold' });
    expect(meta.equip('jacket', null)).toBe(true);
    expect(meta.camp(DAY).equipped).toEqual({});
  });
});

describe('the save slot', () => {
  it('survives a round trip through JSON', () => {
    const { meta, save, state } = setup();
    for (let d = 0; d < 9; d++) quick(meta, after(d), { relics: 1, seed: d });
    meta.equip('jacket', 'jacket.marigold');
    const text = JSON.parse(JSON.stringify(state()));
    expect(repairState(text)).toEqual(state());
    const second = setup({ slot: text, data: { stones: save.data.stones }, day: after(8) });
    expect(second.meta.camp(after(8))).toEqual(meta.camp(after(8)));
  });

  it('lifts a slot without a version', () => {
    const { version: _, ...old } = { ...defaultState(), xp: 1234 };
    expect(repairState(old)).toEqual({ ...defaultState(), xp: 1234 });
  });

  it('gives players from before this layer credit for what they did', () => {
    const { meta } = setup({
      data: {
        relics: 4, summitedRoutes: ['route1'],
        stats: { runs: 12, summits: 2, deaths: 9, kills: 60, totalDistance: 9000, playSeconds: 1, bestScore: {}, summitsByRoute: {} },
      },
    });
    const camp = meta.camp(DAY);
    expect(camp.features).toEqual({ missions: true, wardrobe: true, daily: true, weekly: true });
    expect(camp.collections[0].complete).toBe(true);
    expect(camp.collections[1].owned).toBe(1);
    expect(camp.rank.rank).toBeGreaterThan(1);
    expect(camp.achievements.filter((a) => a.done).length).toBeGreaterThanOrEqual(3);
  });

  const broken: [string, unknown][] = [
    ['null', null], ['text', 'hello'], ['list', [1, 2]], ['number', 7], ['empty', {}],
    ['wrong types', { version: 'x', xp: 'lots', runs: -5, life: [], days: {}, weeks: 'no', streak: 3, relics: 'all', cosmetics: { a: 1 }, equipped: [], bests: 1, cairns: null, dailyBest: [] }],
    ['wild numbers', { version: 1, xp: 1e300, runs: Number.POSITIVE_INFINITY, threads: 1e9, woven: 99, life: { kills: Number.NaN, stones: -4 }, streak: { count: 1e99, rest: 50, last: -8.5, paid: [1.5, 'x', 5] } }],
    ['hand-edited', {
      version: 99, runs: 5, relics: ['yakBell', 'yakBell', 'crown'], cosmetics: ['jacket.gold', 'hat.sky', 'hat.sky', '__proto__'], equipped: { jacket: 'hat.sky', hat: 'hat.sky', cape: 'x' },
      achievements: ['kills.9', 'kills.1'], days: [{ day: 5, slots: [{ id: 'easy.stones', progress: 1e9 }] }, { day: 6, slots: [{ id: 'constructor' }, null, 3] }, null], weeks: [{ week: 1, slots: [] }],
      cairns: { route1: { z: 'far' }, route9: { z: 5 } }, bests: { route1: { score: 'x', time: -1, distance: null, stage: 1e9 } },
    }],
  ];
  for (const [name, slot] of broken) {
    it(`loads safely when it is ${name}`, () => {
      const { meta, save, state } = setup({ slot });
      expect(state().version).toBe(1);
      for (const day of [DAY, after(1)]) {
        expect(Number.isFinite(quick(meta, day, { relics: 1 }).score)).toBe(true);
        expect(meta.camp(day).rank.rank).toBeGreaterThanOrEqual(1);
      }
      meta.claim('all');
      expect(Number.isFinite(save.data.stones)).toBe(true);
      expect(JSON.stringify(state())).not.toContain('null,null');
      expect(repairState(JSON.parse(JSON.stringify(state())))).toEqual(state());
    });
  }

  it('keeps only real, owned, matching pieces from a hand-edited slot', () => {
    const s = repairState(broken[7][1]);
    expect(s.relics).toEqual(['yakBell']);
    expect(s.cosmetics).toEqual(['hat.sky']);
    expect(s.equipped).toEqual({ hat: 'hat.sky' });
    expect(s.achievements).toEqual(['kills.1']);
    expect(s.days).toEqual([]);
  });

  it('starts over when the save is reset', () => {
    const { meta, save, state } = setup();
    for (let i = 0; i < 3; i++) quick(meta, DAY);
    save.reset();
    expect(meta.camp(DAY)).toMatchObject({ missions: [], rank: { rank: 1 } });
    expect(quick(meta, DAY).unlocks).toEqual(['missions']);
    expect(state().runs).toBe(1);
  });

  it('two layers fed the same give the same', () => {
    const runs = () => {
      const { meta, state } = setup();
      const reports = Array.from({ length: 12 }, (_, d) => quick(meta, after(d), { seed: d, relics: d % 2 }, () => meta.onEvent('creature:died', { kind: 'bear' })));
      return JSON.stringify([reports, state(), meta.camp(after(12))]);
    };
    expect(runs()).toBe(runs());
  });
});

describe('texts', () => {
  const needed = [
    ...FLOW_STEPS.map((s) => s.nameKey),
    ...Object.values(ACTIONS).map((a) => a.key),
    ...SCORE_GROUPS.map((g) => `meta.group.${g}`),
    ...MEDAL_IDS.flatMap((m) => [`meta.medal.${m}`, `meta.medal.${m}.text`]),
    ...CHEST_TIERS.map((t) => `meta.chest.${t}`),
    ...['stones', 'luck', 'thread', 'cosmetic', 'spoolStones'].map((k) => `meta.chest.${k}`),
    ...['score', 'time', 'distance', 'dailyScore'].map((k) => `meta.best.${k}`),
    ...['started', 'extended', 'rested', 'halved'].map((k) => `meta.streak.${k}`),
    ...['missions', 'wardrobe', 'daily', 'weekly'].map((k) => `meta.unlock.${k}`),
    ...[...DAILY_POOL, ...WEEKLY_POOL].map((m) => `meta.mission.${m.fact}${m.mode === 'single' ? '.once' : ''}`),
    ...ACHIEVEMENTS.flatMap((a) => [`meta.ach.${a.id}`, `meta.ach.${a.id}.text`, `meta.ach.cat.${a.category}`]),
    ...TIER_NAMES.map((t) => `meta.ach.${t}`),
    ...COLLECTIONS.flatMap((c) => [`meta.set.${c.id}`, `meta.perk.${c.perk}`]),
    ...RELIC_IDS.map((r) => `meta.relic.${r}`),
    ...SLOTS.map((s) => `meta.wardrobe.slot.${s}`),
    ...COSMETICS.flatMap((c) => [`meta.cos.${c.id}`, `meta.from.${c.from.by}`]),
  ];
  it('exist for everything that can be shown', () => {
    for (const key of needed) expect(META_KEYS, key).toContain(key);
  });
  it('come in both languages with the same parameters', () => {
    const params = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
    const latin = new Set(['meta.multiplier', 'meta.progress']);
    for (const key of META_KEYS) {
      expect(params(metaStrings.hi[key]), key).toEqual(params(metaStrings.en[key]));
      if (!latin.has(key)) expect(metaStrings.hi[key], key).toMatch(/[\u0900-\u097f]/);
    }
  });
  it('fill in numbers and texts inside texts', () => {
    const i18n = new I18n();
    i18n.register('en', metaStrings.en);
    i18n.register('hi', metaStrings.hi);
    const line = {
      key: 'meta.near.mission', params: { done: 9, n: 12, mission: { key: 'meta.mission.kills', params: { n: 12 } } },
    };
    const say = (key: string, params?: Record<string, string | number>) => i18n.t(key, params);
    expect(sayLine(line, say)).toBe('Creatures to beat: 12 (9 of 12 done)');
    i18n.language = 'hi';
    expect(sayLine(line, say)).toBe('12 जीवों को हराएँ (12 में से 9 हुआ)');
  });
});

it('createMeta needs nothing but a save and a date', () => {
  expect(typeof document).toBe('undefined');
  expect(createMeta.length).toBe(2);
});
