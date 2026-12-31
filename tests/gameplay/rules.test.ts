import { describe, expect, it } from 'vitest';
import { ROUTES, STAGE_LENGTH } from '../../src/core/constants';
import { defaultSave } from '../../src/core/save';
import type { RunStatus, Vitals } from '../../src/core/types';
import { HAZARD_DAMAGE_MAX, HAZARD_KINDS, hazardDamage } from '../../src/gameplay/balance';
import { CALM_OPENING, clearOfWorld, planLayout, settle, stageBudget, type HazardPlacement } from '../../src/gameplay/layout';
import { buildRunPlan, dailySeed } from '../../src/gameplay/plan';
import { bankRun, computeScore, computeStones } from '../../src/gameplay/scoring';
import { dueForSpawn } from '../../src/gameplay/spawner';
import { STRING_TABLES } from '../../src/gameplay/strings';
import { UPGRADES, upgradeCost, upgradeEffects } from '../../src/gameplay/upgrades';
import { fallDamage, resolveDamage, spendStamina, stepStamina, warmthLoss } from '../../src/gameplay/vitals';
import { flatWorld } from './fakes';

const vitals = (over: Partial<Vitals> = {}): Vitals => ({
  health: 100, maxHealth: 100, warmth: 100, maxWarmth: 100, stamina: 100, maxStamina: 100, ...over,
});

describe('run plan', () => {
  it('is deterministic and well formed on every route', () => {
    for (const route of ROUTES) {
      for (let seed = 1; seed < 40; seed++) {
        const plan = buildRunPlan(route.id, seed, false);
        expect(plan).toEqual(buildRunPlan(route.id, seed, false));
        expect(plan.stages.map((s) => s.biome)).toEqual(route.biomes);
        expect(plan.length).toBe(route.biomes.length * STAGE_LENGTH);
        plan.stages.forEach((s, i) => {
          expect(s.zEnd - s.zStart).toBe(STAGE_LENGTH);
          expect(s.difficulty).toBeLessThanOrEqual(1);
          if (i > 0) {
            expect(s.difficulty).toBeGreaterThan(plan.stages[i - 1].difficulty);
            expect(s.timeOfDay).toBeGreaterThan(plan.stages[i - 1].timeOfDay);
          }
        });
        expect(plan.stages[0].timeOfDay).toBeLessThan(10);
        if (route.id === 'route1') expect(plan.stages.some((s) => s.weather === 'blizzard')).toBe(false);
      }
    }
  });

  it('brings more blizzards to the hard glaciers', () => {
    const blizzards = (id: 'route2' | 'route5') => {
      let n = 0;
      for (let seed = 0; seed < 300; seed++) n += buildRunPlan(id, seed, false).stages.at(-1)!.weather === 'blizzard' ? 1 : 0;
      return n;
    };
    expect(blizzards('route5')).toBeGreaterThan(blizzards('route2') * 2);
  });

  it('shares the daily seed for the day', () => {
    expect(dailySeed('2026-01-02')).toBe(dailySeed('2026-01-02'));
    expect(dailySeed('2026-01-02')).not.toBe(dailySeed('2026-01-03'));
  });
});

describe('damage rules', () => {
  const base = { hasRun: true, down: false, god: false, invulnerable: false, now: 5, mercyUntil: 0, shieldUntil: 0, armour: 0 };
  it('ignores hits when it should', () => {
    expect(resolveDamage(10, 'wolf', base)).toBe(10);
    for (const over of [{ hasRun: false }, { down: true }, { god: true }, { invulnerable: true }, { mercyUntil: 6 }, { shieldUntil: 6 }]) {
      expect(resolveDamage(10, 'wolf', { ...base, ...over })).toBe(0);
    }
    expect(resolveDamage(NaN, 'wolf', base)).toBe(0);
    expect(resolveDamage(-4, 'wolf', base)).toBe(0);
  });
  it('lets armour help against creatures and obstacles but not cold or falls', () => {
    expect(resolveDamage(10, 'wolf', { ...base, armour: 0.1 })).toBeCloseTo(9);
    expect(resolveDamage(10, 'rockfall', { ...base, armour: 0.1 })).toBeCloseTo(9);
    expect(resolveDamage(10, 'cold', { ...base, armour: 0.1, mercyUntil: 9 })).toBe(10);
    expect(resolveDamage(10, 'fall', { ...base, armour: 0.1 })).toBe(10);
  });
  it('keeps obstacle damage in its band', () => {
    for (const kind of HAZARD_KINDS) {
      expect(hazardDamage(kind, 0.15)).toBeGreaterThanOrEqual(7);
      expect(hazardDamage(kind, 1)).toBeLessThanOrEqual(HAZARD_DAMAGE_MAX);
      expect(hazardDamage(kind, 1)).toBeGreaterThan(hazardDamage(kind, 0));
    }
  });
  it('only hurts on hard landings', () => {
    expect(fallDamage(8)).toBe(0);
    expect(fallDamage(13)).toBe(0);
    expect(fallDamage(20)).toBeGreaterThan(20);
    expect(fallDamage(40)).toBeGreaterThan(100);
  });
});

describe('stamina', () => {
  it('drains when sprinting, waits, then returns, slower when cold', () => {
    const v = vitals();
    const s = { delay: 0 };
    for (let i = 0; i < 60; i++) stepStamina(v, s, 'sprint', 1, 1 / 30);
    expect(v.stamina).toBeCloseTo(80, 0);
    const low = v.stamina;
    stepStamina(v, s, 'walk', 1, 0.5);
    expect(v.stamina).toBe(low);
    stepStamina(v, s, 'walk', 1, 0.4);
    stepStamina(v, s, 'walk', 1, 1);
    expect(v.stamina).toBeCloseTo(low + 14, 0);
    const cold = vitals({ stamina: 0, warmth: 10 });
    stepStamina(cold, { delay: 0 }, 'walk', 1, 1);
    expect(cold.stamina).toBeCloseTo(7);
  });
  it('stops at exactly zero', () => {
    const v = vitals({ stamina: 5 });
    spendStamina(v, { delay: 0 }, 18);
    expect(v.stamina).toBe(0);
  });
});

describe('warmth', () => {
  const clear = { kind: 'clear' as const, intensity: 0.2, temperature: 3, wind: { x: 1, z: 1 } };
  const blizzard = { kind: 'blizzard' as const, intensity: 1, temperature: -20, wind: { x: 7, z: 4 } };
  const c = { weather: clear, waterDepth: 0, lantern: false, state: 'walk' as const, coldLoss: 1 };
  it('barely threatens in clear weather and demands action in a blizzard', () => {
    expect(warmthLoss(c) * 120).toBeLessThan(20);
    expect(100 / warmthLoss({ ...c, weather: blizzard })).toBeLessThan(90);
    expect(100 / warmthLoss({ ...c, weather: blizzard })).toBeGreaterThan(50);
  });
  it('moves the right way with every factor', () => {
    const loss = warmthLoss(c);
    expect(warmthLoss({ ...c, waterDepth: 0.8 })).toBeGreaterThan(loss);
    expect(warmthLoss({ ...c, lantern: true })).toBeLessThan(loss);
    expect(warmthLoss({ ...c, state: 'idle' })).toBeGreaterThan(loss);
    expect(warmthLoss({ ...c, coldLoss: 0.65 })).toBeCloseTo(loss * 0.65);
    expect(warmthLoss({ ...c, weather: { ...clear, temperature: 30, wind: { x: 0, z: 0 } } })).toBe(0);
  });
});

describe('upgrades', () => {
  it('has nine with rising costs and first levels between 80 and 150', () => {
    expect(UPGRADES).toHaveLength(9);
    for (const def of UPGRADES) {
      expect(def.baseCost).toBeGreaterThanOrEqual(80);
      expect(def.baseCost).toBeLessThanOrEqual(150);
      for (let l = 1; l < def.maxLevel; l++) expect(upgradeCost(def, l)!).toBeGreaterThan(upgradeCost(def, l - 1)!);
      expect(upgradeCost(def, def.maxLevel)).toBeNull();
    }
  });
  it('improves what it says', () => {
    const none = upgradeEffects({});
    const all = upgradeEffects(Object.fromEntries(UPGRADES.map((u) => [u.id, 99])));
    expect(none).toMatchObject({ coldLoss: 1, armour: 0, bonusHealth: 0, axeDamage: 1, stoneBonus: 1 });
    expect(all.coldLoss).toBeCloseTo(0.55);
    expect(all.armour).toBeCloseTo(0.15);
    for (const key of ['bonusHealth', 'bonusStamina', 'axeDamage', 'flares', 'teas', 'oil', 'magnet', 'stoneBonus', 'teaCap', 'flareCap', 'oilCap'] as const) {
      expect(all[key]).toBeGreaterThan(none[key]);
    }
    expect(upgradeEffects({ vitality: -3, sharpAxe: NaN })).toEqual(none);
  });
});

describe('score and banking', () => {
  const run = (over: Partial<RunStatus> = {}): RunStatus => ({
    plan: buildRunPlan('route1', 7, false), characterId: 'tara', stageIndex: 1, elapsed: 200, distance: 600, stones: 40, relics: 1,
    kills: 3, journalPages: ['j1'], revivesUsed: 0, tools: { flare: 0, tea: 0, lantern: 0, rope: 0 }, lanternOn: false, down: true, ...over,
  });
  const opts = { cause: 'wolf' as const, stoneBonus: 1, dayKey: '2026-01-01' };

  it('banks a death', () => {
    const data = { ...defaultSave(), stones: 10 };
    const result = bankRun(data, run(), 'died', opts);
    expect(result.stones).toBe(60);
    expect(data.stones).toBe(70);
    expect(data).toMatchObject({ relics: 1, journal: ['j1'], stats: { runs: 1, deaths: 1, kills: 3 } });
    expect(result).toMatchObject({ cause: 'wolf', isBest: true, progress: 0.5, newUnlocks: [] });
    expect(bankRun(data, run({ distance: 100 }), 'died', opts).isBest).toBe(false);
    expect(data.stats.bestScore.route1).toBe(result.score);
  });

  it('unlocks the next route on the first summit only', () => {
    const data = defaultSave();
    expect(bankRun(data, run({ distance: 1200 }), 'summit', opts).newUnlocks).toEqual(['route.route2.name']);
    expect(bankRun(data, run({ distance: 1200 }), 'summit', opts).newUnlocks).toEqual([]);
    expect(data.summitedRoutes).toEqual(['route1']);
    expect(data.stats.summitsByRoute.route1).toBe(2);
  });

  it('rewards summits, pace and no revive', () => {
    const top = run({ distance: 1200 });
    expect(computeScore(top, 'summit')).toBeGreaterThan(computeScore(top, 'died') + 500);
    expect(computeScore({ ...top, elapsed: 300 }, 'summit')).toBeLessThan(computeScore(top, 'summit'));
    expect(computeScore({ ...top, revivesUsed: 1 }, 'summit')).toBe(computeScore(top, 'summit') - 200);
  });

  it('pays only what was found when a run is abandoned, and never less than zero', () => {
    expect(computeStones(run(), 'abandoned', 1)).toBe(40);
    expect(computeStones(run({ stones: 0, distance: -5 }), 'died', 1)).toBe(0);
    const data = defaultSave();
    expect(bankRun(data, run(), 'abandoned', opts).isBest).toBe(false);
    expect(data.stats.deaths).toBe(0);
  });

  it('keeps the daily best for the day', () => {
    const data = defaultSave();
    const daily = run({ plan: buildRunPlan('route1', 7, true) });
    const best = bankRun(data, daily, 'died', opts).score;
    bankRun(data, { ...daily, distance: 50 }, 'died', opts);
    expect(data.daily).toEqual({ dayKey: '2026-01-01', bestScore: best });
    const next = bankRun(data, { ...daily, distance: 50 }, 'died', { ...opts, dayKey: '2026-01-02' });
    expect(data.daily).toEqual({ dayKey: '2026-01-02', bestScore: next.score });
  });
});

describe('director', () => {
  for (const points of [false, true]) {
    it(`is deterministic, calm at first and denser with difficulty (${points ? 'with' : 'without'} spawn points)`, () => {
      const world = flatWorld({ points });
      for (const route of ROUTES) {
        for (let seed = 1; seed < 25; seed++) {
          const plan = buildRunPlan(route.id, seed, false);
          const layout = planLayout(plan, world, { hasJournalPage: true });
          expect(layout).toEqual(planLayout(plan, world, { hasJournalPage: true }));
          for (const h of layout.hazards) expect(h.z - h.size).toBeGreaterThan(CALM_OPENING - 12);
          for (const e of layout.encounters) expect(e.z).toBeGreaterThanOrEqual(CALM_OPENING);
          expect(layout.encounters.filter((e) => e.boss)).toHaveLength(1);
          expect(layout.encounters.at(-1)).toMatchObject({ boss: true, kind: 'yeti' });
          expect(layout.items.filter((i) => i.kind === 'journalPage')).toHaveLength(1);
          expect(layout.items.filter((i) => i.kind === 'rope').length).toBeGreaterThan(0);
          for (const item of layout.items) expect(Number.isFinite(item.x + item.z)).toBe(true);
          for (const stage of plan.stages) {
            const encounters = layout.encounters.filter((e) => e.stageIndex === stage.index && !e.boss);
            // A set piece takes the place of what would have stood on its stretch of trail.
            const pieces = layout.setPieces.filter((p) => p.stageIndex === stage.index).length;
            const budget = stageBudget(stage.difficulty).encounters;
            expect(encounters.length).toBeLessThanOrEqual(budget);
            expect(encounters.length).toBeGreaterThanOrEqual(Math.max(1, budget - pieces * 2));
            const hazards = layout.hazards.filter((h) => h.stageIndex === stage.index);
            expect(hazards.length).toBeGreaterThanOrEqual(pieces ? 1 : 2);
            for (let i = 1; i < encounters.length; i++) expect(encounters[i].z - encounters[i - 1].z).toBeGreaterThan(24);
          }
        }
      }
    });
  }

  it('matches the intended budgets', () => {
    expect(stageBudget(0.15)).toEqual({ hazards: 4, encounters: 2 });
    const top = stageBudget(1);
    expect(top.hazards).toBe(8);
    expect(top.encounters).toBe(6);
  });

  it('always leaves a way round a crevasse', () => {
    const world = flatWorld();
    for (let seed = 1; seed < 60; seed++) {
      for (const h of planLayout(buildRunPlan('route4', seed, false), world, { hasJournalPage: false }).hazards) {
        if (h.kind !== 'crevasse') continue;
        const near = Math.abs(h.x - world.pathCenterX(h.z)) - h.size;
        expect(near).toBeGreaterThan(-3);
      }
    }
  });

  it('marks fords only where there is water', () => {
    const dry = planLayout(buildRunPlan('route1', 3, false), flatWorld(), { hasJournalPage: false });
    expect(dry.hazards.some((h) => h.kind === 'riverCurrent')).toBe(false);
    let wet = 0;
    const river = flatWorld({ water: (_x, z) => (Math.abs((z % 60) - 30) < 6 ? 0.7 : 0) });
    for (let seed = 1; seed < 12; seed++) wet += planLayout(buildRunPlan('route1', seed, false), river, { hasJournalPage: false }).hazards.filter((h) => h.kind === 'riverCurrent').length;
    expect(wet).toBeGreaterThan(3);
  });

  it('releases waves near the hero and holds them back in a crowd', () => {
    expect(dueForSpawn(200, 100, 0, false)).toBe(false);
    expect(dueForSpawn(180, 100, 0, false)).toBe(true);
    expect(dueForSpawn(180, 100, 12, false)).toBe(false);
    expect(dueForSpawn(140, 100, 12, false)).toBe(true);
  });
});

describe('strings', () => {
  it('has the same keys in both languages', () => {
    expect(Object.keys(STRING_TABLES.hi).sort()).toEqual(Object.keys(STRING_TABLES.en).sort());
    for (const def of UPGRADES) expect(STRING_TABLES.en[`upgrade.${def.id}.desc`]).toBeTruthy();
    for (const kind of HAZARD_KINDS) expect(STRING_TABLES.en[`hazard.${kind}.name`]).toBeTruthy();
  });
});

describe('fitting obstacles and creatures to the world', () => {
  const crack = (z: number, over: Partial<HazardPlacement> = {}): HazardPlacement => ({
    kind: 'crevasse', stageIndex: 0, difficulty: 0, x: 0, z, heading: 0, size: 2, side: 1, hidden: false, onFeature: false, seed: 1, ...over,
  });

  it('keeps obstacles off campfires, gates, bridges and water', () => {
    const world = {
      ...flatWorld(),
      features: [
        { kind: 'campfire' as const, position: { x: 3, y: 0, z: 100 }, radius: 3.2, stageIndex: 0 },
        { kind: 'gate' as const, position: { x: 0, y: 0, z: 200 }, radius: 4, stageIndex: 0 },
        { kind: 'bridge' as const, position: { x: 0, y: 0, z: 300 }, radius: 8, stageIndex: 0, heading: 0 },
      ],
      waterDepthAt: (_x: number, z: number) => (z > 390 && z < 410 ? 0.6 : 0),
    };
    for (const z of [100, 200, 300, 400]) expect(clearOfWorld(world, crack(z))).toBe(false);
    expect(clearOfWorld(world, crack(150))).toBe(true);
    expect(clearOfWorld(world, crack(300, { onFeature: true }))).toBe(true);
  });

  it('moves a creature out of a tree and out of deep water', () => {
    const base = flatWorld();
    const world = {
      ...base,
      waterDepthAt: (x: number) => (x > 14 ? 2 : 0),
      resolveCollision: (p: { x: number; z: number }, r: number) => {
        const d = Math.hypot(p.x - 5, p.z - 50);
        if (d >= 1 + r) return false;
        p.x = 5 + (d > 0 ? (p.x - 5) / d : 1) * (1 + r);
        p.z = 50 + (d > 0 ? (p.z - 50) / d : 0) * (1 + r);
        return true;
      },
    };
    const tree = settle(world, 5, 50, 0.6);
    expect(Math.hypot(tree.x - 5, tree.z - 50)).toBeGreaterThanOrEqual(1.59);
    expect(settle(world, 20, 80, 0.6).x).toBeLessThanOrEqual(14);
  });
});
