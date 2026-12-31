import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { CreatureKind } from '../../src/core/types';
import { KINDS, MIN_HEAVY_WINDUP, MIN_WINDUP, cadenceScale, inArc, powerScale, windupTime } from '../../src/creatures/kinds';
import { TestWorld } from './helpers';

const ALL = Object.keys(KINDS) as CreatureKind[];
const FORWARD = new THREE.Vector3(0, 0, 1);

describe('arc hit test', () => {
  it('needs both reach and angle', () => {
    expect(inArc(0, 0, 0, 1, 2, 0.5, 0, 1.9, 0.3)).toBe(true);
    expect(inArc(0, 0, 0, 1, 2, 0.5, 0, 2.4, 0.3)).toBe(false);
    expect(inArc(0, 0, 0, 1, 2, 0.5, 1.8, 0.2, 0.1)).toBe(false);
    expect(inArc(0, 0, 0, 1, 2, 0.5, 0, -1.5, 0.3)).toBe(false);
  });
  it('counts the edge of the body, not only its centre', () => {
    const angle = 0.6;
    expect(inArc(0, 0, 0, 1, 2, 0.5, Math.sin(angle), Math.cos(angle), 0.05)).toBe(false);
    expect(inArc(0, 0, 0, 1, 2, 0.5, Math.sin(angle), Math.cos(angle), 0.3)).toBe(true);
  });
});

describe('attack timing', () => {
  it('gives every attack a readable wind-up, even when enraged', () => {
    for (const kind of ALL) {
      for (const attack of Object.values(KINDS[kind].attacks)) {
        for (const haste of [1, 1.3, 5]) expect(windupTime(attack, haste)).toBeGreaterThanOrEqual(attack.heavy ? MIN_HEAVY_WINDUP : MIN_WINDUP);
        if (attack.damage >= 12) expect(attack.heavy, attack.id).toBe(true);
      }
    }
  });

  const direct: [CreatureKind, string, boolean, number][] = [
    ['yeti', 'swing', false, 2.8],
    ['yeti', 'slam', false, 4],
    ['yeti', 'boulder', true, 14],
    ['guardian', 'fist', false, 2.4],
    ['bear', 'maul', false, 2.8],
    ['leopard', 'pounce', false, 6],
    ['wolf', 'lunge', false, 3],
    ['wraith', 'lunge', false, 4],
    ['crawler', 'leap', false, 2.4],
  ];

  it.each(direct)('%s %s: announced first, then hurts a hero who stays', (kind, id, boss, distance) => {
    const w = new TestWorld();
    const c = w.spawn(kind, 0, distance, 0, boss);
    w.run(1 / 30);
    c.alerted = true;
    const def = c.def.attacks[id];
    const start = w.now;
    w.system.beginAttack(c, def);
    expect(w.events('attack')).toHaveLength(1);
    w.run(def.windup - 0.05);
    expect(w.hits).toHaveLength(0);
    w.runUntil(() => w.hits.length > 0, 3);
    expect(w.hits[0].time - start).toBeGreaterThanOrEqual(def.windup - 0.04);
    expect(w.hits[0].amount).toBe(def.damage);
    expect(w.hits[0].kind).toBe(kind);
    if (def.knock > 0) expect(w.impulses.length).toBeGreaterThan(0);
  });

  it.each(direct)('%s %s: misses a hero who leaves the marked area', (kind, id, boss, distance) => {
    const w = new TestWorld();
    const c = w.spawn(kind, 0, distance, 0, boss);
    w.run(1 / 30);
    const def = c.def.attacks[id];
    w.system.beginAttack(c, def);
    w.run(def.windup * 0.8);
    // The aim is locked by now: a quick step out is enough.
    w.heroPosition.x += 6;
    w.heroPosition.z -= 3;
    w.run(def.windup * 0.2 + def.travel + 0.1);
    if (id === 'boulder') w.runUntil(() => w.system.boulders.every((b) => !b.active), 3);
    expect(w.hits).toHaveLength(0);
  });

  it.each(direct)('%s %s: a dodge at the right moment avoids damage and knock-back', (kind, id, boss, distance) => {
    const w = new TestWorld();
    const c = w.spawn(kind, 0, distance, 0, boss);
    w.run(1 / 30);
    w.system.beginAttack(c, c.def.attacks[id]);
    w.heroInvulnerable = true;
    w.run(c.def.attacks[id].windup + c.def.attacks[id].travel + (id === 'boulder' ? 1.5 : 0.1));
    expect(w.hits).toHaveLength(0);
    expect(w.impulses).toHaveLength(0);
  });

  it('lets the hero jump over the slam', () => {
    const w = new TestWorld();
    const c = w.spawn('yeti', 0, 4);
    w.run(1 / 30);
    w.system.beginAttack(c, c.def.attacks.slam);
    w.heroPosition.y = 1.1;
    w.run(1.3);
    expect(w.hits).toHaveLength(0);
  });
});

describe('difficulty', () => {
  it('scales damage and health from x1.0 to x1.8 and quickens attacks a little', () => {
    expect(powerScale(0)).toBe(1);
    expect(powerScale(1)).toBeCloseTo(1.8);
    expect(powerScale(9)).toBeCloseTo(1.8);
    expect(cadenceScale(1)).toBeLessThan(1);
    expect(cadenceScale(1)).toBeGreaterThan(0.6);
    const w = new TestWorld();
    const easy = w.spawn('wolf', 0, 30, 0);
    const hard = w.spawn('wolf', 5, 30, 1);
    expect(hard.maxHealth / easy.maxHealth).toBeCloseTo(1.8, 1);
    const c = w.spawn('yeti', 0, 2.8, 1);
    w.run(1 / 30);
    w.system.beginAttack(c, c.def.attacks.swing);
    w.runUntil(() => w.hits.length > 0, 3);
    expect(w.hits[0].amount).toBe(Math.round(c.def.attacks.swing.damage * 1.8));
  });
});

describe('the hero hits back', () => {
  it('counts only what is inside the arc and reports hits and deaths', () => {
    const w = new TestWorld();
    const front = w.spawn('crawler', 0, 1.5);
    w.spawn('crawler', 0, -1.5);
    w.spawn('crawler', 0, 9);
    expect(w.system.damageInArc(w.heroPosition, FORWARD, 2.4, 1, 20)).toBe(1);
    expect(front.health).toBe(0);
    expect(w.events('hit')).toHaveLength(1);
    expect(w.events('died')).toHaveLength(1);
    expect(w.system.live).toHaveLength(2);
    expect(w.system.live).not.toContain(front);
    w.run(1);
    expect(w.system.dying).toHaveLength(0);
  });

  it('interrupts light creatures and only shakes heavy ones', () => {
    const w = new TestWorld();
    const wolf = w.spawn('wolf', 0, 1.6);
    const yeti = w.spawn('yeti', 0.5, 2);
    w.run(1 / 30);
    w.system.beginAttack(wolf, wolf.def.attacks.lunge);
    w.system.beginAttack(yeti, yeti.def.attacks.swing);
    w.system.damageInArc(w.heroPosition, FORWARD, 3, 1.2, 10);
    expect(wolf.state).toBe('stagger');
    expect(yeti.state).toBe('windup');
    expect(yeti.flash).toBe(1);
  });
});
