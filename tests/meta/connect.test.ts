/** The layer joined to the real gameplay module: perks, the cairn, prices, dates and old saves. */
import { describe, expect, it } from 'vitest';
import { SaveStore, migrateSave } from '../../src/core/save';
import type { GameEvents } from '../../src/core/types';
import { UPGRADES, upgradeCost, upgradeEffects } from '../../src/gameplay/upgrades';
import { connectProgress, type Progress } from '../../src/meta/connect';
import { rankTotal } from '../../src/meta/rank';
import { harness } from '../gameplay/fakes';

/** The gameplay harness with the layer joined, and the events it does not log by itself. */
function joined(prepare: (h: ReturnType<typeof harness>) => void = () => {}) {
  const h = harness();
  prepare(h);
  let date = new Date(2026, 5, 10, 12);
  const progress = connectProgress(h.ctx, () => date);
  (h.ctx as { progress?: Progress }).progress = progress;
  const seen: (keyof GameEvents)[] = [];
  h.ctx.events.on('cairn:passed', () => seen.push('cairn:passed'));
  return { ...h, progress, seen, on: (d: Date) => (date = d) };
}
type Modules = Record<string, unknown>;

describe('the layer in the game', () => {
  it('has the report ready when the run ends, and none while one is on', () => {
    const h = joined();
    expect(h.progress.report).toBeNull();
    h.start();
    h.player.position.z = 300;
    h.step(0.2);
    h.gameplay.finalizeRun('died');
    expect(h.progress.report?.score).toBeGreaterThanOrEqual(300);
    expect(h.progress.camp(h.progress.today()).rank.into).toBe(h.progress.report!.score);
    h.start();
    expect(h.progress.report).toBeNull();
  });

  it('pays what it reports into the save once', () => {
    const h = joined();
    h.start();
    h.player.position.z = 300;
    h.step(0.2);
    const result = h.gameplay.finalizeRun('died');
    expect(h.ctx.save.data.stones).toBe(result.stones + h.progress.report!.stones.total);
    expect(h.progress.report!.stones.total).toBeGreaterThan(0);
  });

  it('counts only the own kills in a shared run, and every kill alone', () => {
    const h = joined();
    const died = (by?: number) => h.ctx.events.emit('creature:died', { kind: 'wolf', position: h.player.position, ...(by === undefined ? null : { by }) });
    const points = () => h.progress.hud.score;
    h.start();
    died();
    const alone = points();
    expect(alone).toBeGreaterThan(0);
    const ctx = h.ctx as unknown as { coop: { self: number } | null };
    ctx.coop = { self: 1 };
    died(0);
    died();
    expect(points()).toBe(alone);
    died(1);
    expect(points()).toBeGreaterThan(alone);
    ctx.coop = null;
  });

  it('starts flow again when down in a shared run, and the run goes on', () => {
    const h = joined();
    h.start();
    for (let i = 0; i < 12; i++) h.ctx.events.emit('creature:died', { kind: 'wolf', position: h.player.position });
    expect(h.progress.hud.multiplier).toBeGreaterThan(1);
    h.ctx.events.emit('player:downed', { cause: 'wolf' });
    h.progress.update(0.1);
    expect(h.progress.hud.multiplier).toBe(1);
    expect(h.progress.report).toBeNull();
    expect(h.progress.hud.active).toBe(true);
    h.ctx.events.emit('run:revived', {});
    const before = h.progress.hud.score;
    h.ctx.events.emit('creature:died', { kind: 'wolf', position: h.player.position });
    expect(h.progress.hud.score).toBeGreaterThan(before);
  });

  it('says once that the cairn of the last fall was passed', () => {
    const h = joined();
    h.start();
    h.player.position.z = 200;
    h.step(0.2);
    h.gameplay.finalizeRun('died');
    expect(h.progress.lastFall('route1')?.z).toBe(200);
    expect(h.seen).toEqual([]);
    h.player.position.z = 6;
    h.start();
    h.step(0.2);
    expect(h.seen).toEqual([]);
    h.player.position.z = 205;
    h.step(0.5);
    h.player.position.z = 190;
    h.step(0.2);
    h.player.position.z = 230;
    h.step(0.2);
    expect(h.seen).toEqual(['cairn:passed']);
    h.gameplay.finalizeRun('summit');
    expect(h.progress.report!.stones.cairn).toBeGreaterThan(0);
    expect(h.progress.lastFall('route1')).toBeNull();
  });

  it('applies the perks of finished collections at the start of a run', () => {
    const plain = joined();
    plain.start();
    const before = { health: plain.ctx.vitals.maxHealth, stamina: plain.ctx.vitals.maxStamina, ...plain.gameplay.run!.tools };
    const rich = joined();
    const real = rich.progress.perks();
    (rich.ctx as { progress?: Progress }).progress = {
      ...rich.progress,
      perks: () => ({ ...real, maxHealth: 5, maxStamina: 8, startFlare: 1, startTea: 1, stoneBonus: 50, healing: 50 }),
    } as Progress;
    rich.start();
    expect(rich.ctx.vitals.maxHealth).toBe(before.health + 5);
    expect(rich.ctx.vitals.maxStamina).toBe(before.stamina + 8);
    expect(rich.gameplay.run!.tools.flare).toBe(before.flare + 1);
    expect(rich.gameplay.run!.tools.tea).toBe(before.tea + 1);
    rich.ctx.vitals.health = 10;
    rich.gameplay.healPlayer(20);
    expect(rich.ctx.vitals.health).toBeCloseTo(40);
    // The shared tables are untouched: the next run starts from the plain numbers.
    expect(upgradeEffects({}).flares).toBe(before.flare);
  });

  it('takes the rank discount off the gear, shows the old price and charges the new one', () => {
    const h = joined((x) => {
      (x.ctx.save.data.modules as Modules).meta = { version: 1, xp: rankTotal(25), runs: 40 };
      x.ctx.save.data.stones = 5000;
    });
    const coat = UPGRADES[0];
    const full = upgradeCost(coat, 1)!;
    h.ctx.save.data.upgrades[coat.id] = 1;
    const view = h.gameplay.meta.listUpgrades()[0];
    expect(h.progress.perks().gearDiscount).toBe(10);
    expect(view.fullCost).toBe(full);
    expect(view.cost).toBe(Math.round((full * 0.9) / 5) * 5);
    const stones = h.ctx.save.data.stones;
    expect(h.gameplay.meta.buyUpgrade(coat.id)).toBe(true);
    expect(h.ctx.save.data.stones).toBe(stones - view.cost!);
  });

  it('follows the device date for missions', () => {
    const h = joined((x) => ((x.ctx.save.data.modules as Modules).meta = { version: 1, runs: 5 }));
    const ids = () => h.progress.camp(h.progress.today()).missions.map((m) => m.id).join();
    const first = ids();
    expect(h.progress.reroll(0, h.progress.today())).toBe(true);
    expect(ids()).not.toBe(first);
    expect(h.progress.camp(h.progress.today()).canReroll).toBe(false);
    h.on(new Date(2026, 5, 11, 0, 5));
    expect(h.progress.camp(h.progress.today()).canReroll).toBe(true);
  });
});

describe('old saves', () => {
  it('loads a save from before the layer and credits what was done', () => {
    const old = migrateSave({
      version: 1, stones: 321, relics: 2, upgrades: { warmCoat: 2 }, unlockedCharacters: ['tara', 'dorje'], summitedRoutes: ['route1'],
      stats: { runs: 12, summits: 2, kills: 30, totalDistance: 9000, bestScore: { route1: 800 }, summitsByRoute: { route1: 2 }, playSeconds: 100 },
    });
    const store = new SaveStore(null);
    Object.assign(store.data, old);
    const h = joined((x) => Object.assign(x.ctx.save.data, old));
    const camp = h.progress.camp(h.progress.today());
    expect(h.ctx.save.data.stones).toBe(321);
    expect(h.ctx.save.data.unlockedCharacters).toContain('dorje');
    expect(h.ctx.save.data.upgrades.warmCoat).toBe(2);
    expect(camp.features).toEqual({ missions: true, wardrobe: true, daily: true, weekly: true });
    expect(camp.rank.rank).toBeGreaterThan(1);
    expect(camp.collections.find((c) => c.id === 'relics1')!.owned).toBe(2);
    // The old score was on another scale: the new bests start empty rather than mixing the two.
    expect(camp.bests.route1).toBeUndefined();
  });

  it('survives a broken slot', () => {
    const h = joined((x) => ((x.ctx.save.data.modules as Modules).meta = { version: 1, runs: 'many', days: 7, equipped: { hat: 'nope' } }));
    h.start();
    h.player.position.z = 100;
    h.step(0.1);
    h.gameplay.finalizeRun('died');
    expect(h.progress.camp(h.progress.today()).features.missions).toBe(true);
  });
});
