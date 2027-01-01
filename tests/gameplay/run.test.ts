import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { HazardKind } from '../../src/core/types';
import { hazardDamage } from '../../src/gameplay/balance';
import { HazardField } from '../../src/gameplay/hazards';
import type { HazardWorld } from '../../src/gameplay/hazards/hazard';
import { placeHazard } from '../../src/gameplay/layout';
import { Rng } from '../../src/core/rng';
import { Visuals, WarningMarks } from '../../src/gameplay/visuals';
import { harness } from './fakes';

describe('a run', () => {
  it('takes damage, grants mercy after a creature hit and chills on a wraith hit', () => {
    const h = harness();
    h.start();
    const v = h.ctx.vitals;
    expect(v.health).toBe(100);
    h.gameplay.damagePlayer(10, 'wolf');
    h.gameplay.damagePlayer(10, 'wolf');
    expect(v.health).toBe(90);
    h.step(0.7);
    const warmth = v.warmth;
    h.gameplay.damagePlayer(10, 'wraith');
    expect(v.health).toBe(80);
    expect(v.warmth).toBeCloseTo(warmth - 8);
  });

  it('dies once, reports the cause and revives only once', () => {
    const h = harness();
    h.start();
    h.gameplay.damagePlayer(500, 'bear');
    h.gameplay.damagePlayer(500, 'bear');
    expect(h.ctx.vitals.health).toBe(0);
    expect(h.count('player:died')).toBe(1);
    expect(h.gameplay.canRevive()).toBe(true);
    h.gameplay.revive();
    expect(h.ctx.vitals.health).toBe(60);
    expect(h.ctx.vitals.stamina).toBe(h.ctx.vitals.maxStamina);
    expect(h.scares.at(-1)!.seconds).toBe(6);
    h.gameplay.damagePlayer(500, 'bear');
    expect(h.ctx.vitals.health).toBe(60);
    h.step(2.2);
    h.gameplay.damagePlayer(500, 'yeti');
    expect(h.gameplay.canRevive()).toBe(false);
    h.gameplay.revive();
    expect(h.count('run:revived')).toBe(1);
    const result = h.gameplay.finalizeRun('died');
    expect(result.cause).toBe('yeti');
    expect(h.gameplay.run).toBeNull();
    expect(h.log.at(-2)!.type).toBe('run:ended');
    expect(h.log.at(-1)!.type).toBe('meta:changed');
  });

  it('takes nothing in god mode, while dodging or without a run', () => {
    const god = harness({ god: true });
    god.start();
    god.gameplay.damagePlayer(50, 'wolf');
    expect(god.ctx.vitals.health).toBe(100);
    const h = harness();
    h.gameplay.damagePlayer(50, 'wolf');
    h.start();
    h.player.invulnerable = true;
    h.gameplay.damagePlayer(50, 'wolf');
    expect(h.ctx.vitals.health).toBe(100);
    expect(h.count('player:damaged')).toBe(0);
  });

  it('charges stamina for actions and scales the axe', () => {
    const h = harness();
    h.ctx.save.data.upgrades.sharpAxe = 2;
    h.start();
    h.ctx.events.emit('player:dodge', {});
    h.ctx.events.emit('player:jump', {});
    h.ctx.events.emit('player:attack', { origin: new THREE.Vector3(), direction: new THREE.Vector3(0, 0, 1), range: 2, arc: 1, damage: 20 });
    expect(h.ctx.vitals.stamina).toBeCloseTo(100 - 18 - 4 - 6);
    expect(h.arcDamage[0]).toBeCloseTo(26);
  });

  it('forgives one fatal fall with the rope', () => {
    const h = harness();
    h.start();
    h.gameplay.run!.tools.rope = 1;
    h.ctx.events.emit('player:land', { impact: 12 });
    expect(h.ctx.vitals.health).toBe(100);
    h.ctx.events.emit('player:land', { impact: 60 });
    expect(h.gameplay.run!.down).toBe(false);
    expect(h.gameplay.run!.tools.rope).toBe(0);
    expect(h.count('item:used')).toBe(1);
    expect(h.player.control).toBe(false);
    h.step(2);
    expect(h.player.control).toBe(true);
    h.gameplay.run!.tools.rope = 1;
    h.ctx.events.emit('player:land', { impact: 60 });
    expect(h.gameplay.run!.down).toBe(true);
  });

  it('uses flares, tea and the lantern', () => {
    const h = harness();
    h.start();
    const { input, vitals } = h.ctx;
    vitals.warmth = 20;
    vitals.health = 50;
    input.press('flare');
    input.press('tea');
    input.press('lantern');
    h.step(0.1);
    expect(h.scares).toEqual([{ radius: 14, seconds: 5 }]);
    expect(vitals.warmth).toBeGreaterThan(64);
    expect(vitals.health).toBe(62);
    expect(h.gameplay.run!.lanternOn).toBe(true);
    expect(h.gameplay.run!.tools).toEqual({ flare: 1, tea: 0, lantern: 1, rope: 0 });
    h.player.position.set(0, 0, 6);
    h.step(91);
    expect(h.gameplay.run!.lanternOn).toBe(false);
    expect(h.gameplay.run!.tools.lantern).toBe(0);
    expect(h.lantern.at(-1)).toBe(false);
  });

  it('freezes at zero warmth, about three health a second', () => {
    const h = harness();
    h.start();
    h.ctx.vitals.warmth = 0;
    h.step(4.1);
    expect(h.ctx.vitals.health).toBeGreaterThan(85);
    expect(h.ctx.vitals.health).toBeLessThan(92);
    expect(h.count('player:damaged')).toBeLessThanOrEqual(4);
  });

  it('pushes and tires the hero in deep water, then hurts', () => {
    const h = harness({ water: () => 1.4 });
    h.start();
    h.player.position.z = 40;
    h.step(1);
    expect(h.player.position.z).toBeLessThan(39.5);
    expect(h.ctx.vitals.stamina).toBeLessThan(90);
    h.ctx.vitals.stamina = 0;
    h.step(1.2);
    expect(h.ctx.vitals.health).toBeLessThan(100);
  });

  it('walks to the summit once, banks it and frees everything', () => {
    const h = harness();
    h.start();
    h.player.invulnerable = true;
    for (let z = 6; z < 1200 && h.count('run:summit') === 0; z += 0.4) {
      h.player.position.set(h.ctx.world.pathCenterX(z), 0, z);
      h.step(1 / 30);
    }
    h.step(1);
    expect(h.count('run:summit')).toBe(1);
    expect(h.count('checkpoint:reached')).toBe(2);
    expect(h.count('run:stageEntered')).toBe(3);
    expect(h.creatures.some((c) => c.boss && c.kind === 'yeti')).toBe(true);
    expect(h.count('item:collected')).toBeGreaterThan(5);
    const found = h.gameplay.run!.stones;
    const result = h.gameplay.finalizeRun('summit');
    expect(result.stones).toBeGreaterThanOrEqual(found + 60);
    expect(h.ctx.save.data.stones).toBe(result.stones);
    expect(h.gameplay.meta.listRoutes()[1].unlocked).toBe(true);
    const root = h.ctx.render.scene.children[0];
    expect(root.getObjectByName('hazards')!.children).toHaveLength(0);
    h.gameplay.clearRun();
    expect(h.creatures).toHaveLength(0);
  });

  it('keeps the shrine shut while its yeti stands there', () => {
    const shrine = { kind: 'shrine' as const, position: new THREE.Vector3(0, 0, 1187), radius: 5, stageIndex: 2 };
    const h = harness({ features: [shrine] });
    h.start();
    const p = h.player.position;
    p.set(0, 0, 1160);
    h.step(0.5);
    const yeti = h.creatures.find((c) => c.boss)!;
    p.copy(shrine.position);
    h.player.invulnerable = true;
    h.step(1);
    expect(h.count('run:summit')).toBe(0);
    h.creatures.splice(h.creatures.indexOf(yeti), 1);
    h.step(0.2);
    expect(h.count('run:summit')).toBe(1);
  });

  it('says when a campfire can be rested at, once per fire', () => {
    const h = harness({ features: [{ kind: 'campfire', position: new THREE.Vector3(0, 0, 40), radius: 3.2, stageIndex: 0 }] });
    h.start();
    expect(h.gameplay.interactHint).toBeNull();
    h.player.position.set(0, 0, 38);
    h.ctx.vitals.health = 50;
    expect(h.gameplay.interactHint).toBe('interact.rest');
    h.ctx.input.press('interact');
    h.step(0.1);
    expect(h.ctx.vitals.health).toBe(60);
    expect(h.gameplay.interactHint).toBeNull();
  });

  it('is washed out of a deep river instead of drowning in it', () => {
    const h = harness({ water: (_x, z) => (z > 50 ? 1.5 : 0) });
    h.start();
    h.player.position.set(0, 0, 45);
    h.step(1);
    h.player.position.set(0, 0, 56);
    h.ctx.vitals.stamina = 0;
    for (let t = 0; t < 6 && h.player.position.z > 50; t += 0.1) h.step(0.1);
    expect(h.player.position.z).toBeLessThan(50);
    expect(h.gameplay.run!.down).toBe(false);
  });

  it('counts kills, drops stones and fills the bestiary', () => {
    const h = harness();
    h.start();
    h.ctx.events.emit('creature:alert', { kind: 'wolf', position: new THREE.Vector3() });
    h.ctx.events.emit('creature:alert', { kind: 'wolf', position: new THREE.Vector3() });
    h.ctx.events.emit('creature:died', { kind: 'bear', position: new THREE.Vector3(0, 0, 7) });
    h.step(1.5);
    expect(h.ctx.save.data.bestiary).toEqual(['wolf']);
    expect(h.gameplay.run!.kills).toBe(1);
    expect(h.gameplay.run!.stones).toBe(7);
  });

  it('buys upgrades and climbers only with enough stones', () => {
    const h = harness();
    const { meta } = h.gameplay;
    expect(meta.listUpgrades()).toHaveLength(9);
    expect(meta.buyUpgrade('vitality')).toBe(false);
    h.ctx.save.data.stones = 1120;
    expect(meta.buyUpgrade('vitality')).toBe(true);
    expect(meta.buyUpgrade('nope')).toBe(false);
    expect(h.ctx.save.data.stones).toBe(1010);
    expect(meta.unlockCharacter('dorje')).toBe(true);
    meta.selectCharacter('dorje');
    meta.selectCharacter('meher');
    expect(h.ctx.save.data.selectedCharacter).toBe('dorje');
    h.start();
    expect(h.ctx.vitals.maxHealth).toBe(110);
  });
});

describe('obstacles', () => {
  /** Walks a hero into one obstacle and records when it warned and when it hurt. */
  function walkInto(kind: HazardKind, speed: number, hold: boolean, hidden = false, facing = 1) {
    const h = harness({ water: kind === 'riverCurrent' ? () => 0.7 : undefined });
    h.start();
    const stage = h.gameplay.run!.plan.stages[0];
    const place = placeHazard(h.ctx.world, kind, stage, 100, new Rng(5))!;
    place.hidden = hidden;
    const visuals = new Visuals();
    let warned = -1;
    let hurt = -1;
    let amount = 0;
    let exit: THREE.Vector3 | null = null;
    h.ctx.events.on('hazard:triggered', (e) => {
      if (e.kind === kind && warned < 0) warned = h.ctx.clock.now;
    });
    const hit = (a: number) => {
      if (hurt < 0) hurt = h.ctx.clock.now;
      amount = a;
      return a;
    };
    const world: HazardWorld = {
      ctx: h.ctx, visuals, marks: new WarningMarks(visuals), heroActive: true,
      hurt: hit,
      fallIn: (a, _s, to) => {
        hit(a);
        exit = to.clone();
      },
      chill() {}, drain() {}, knock() {}, brush() {},
    };
    const field = new HazardField(world);
    field.build([place]);
    if (kind === 'riverCurrent') h.ctx.vitals.stamina = 0;
    // Aim at the obstacle itself, or under a hanging icicle or a plate.
    const p = h.player.position;
    let x = place.x;
    const inner = field.list[0] as unknown as { plates?: { x: number }[]; ice?: { x: number }[] };
    if (inner.plates) x = inner.plates[0].x;
    if (inner.ice) x = inner.ice[4].x;
    p.set(x, 0, 76);
    for (let t = 0; t < 16 && hurt < 0; t += 1 / 30) {
      h.ctx.clock.now += 1 / 30;
      const there = hold && p.z >= place.z + (inner.plates ? -1.25 : 0);
      const v = there ? 0 : speed;
      h.player.velocity.set(0, 0, there ? facing * 2 - 2 : v);
      p.z += v / 30;
      if (p.z > 130) break;
      field.update(1 / 30);
    }
    const objects = field.root.children.length;
    field.clear();
    expect(objects).toBe(1);
    expect(field.root.children).toHaveLength(0);
    return { warned, hurt, amount, exit: exit as THREE.Vector3 | null, place, difficulty: stage.difficulty };
  }

  const kinds: [HazardKind, number][] = [
    ['crevasse', 5], ['rockfall', 5], ['avalanche', 5], ['thinIce', 4], ['ropeBridge', 4], ['spikeTrap', 5], ['riverCurrent', 5], ['icicles', 5],
  ];
  for (const [kind, speed] of kinds) {
    it(`${kind} warns at least 0.8 s before it hurts`, () => {
      const r = walkInto(kind, speed, kind !== 'rockfall');
      expect(r.warned).toBeGreaterThan(0);
      expect(r.hurt - r.warned).toBeGreaterThanOrEqual(0.79);
      expect(r.amount).toBe(hazardDamage(kind, r.difficulty));
    });
  }

  it('says once that an obstacle is behind the hero, and whether it hurt them', () => {
    for (const harm of [false, true]) {
      const h = harness();
      const layouts: number[] = [];
      h.ctx.events.on('run:layout', ({ relics }) => layouts.push(relics));
      h.start();
      expect(layouts).toHaveLength(1);
      const place = placeHazard(h.ctx.world, 'crevasse', h.gameplay.run!.plan.stages[0], 100, new Rng(5))!;
      const visuals = new Visuals();
      const field = new HazardField({
        ctx: h.ctx, visuals, marks: new WarningMarks(visuals), heroActive: true,
        hurt: () => 0, fallIn() {}, chill() {}, drain() {}, knock() {}, brush() {},
      });
      field.build([place]);
      const log: unknown[] = [];
      h.ctx.events.on('hazard:cleared', (e) => log.push(e));
      for (let z = 80; z < 125; z += 0.5) {
        h.player.position.set(place.x + 12, 0, z);
        if (harm && z === 98) h.ctx.events.emit('player:damaged', { amount: 5, source: 'crevasse', healthAfter: 90 });
        field.update(1 / 30);
      }
      expect(log).toEqual([{ kind: 'crevasse', untouched: !harm }]);
      field.clear();
    }
  });

  it('a hidden crevasse catches a steady walker and puts them at its edge', () => {
    const r = walkInto('crevasse', 5, false, true);
    expect(r.hurt - r.warned).toBeGreaterThanOrEqual(0.79);
    const away = Math.hypot(r.exit!.x - r.place.x, r.exit!.z - r.place.z);
    expect(away).toBeGreaterThan(1.5);
  });

  it('a ford drags the hero downstream more slowly than they can wade', () => {
    const h = harness({
      water: (_x, z) => (Math.abs(z - 100) < 7 ? 0.45 : 0),
      features: [{ kind: 'river', position: new THREE.Vector3(0, 0, 100), radius: 8, stageIndex: 0, heading: 0.6 }],
    });
    h.start();
    const current = h.gameplay.run!;
    const p = h.player.position;
    p.set(h.ctx.world.pathCenterX(96), 0, 96);
    const from = p.clone();
    h.step(2);
    // Downstream is against the feature's heading: back towards -Z and -X here.
    expect(p.z).toBeLessThan(from.z - 0.8);
    expect(p.x).toBeLessThan(from.x - 0.5);
    expect(from.z - p.z).toBeLessThan(2 * 1.2);
    expect(current.down).toBe(false);
  });

  it('a broken rope bridge puts the hero on the far bank even if they face back', () => {
    const r = walkInto('ropeBridge', 4, true, false, -1);
    expect(r.hurt).toBeGreaterThan(0);
    expect(r.exit!.z).toBeGreaterThan(r.place.z + 2);
  });

  it('a runner crosses the rope bridge and thin ice unharmed', () => {
    expect(walkInto('ropeBridge', 7, false).hurt).toBe(-1);
    expect(walkInto('thinIce', 9, false).hurt).toBe(-1);
  });
});

describe('balance', () => {
  /** Someone who walks straight up the trail and reacts to nothing; creatures do not bite here. */
  function stroll(route: 'route1' | 'route5', seed: number) {
    const h = harness();
    h.start(route, seed);
    const v = h.ctx.vitals;
    let stageOne = -1;
    let hurt = 0;
    h.ctx.events.on('player:damaged', (e) => (hurt += e.amount));
    const p = h.player.position;
    for (let t = 0; t < 420 && !h.gameplay.run!.down && h.count('run:summit') === 0; t += 1 / 30) {
      if (h.player.control) {
        p.z += 6.4 / 30;
        p.x += (h.ctx.world.pathCenterX(p.z) - p.x) * 0.1;
        h.player.velocity.set(0, 0, 6.4);
      }
      h.ctx.clock.now += 1 / 30;
      h.gameplay.update?.(1 / 30);
      if (stageOne < 0 && p.z >= 400) stageOne = hurt;
    }
    return { stageOne, hurt, z: p.z, stones: h.gameplay.run!.stones, health: v.health, warmth: v.warmth };
  }

  it('lets a careless beginner through stage 1 of route 1 and stops them on route 5', () => {
    let through = 0;
    let far = 0;
    let stones = 0;
    const seeds = 30;
    const rows: number[][] = [];
    for (let seed = 1; seed <= seeds; seed++) {
      const a = stroll('route1', seed);
      const b = stroll('route5', seed);
      if (a.z >= 400) through++;
      far += b.z;
      stones += a.stones;
      rows.push([a.stageOne, a.hurt, a.z, a.stones, a.warmth, b.z].map(Math.round));
    }
    if (process.env.SHOW_BALANCE) console.log(rows.map((r) => r.join('\t')).join('\n'));
    expect(through).toBeGreaterThan(seeds * 0.8);
    expect(far / seeds).toBeLessThan(900);
    expect(stones / seeds).toBeGreaterThan(20);
    expect(stones / seeds).toBeLessThan(110);
  }, 30_000);
});
