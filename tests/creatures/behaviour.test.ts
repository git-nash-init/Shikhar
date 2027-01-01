import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { KINDS } from '../../src/creatures/kinds';
import { TestWorld } from './helpers';

const FORWARD = new THREE.Vector3(0, 0, 1);

describe('wolf pack', () => {
  it('attacks one at a time and never twice in the same instant', () => {
    const w = new TestWorld();
    for (let i = 0; i < 4; i++) w.spawn('wolf', i * 2 - 3, 14 + i);
    let most = 0;
    w.run(40, () => {
      most = Math.max(most, w.system.live.filter((c) => c.busy).length);
    });
    expect(most).toBe(1);
    expect(w.hits.length).toBeGreaterThan(5);
    for (let i = 1; i < w.hits.length; i++) expect(w.hits[i].time - w.hits[i - 1].time).toBeGreaterThan(0.6);
    expect(new Set(w.events('attack').map((e) => e.id)).size).toBeGreaterThan(2);
  });

  it('surrounds the hero', () => {
    const w = new TestWorld();
    for (let i = 0; i < 4; i++) w.spawn('wolf', i * 2 - 3, 14);
    let widest = 0;
    w.run(14, () => {
      const angles = w.system.live.map((c) => Math.atan2(c.toHeroX, c.toHeroZ)).sort((a, b) => a - b);
      let gap = angles[0] + Math.PI * 2 - angles[angles.length - 1];
      for (let i = 1; i < angles.length; i++) gap = Math.max(gap, angles[i] - angles[i - 1]);
      widest = Math.max(widest, Math.PI * 2 - gap);
    });
    expect(widest).toBeGreaterThan(Math.PI);
  });
});

describe('bear', () => {
  it('warns before it charges, and charges if the hero keeps coming', () => {
    const w = new TestWorld();
    const bear = w.spawn('bear', 0, 14);
    w.run(1);
    expect(['idle', 'patrol']).toContain(bear.state);
    w.heroPosition.z = bear.position.z - 11;
    w.runUntil(() => bear.state === 'warn', 2);
    expect(w.events('alert')).toHaveLength(1);
    expect(bear.alerted).toBe(false);
    const warned = w.now;
    w.heroVelocity.z = 2.5;
    w.runUntil(() => bear.state === 'chase', 5);
    expect(w.now - warned).toBeGreaterThan(1);
    expect(bear.alerted).toBe(true);
    w.heroVelocity.z = 0;
    w.runUntil(() => w.hits.length > 0, 8);
  });

  it('lets the hero go when they back off', () => {
    const w = new TestWorld();
    const bear = w.spawn('bear', 0, 11);
    w.runUntil(() => bear.state === 'warn', 2);
    w.heroVelocity.z = -4;
    w.run(4);
    expect(['idle', 'patrol']).toContain(bear.state);
    w.heroVelocity.z = 0;
    w.run(5);
    expect(w.hits).toHaveLength(0);
  });

  it('charges when struck', () => {
    const w = new TestWorld();
    const bear = w.spawn('bear', 0, 2);
    w.system.damageInArc(w.heroPosition, FORWARD, 3, 1, 10);
    expect(bear.state).toBe('chase');
  });
});

describe('stone guardian', () => {
  it('is scenery until the hero is within 5 m, then hunts', () => {
    const w = new TestWorld();
    const g = w.spawn('guardian', 0, 8);
    w.run(5);
    expect(g.state).toBe('dormant');
    expect(g.alerted).toBe(false);
    expect(g.position.distanceTo(g.home)).toBe(0);
    w.heroPosition.z += 4;
    w.run(0.1);
    expect(g.state).toBe('waking');
    w.runUntil(() => w.hits.length > 0, 12);
    expect(w.hits[0].kind).toBe('guardian');
  });

  it('wakes for a relic taken within 20 m and when struck', () => {
    const w = new TestWorld();
    const near = w.spawn('guardian', 0, 15);
    const far = w.spawn('guardian', 0, 30);
    w.system.relicTaken(w.heroPosition);
    expect(near.state).toBe('waking');
    expect(far.state).toBe('dormant');
    w.heroPosition.z = far.position.z - 1.5;
    w.system.damageInArc(w.heroPosition, FORWARD, 2.4, 1, 20);
    expect(far.state).toBe('waking');
  });

  it('ignores flares', () => {
    const w = new TestWorld();
    const g = w.spawn('guardian', 0, 4);
    w.run(2);
    w.system.scare(w.heroPosition, 20, 5);
    expect(g.state).not.toBe('flee');
  });
});

describe('yak', () => {
  it('ignores a walking hero and bolts from a sprinting one, spreading panic', () => {
    const w = new TestWorld();
    const a = w.spawn('yak', 1, 2);
    const b = w.spawn('yak', 4, 9);
    const c = w.spawn('yak', -3, 12);
    const far = w.spawn('yak', 0, 45);
    w.run(1);
    expect([a, b, c].every((y) => y.state === 'idle' || y.state === 'patrol')).toBe(true);
    w.heroSprinting = true;
    w.run(0.1);
    expect(a.state).toBe('windup');
    w.run(2);
    expect([a, b, c].every((y) => y.state === 'stampede')).toBe(true);
    expect(far.state === 'idle' || far.state === 'patrol').toBe(true);
    // The herd bolts as one, along the trail.
    expect(new Set([a.side, b.side, c.side]).size).toBe(1);
    w.heroSprinting = false;
    w.heroPosition.x = 40;
    w.run(8);
    expect([a, b, c].every((y) => y.state === 'idle' || y.state === 'patrol')).toBe(true);
    expect(a.alerted).toBe(false);
  });

  it('hurts and knocks the hero aside on contact, not every frame', () => {
    const w = new TestWorld();
    const yak = w.spawn('yak', 0.3, 12);
    yak.side = -1;
    w.system.beginAttack(yak, yak.def.attacks.stampede);
    w.run(4);
    expect(w.hits).toHaveLength(1);
    expect(w.hits[0].amount).toBe(12);
    expect(Math.abs(w.impulses[0].x)).toBeGreaterThan(3);
  });
});

describe('frost wraith and the lantern', () => {
  it('circles at the edge of the light and never enters it', () => {
    const w = new TestWorld();
    const wraith = w.spawn('wraith', 0, 16);
    w.system.setLantern(true, 7);
    w.run(20, () => expect(wraith.distance).toBeGreaterThan(6.9));
    expect(wraith.alerted).toBe(true);
    expect(wraith.distance).toBeLessThan(10);
    expect(w.hits).toHaveLength(0);
    w.system.setLantern(false, 0);
    w.runUntil(() => w.hits.length > 0, 8);
  });

  it('is driven out when the lantern is lit beside it, even mid-lunge', () => {
    const w = new TestWorld();
    const wraith = w.spawn('wraith', 0, 4);
    w.run(1 / 30);
    w.system.beginAttack(wraith, wraith.def.attacks.lunge);
    w.system.setLantern(true, 7);
    w.run(2);
    expect(w.hits).toHaveLength(0);
    expect(wraith.distance).toBeGreaterThan(6.9);
  });

  it('floats over deep water that stops the others', () => {
    const w = new TestWorld();
    w.water = (_x, z) => (z > 104 && z < 112 ? 2 : 0);
    const wraith = w.spawn('wraith', 0, 16);
    const wolf = w.spawn('wolf', 4, 16);
    w.run(8, () => expect(w.water(0, wolf.position.z)).toBe(0));
    expect(wolf.position.z).toBeGreaterThanOrEqual(112);
    expect(wraith.distance).toBeLessThan(9);
  });
});

describe('snow leopard', () => {
  it('stalks, pounces once, then withdraws before trying again', () => {
    const w = new TestWorld();
    const cat = w.spawn('leopard', 0, 20);
    w.runUntil(() => cat.state === 'stalk', 3);
    w.runUntil(() => w.hits.length === 1, 20);
    expect(w.hits[0].amount).toBe(12);
    const first = w.hits[0].time;
    w.run(2.5);
    expect(cat.distance).toBeGreaterThan(7);
    w.runUntil(() => w.hits.length === 2, 30);
    expect(w.hits[1].time - first).toBeGreaterThan(5);
  });
});

describe('crawlers', () => {
  it('attack no more than two at once', () => {
    const w = new TestWorld();
    for (let i = 0; i < 5; i++) w.spawn('crawler', i - 2, 8);
    let most = 0;
    w.run(20, () => {
      most = Math.max(most, w.system.live.filter((c) => c.busy).length);
    });
    expect(most).toBeLessThanOrEqual(2);
    expect(w.hits.length).toBeGreaterThan(3);
  });
});

describe('yeti boss', () => {
  it('uses the swing, the slam and the boulder, and speeds up below half health', () => {
    const w = new TestWorld();
    const boss = w.spawn('yeti', 0, 20, 0, true);
    const used = new Set<string>();
    const note = () => {
      if (boss.attack) used.add(boss.attack.id);
    };
    w.run(20, note);
    w.heroPosition.z -= 12;
    w.run(10, note);
    expect([...used].sort()).toEqual(['boulder', 'slam', 'swing']);
    w.heroPosition.copy(boss.position).z -= 2;
    const direction = FORWARD;
    w.system.damageInArc(w.heroPosition, direction, 4, 1.5, boss.maxHealth * 0.55);
    expect(boss.enraged).toBe(true);
    // It bellows and leaps first, then runs down a hero beyond the reach of its throws.
    w.run(6);
    w.heroPosition.z -= 34;
    let fastest = 0;
    w.run(8, () => (fastest = Math.max(fastest, boss.speed)));
    expect(fastest).toBeGreaterThan(KINDS.yeti.run * 1.3);
  });

  it('only flinches at a flare while others flee and come back', () => {
    const w = new TestWorld();
    const boss = w.spawn('yeti', 0, 8, 0, true);
    const wolf = w.spawn('wolf', 3, 8);
    w.run(3);
    w.system.scare(w.heroPosition, 20, 4);
    expect(boss.state).toBe('stagger');
    w.run(3);
    expect(wolf.state).toBe('flee');
    expect(wolf.alerted).toBe(false);
    expect(wolf.distance).toBeGreaterThan(18);
    expect(boss.state).not.toBe('stagger');
    w.run(6);
    expect(wolf.alerted).toBe(true);
  });
});

describe('general rules', () => {
  it('every kind can find and hurt a hero who stands still nearby', () => {
    for (const kind of ['yeti', 'wraith', 'guardian', 'crawler', 'leopard', 'wolf', 'bear'] as const) {
      const w = new TestWorld();
      w.spawn(kind, 1, 4.5);
      w.runUntil(() => w.hits.length > 0, 25);
      expect(w.hits[0].kind).toBe(kind);
    }
  });

  it('backs off and stops attacking when the hero is down', () => {
    const w = new TestWorld();
    for (const kind of ['wolf', 'yeti', 'crawler', 'wraith'] as const) w.spawn(kind, 1, 5);
    w.run(4);
    const before = w.hits.length;
    w.heroDown = true;
    w.run(5);
    expect(w.hits.length).toBe(before);
    for (const c of w.system.live) {
      expect(c.alerted).toBe(false);
      expect(c.distance).toBeGreaterThan(7);
    }
    w.heroDown = false;
    w.run(1.2);
    expect(w.hits.length).toBe(before);
  });

  it('gives up when the hero is far, and is removed quietly when left behind', () => {
    const w = new TestWorld();
    const wolf = w.spawn('wolf', 0, 10);
    w.run(3);
    expect(wolf.alerted).toBe(true);
    w.heroPosition.z += 90;
    w.run(2.5);
    expect(wolf.alerted).toBe(false);
    w.heroPosition.z += 60;
    const events = w.log.length;
    w.run(0.2);
    expect(w.system.live).toHaveLength(0);
    expect(w.log.length).toBe(events);
  });

  it('announces each creature once and alerts once', () => {
    const w = new TestWorld();
    w.spawn('wolf', 0, 10);
    w.run(15);
    expect(w.events('spawned')).toHaveLength(1);
    expect(w.events('alert')).toHaveLength(1);
  });

  it('keeps the same list object and empties it on clear', () => {
    const w = new TestWorld();
    const list = w.system.live;
    w.spawn('wolf', 0, 10);
    w.run(1);
    expect(w.system.live).toBe(list);
    w.system.clear();
    expect(list).toHaveLength(0);
  });

  it('plays out identically for the same seed', () => {
    const play = (seed: number) => {
      const w = new TestWorld();
      w.seed = seed;
      for (const kind of Object.keys(KINDS) as (keyof typeof KINDS)[]) w.spawn(kind, w.system.live.length * 2 - 7, 12, 0.5);
      w.run(12);
      return JSON.stringify([w.hits, w.system.live.map((c) => [c.kind, c.state, c.position.x, c.position.z])]);
    };
    expect(play(9)).toBe(play(9));
    expect(play(9)).not.toBe(play(10));
  });

  it('stays inside the trail bounds', () => {
    const w = new TestWorld();
    w.halfWidth = 10;
    w.heroPosition.x = 9;
    for (let i = 0; i < 3; i++) w.spawn('wolf', -3 - i, 5);
    w.run(15, () => {
      for (const c of w.system.live) expect(Math.abs(c.position.x)).toBeLessThan(10.2);
    });
  });
});
