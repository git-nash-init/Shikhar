import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ROUTES } from '../../src/core/constants';
import type { DamageSource, SetPieceKind, WorldFeature } from '../../src/core/types';
import { PIECE_CALM, PIECE_LEAD, planLayout } from '../../src/gameplay/layout';
import { buildRunPlan } from '../../src/gameplay/plan';
import { Rng } from '../../src/core/rng';
import { SetPieces } from '../../src/gameplay/setPieces';
import type { PieceWorld } from '../../src/gameplay/setPieces/piece';
import {
  AVALANCHE, BRIDGE, HERO, ICE, ROCKSLIDE, avalancheArrival, bridgeMargin, heroArrival, placeSetPiece, planSetPieces, type SetPiecePlan,
} from '../../src/gameplay/setPieces/plan';
import { THRILL, blowStop, chainFactor, coldAmount, isNearMiss, lowHealthAmount } from '../../src/gameplay/thrill';
import { Visuals, WarningMarks } from '../../src/gameplay/visuals';
import { flatWorld, harness } from './fakes';

const at = (x: number, z: number) => new THREE.Vector3(x, 0, z);

describe('close calls', () => {
  it('are just outside the hit, not inside it and not far away', () => {
    expect(isNearMiss(1, 1)).toBe(false);
    expect(isNearMiss(1.01, 1)).toBe(true);
    expect(isNearMiss(1 + THRILL.nearMargin, 1)).toBe(true);
    expect(isNearMiss(1.2 + THRILL.nearMargin, 1)).toBe(false);
  });

  it('give stamina and score, and a perfect dodge makes the next blow count', () => {
    const h = harness();
    h.start();
    h.ctx.vitals.stamina = 20;
    h.ctx.events.emit('thrill:nearMiss', { source: 'rockfall', position: at(0, 6) });
    expect(h.ctx.vitals.stamina).toBe(20 + THRILL.nearStamina);
    h.ctx.events.emit('thrill:nearMiss', { source: 'wolf', position: at(0, 6) });
    expect(h.ctx.vitals.stamina).toBe(20 + THRILL.nearStamina + THRILL.perfectStamina);
    expect(h.ctx.feel.timeScale).toBeLessThan(1);
    const strike = () => h.ctx.events.emit('player:attack', { origin: at(0, 6), direction: at(0, 1), range: 2, arc: 1, damage: 20 });
    strike();
    strike();
    expect(h.arcDamage[0]).toBeCloseTo(h.arcDamage[1] * THRILL.counterDamage);
    const result = h.gameplay.finalizeRun('died');
    expect(result.score).toBeGreaterThanOrEqual(Math.floor(THRILL.nearScore + THRILL.perfectScore));
  });

  it('the counter-attack runs out', () => {
    const h = harness();
    h.start();
    h.ctx.events.emit('thrill:nearMiss', { source: 'wolf' });
    h.ctx.clock.now += THRILL.counterSeconds + 0.1;
    h.ctx.events.emit('player:attack', { origin: at(0, 6), direction: at(0, 1), range: 2, arc: 1, damage: 20 });
    expect(h.arcDamage[0]).toBeCloseTo(20);
  });

  it('chains pay more, up to a limit', () => {
    expect(chainFactor(1)).toBe(1);
    expect(chainFactor(3)).toBeCloseTo(1.5);
    expect(chainFactor(99)).toBe(THRILL.chainMax);
  });
});

describe('impact', () => {
  it('is heavier on heavy creatures, kills and counters, and nothing on a miss', () => {
    expect(blowStop(0, true, true, true)).toBe(0);
    const plain = blowStop(1, false, false, false);
    expect(plain).toBeGreaterThan(0.02);
    expect(blowStop(1, true, false, false)).toBeGreaterThan(plain);
    expect(blowStop(1, true, true, false)).toBeGreaterThan(blowStop(1, true, false, false));
    expect(blowStop(3, true, true, true)).toBeLessThanOrEqual(0.13);
  });

  it('slows time when the last of a pack falls, not before', () => {
    const h = harness();
    h.start();
    const wolves = [1, 2].map((i) => h.ctx.creatures.spawn('wolf', at(i, 8)));
    h.creatures.splice(0, 1);
    h.ctx.events.emit('creature:died', { kind: 'wolf', position: wolves[0].position });
    expect(h.ctx.feel.timeScale).toBe(1);
    h.creatures.length = 0;
    h.ctx.events.emit('creature:died', { kind: 'wolf', position: wolves[1].position });
    expect(h.ctx.feel.timeScale).toBeLessThan(0.5);
  });

  it('drives the screen effects from the vitals', () => {
    expect(lowHealthAmount(100, 100)).toBe(0);
    expect(lowHealthAmount(8, 100)).toBe(1);
    expect(coldAmount(100, 100)).toBe(0);
    expect(coldAmount(1, 100)).toBe(1);
    const h = harness();
    const shown = new Map<string, number>();
    h.ctx.render.setScreenEffect = (kind, amount) => shown.set(kind, amount);
    h.start();
    h.ctx.vitals.health = 5;
    h.step(1.5);
    expect(shown.get('lowHealth')).toBeGreaterThan(0.9);
    expect(shown.get('danger')).toBe(0);
    h.gameplay.finalizeRun('died');
    h.step(2);
    for (const amount of shown.values()) expect(amount).toBe(0);
  });
});

describe('boss moments', () => {
  it('nothing hurts during the introduction, and the shrine opens a moment after the fall', () => {
    const h = harness();
    h.start();
    h.ctx.events.emit('thrill:cinematic', { kind: 'bossIntro', seconds: 3 });
    h.gameplay.damagePlayer(30, 'wolf');
    expect(h.count('player:damaged')).toBe(0);
    h.ctx.clock.now += 4;
    h.gameplay.damagePlayer(30, 'wolf');
    expect(h.count('player:damaged')).toBe(1);
  });
});

// ------------------------------------------------------------- set pieces

/** A flat world with one of everything a set piece can need in every stage. */
function rich() {
  const features: WorldFeature[] = [];
  const centre = flatWorld().pathCenterX;
  for (let s = 0; s < 4; s++) {
    features.push({ kind: 'bridge', position: at(centre(s * 400 + 290), s * 400 + 290), radius: 9, stageIndex: s, heading: 0 });
    features.push({ kind: 'lake', position: at(centre(s * 400 + 175), s * 400 + 175), radius: 27, stageIndex: s });
  }
  const world = flatWorld({ features });
  // Valley walls 30 m from the trail.
  return { ...world, heightAt: (x: number, z: number) => Math.max(0, Math.abs(x - centre(z)) - 22) };
}

describe('set piece plan', () => {
  it('gives every route two different ones in fitting stages, deterministic for a seed', () => {
    const kinds = new Set<SetPieceKind>();
    for (const route of ROUTES) {
      for (let seed = 1; seed < 40; seed++) {
        const plan = buildRunPlan(route.id, seed, false);
        const world = rich();
        const pieces = planSetPieces(plan, world);
        expect(pieces).toEqual(planSetPieces(plan, world));
        expect(pieces).toHaveLength(2);
        expect(pieces[0].kind).not.toBe(pieces[1].kind);
        expect(pieces[1].z - pieces[0].end).toBeGreaterThan(20);
        for (const p of pieces) {
          kinds.add(p.kind);
          const stage = plan.stages[p.stageIndex];
          expect(p.z).toBeGreaterThan(stage.zStart + 20);
          expect(p.end).toBeLessThan(stage.zEnd - (p.stageIndex === plan.stages.length - 1 ? 60 : 0));
        }
      }
    }
    expect(kinds.size).toBe(6);
  });

  it('opens route 1 with a stampede inside the first minute and a half, and ends it with the avalanche', () => {
    for (let seed = 1; seed < 30; seed++) {
      const [first, second] = planSetPieces(buildRunPlan('route1', seed, false), rich());
      expect(first.kind).toBe('stampede');
      expect(first.side).toBe(-1);
      // Even at half a walk, with stops.
      expect(first.z / (HERO.walk * 0.55)).toBeLessThan(90);
      expect(second.kind).toBe('avalancheChase');
    }
  });

  it('stands alone, with a quiet stretch and something kind after it', () => {
    for (const route of ROUTES) {
      for (let seed = 1; seed < 20; seed++) {
        const layout = planLayout(buildRunPlan(route.id, seed, false), rich(), { hasJournalPage: false });
        for (const p of layout.setPieces) {
          for (const e of layout.encounters) {
            if (!e.boss) expect(e.z < p.z - PIECE_LEAD || e.z > p.end + PIECE_CALM).toBe(true);
          }
          for (const h of layout.hazards) if (!h.onFeature) expect(h.z < p.z || h.z > p.end + 8).toBe(true);
          expect(layout.items.some((i) => i.kind === 'herb' && i.z > p.end && i.z < p.end + 30)).toBe(true);
        }
        const boss = layout.encounters.find((e) => e.boss)!;
        expect(layout.items.some((i) => i.kind === 'tea' && i.z > boss.z - 50 && i.z < boss.z - 25)).toBe(true);
      }
    }
  });
});

describe('set piece fairness', () => {
  it('a runner is no longer safe from the avalanche without a sprint', () => {
    expect(heroArrival(AVALANCHE.shelter, HERO.walk)).toBeGreaterThan(avalancheArrival(AVALANCHE.shelter));
  });

  it('the sums: a sprinter always makes it, the warning is long enough', () => {
    expect(heroArrival(AVALANCHE.shelter, HERO.sprint) + 1).toBeLessThan(avalancheArrival(AVALANCHE.shelter));
    expect(avalancheArrival(0)).toBeGreaterThan(AVALANCHE.look + 2);
    for (const length of [8, 14, 20, 28]) {
      expect(bridgeMargin(length, HERO.walk)).toBeGreaterThan(0);
      expect(bridgeMargin(length, HERO.sprint)).toBeGreaterThan(0.8);
    }
    expect(BRIDGE.warning).toBeGreaterThanOrEqual(0.8);
    expect(ICE.speed).toBeLessThan(HERO.walk);
    // A lane is free for longer than it takes to cross it, reaction included.
    const crossing = (2 * (ROCKSLIDE.radius * 1.15 + 0.4)) / HERO.walk;
    expect(ROCKSLIDE.period - crossing).toBeGreaterThan(HERO.react + 0.8);
  });

  type Act = (p: THREE.Vector3, t: number, plan: SetPiecePlan) => { x: number; speed: number; jump?: boolean };

  function play(kind: SetPieceKind, act: Act) {
    const h = harness();
    h.start();
    const world = { ...h.ctx.world, pathCenterX: () => 0, features: [] };
    (h.ctx as { world: unknown }).world = world;
    const plan: SetPiecePlan = {
      kind, stageIndex: 0, difficulty: 0.3, z: 100, end: kind === 'avalancheChase' ? 164 : kind === 'iceBreakup' ? 140 : 134,
      safeX: 0, safeZ: 100 + AVALANCHE.shelter, side: -1, reach: 25, seed: 3,
    };
    const hits: { t: number; amount: number; source: DamageSource }[] = [];
    let t = 0;
    let pull = 0;
    const hurt = (amount: number, source: DamageSource) => {
      hits.push({ t, amount, source });
      h.ctx.vitals.health = Math.max(0, h.ctx.vitals.health - amount);
      h.ctx.events.emit('player:damaged', { amount, source, healthAfter: h.ctx.vitals.health });
      return amount;
    };
    const visuals = new Visuals();
    const piece: PieceWorld = {
      ctx: h.ctx, visuals, marks: new WarningMarks(visuals), hazards: null,
      get heroActive() {
        return pull <= 0;
      },
      hurt,
      fallIn(amount, source, exit, seconds = 0.6) {
        hurt(amount, source);
        pull = seconds;
        h.player.position.copy(exit);
      },
      chill() {}, drain() {}, knock() {}, brush() {},
    };
    let ended: boolean | null = null;
    const director = new SetPieces(piece, { started() {}, ended: (_p, survived) => (ended = survived) });
    director.begin([plan]);
    const p = h.player.position;
    p.set(0, 0, 99.9);
    const dt = 1 / 30;
    h.ctx.vitals.health = h.ctx.vitals.maxHealth = 100;
    for (let i = 0; i < 60 / dt && ended === null; i++) {
      t += dt;
      h.ctx.clock.now += dt;
      pull -= dt;
      if (pull <= 0) {
        const want = act(p, t, plan);
        p.x += Math.max(-HERO.walk * dt, Math.min(HERO.walk * dt, want.x - p.x));
        p.z += want.speed * dt;
        h.player.grounded = !want.jump;
      }
      director.update(dt);
    }
    director.clear();
    return { hits, ended, health: h.ctx.vitals.health, z: p.z };
  }

  it('always says that a set piece is over: on death, at the summit, and when the run is left', () => {
    for (const end of ['death', 'summit', 'camp'] as const) {
      const h = harness();
      h.start();
      const visuals = new Visuals();
      const piece = {
        ctx: h.ctx, visuals, marks: new WarningMarks(visuals), hazards: null, heroActive: true,
        hurt: () => 0, fallIn() {}, chill() {}, drain() {}, knock() {}, brush() {},
      } as unknown as PieceWorld;
      const log: string[] = [];
      h.ctx.events.on('setPiece:started', ({ kind }) => log.push(`start ${kind}`));
      h.ctx.events.on('setPiece:ended', ({ kind, survived }) => log.push(`end ${kind} ${survived}`));
      const director = new SetPieces(piece, { started() {}, ended() {} });
      director.begin([{ kind: 'stampede', stageIndex: 0, difficulty: 0.3, z: 100, end: 160, safeX: 0, safeZ: 160, side: -1, reach: 25, seed: 3 }]);
      h.player.position.set(h.ctx.world.pathCenterX(100), 0, 100.5);
      for (let i = 0; i < 6; i++) director.update(1 / 30);
      expect(log).toEqual(['start stampede']);
      if (end === 'death') (h.ctx.gameplay.run as unknown as { down: boolean }).down = true;
      if (end === 'summit') (h.ctx.flow as unknown as { state: string }).state = 'runOver';
      if (end === 'camp') director.clear();
      else for (let i = 0; i < 3; i++) director.update(1 / 30);
      director.clear();
      expect(log, end).toEqual(['start stampede', 'end stampede false']);
    }
  });

  it('runs to a rock of the world where there is one, never to a long cliff', () => {
    const base = rich();
    const world = {
      ...base,
      features: [
        ...base.features.filter((f) => f.kind !== 'lake' && f.kind !== 'bridge'),
        { kind: 'cliff', position: at(-6, 240), radius: 4, stageIndex: 0, heading: Math.PI / 2 },
        { kind: 'cliff', position: at(8, 230), radius: 14, stageIndex: 0, heading: -Math.PI / 2 },
      ] as WorldFeature[],
    };
    const stage = { index: 0, biome: 'glacier', zStart: 0, zEnd: 400, difficulty: 0.3 } as unknown as Parameters<typeof placeSetPiece>[2];
    const placed = placeSetPiece(world, 'avalancheChase', stage, false, new Rng(4));
    expect(placed).toMatchObject({ natural: true, safeZ: 240.4, side: -1 });
    expect(placed!.safeX).toBeLessThan(-6);
    // By way of the flags, then in behind the rock.
    const run = Math.hypot(placed!.safeX + 3.4, placed!.safeZ + 2 - placed!.z) + 4.5;
    expect(heroArrival(run, HERO.sprint)).toBeLessThan(avalancheArrival(placed!.safeZ - placed!.z) - 0.5);
  });

  const start = AVALANCHE.look + HERO.react;

  it('avalanche: a sprint to the flags is safe; standing still hurts, never kills, and carries the hero on', () => {
    const safe = play('avalancheChase', (p, t, plan) => ({ x: 0, speed: t < start || p.z > plan.safeZ + 3 ? 0 : HERO.sprint }));
    expect(safe).toMatchObject({ ended: true, hits: [] });
    const slow = play('avalancheChase', (p) => ({ x: 0, speed: p.z < 100 ? 1 : 0 }));
    expect(slow.ended).toBe(false);
    expect(slow.hits).toHaveLength(1);
    expect(slow.hits[0].t).toBeGreaterThan(AVALANCHE.warning);
    expect(slow.health).toBeGreaterThanOrEqual(55);
    expect(slow.z).toBeGreaterThan(150);
  });

  it('ice: walking on and jumping the gaps is safe; stopping costs a bath but not the way', () => {
    const gap = (z: number) => [0.45, 0.76].some((g) => Math.abs(z - (100 + 40 * g)) < 1.4);
    const safe = play('iceBreakup', (p) => ({ x: 0, speed: HERO.walk, jump: gap(p.z) }));
    expect(safe).toMatchObject({ ended: true, hits: [] });
    const stop = play('iceBreakup', (p, t) => ({ x: 0, speed: t < 8 && p.z > 100 ? 0 : HERO.walk }));
    expect(stop.ended).toBe(false);
    expect(stop.hits[0].t).toBeGreaterThan(0.8);
    expect(stop.health).toBeGreaterThan(40);
    expect(stop.z).toBeGreaterThan(139);
  });

  it('rockslide: nothing lands before the warning is up, and even blundering through is survivable', () => {
    const r = play('rockslide', (p) => ({ x: 0, speed: p.z < 100 + ROCKSLIDE.laneGap ? HERO.walk : 0.6 }));
    expect(r.hits.length).toBeGreaterThan(0);
    expect(r.hits[0].t).toBeGreaterThan(ROCKSLIDE.warning + 0.8);
    expect(r.health).toBeGreaterThan(0);
  });
});

describe('help against the yeti', () => {
  it('comes after two defeats in a row, once the third meeting begins', () => {
    const h = harness();
    const hints = () => h.log.filter((e) => e.type === 'ui:toast' && (e.payload as { key: string }).key === 'toast.yetiHint').length;
    for (let meeting = 1; meeting <= 3; meeting++) {
      h.start();
      h.ctx.clock.now += 20;
      h.ctx.events.emit('thrill:cinematic', { kind: 'bossIntro', seconds: 0.1 });
      expect(hints()).toBe(meeting > 2 ? 1 : 0);
      h.ctx.clock.now += 5;
      h.gameplay.damagePlayer(900, 'yeti');
      h.gameplay.finalizeRun('died');
    }
  });

  it('softens the first phase only, and only without upgrades', () => {
    const hit = (health: number, upgrade: boolean) => {
      const h = harness();
      if (upgrade) h.ctx.save.data.upgrades.vitality = 1;
      h.start();
      const boss = h.ctx.creatures.spawn('yeti', at(0, 10), { boss: true });
      (boss as { health: number }).health = health;
      const before = h.ctx.vitals.health;
      h.gameplay.damagePlayer(20, 'yeti');
      return before - h.ctx.vitals.health;
    };
    expect(hit(1, false)).toBeCloseTo(15);
    expect(hit(0.5, false)).toBeCloseTo(20);
    expect(hit(1, true)).toBeCloseTo(20);
  });
});

describe('telegraphs', () => {
  it('stay up for at least 0.8 s before anything lands', () => {
    const h = harness({ god: true });
    const shown: { seconds: number; safe?: boolean }[] = [];
    const add = WarningMarks.prototype.add;
    WarningMarks.prototype.add = function (x, y, z, r, seconds, safe) {
      shown.push({ seconds, safe });
      add.call(this, x, y, z, r, seconds, safe);
    };
    try {
      for (const seed of [7, 8, 9]) {
        h.start('route5', seed);
        for (let z = 6; z < h.gameplay.run!.plan.length - 40; z += 0.4) {
          h.player.position.set(h.ctx.world.pathCenterX(z), 0, z);
          h.step(1 / 15, 1 / 15);
          h.creatures.length = 0;
        }
      }
    } finally {
      WarningMarks.prototype.add = add;
    }
    const threats = shown.filter((m) => !m.safe);
    expect(threats.length).toBeGreaterThan(5);
    for (const m of threats) expect(m.seconds).toBeGreaterThanOrEqual(0.8);
  });
});
