import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { TestWorld } from '../creatures/helpers';
import type { HeroTarget } from '../../src/creatures/system';
import type { Creature } from '../../src/creatures/creature';
import type { AttackDef } from '../../src/creatures/kinds';

type Mate = { -readonly [K in keyof HeroTarget]: HeroTarget[K] };
const mate = (slot: number, x: number, z: number): Mate => ({ slot, position: new THREE.Vector3(x, 0, z), velocity: new THREE.Vector3(), sprinting: false, down: false, light: 0 });

class SharedWorld extends TestWorld {
  slot = 0;
  keepIds = true;
  others: Mate[] = [];
  blows: { id: number; attack: string; target: number }[] = [];
  left: number[] = [];
  healthScale = (boss: boolean) => (boss ? 1.7 : 1.5);
  struck = (c: Creature, a: AttackDef) => void this.blows.push({ id: c.id, attack: a.id, target: c.target });
  gone = (c: Creature) => void this.left.push(c.id);
}

describe('creatures among several heroes', () => {
  it('go for the nearest, and leave the other alone', () => {
    const w = new SharedWorld();
    w.others = [mate(1, 20, 100)];
    const wolf = w.spawn('wolf', 18, 6);
    w.runUntil(() => w.blows.length > 0);
    expect(wolf.target).toBe(1);
    // The blow is for the teammate's own game to judge: nothing is taken from anyone here.
    expect(w.hits).toHaveLength(0);
  });

  it('judge a blow only against the own hero', () => {
    const w = new SharedWorld();
    w.others = [mate(1, 30, 100)];
    w.spawn('wolf', 0, 6);
    w.runUntil(() => w.hits.length > 0);
    expect(w.blows.every((b) => b.target === 0)).toBe(true);
  });

  it('stay with the one they picked for a while, and turn to whoever strikes them', () => {
    const w = new SharedWorld();
    const other = mate(1, 9, 100);
    w.others = [other];
    const bear = w.spawn('bear', 4, 9);
    w.run(0.2);
    expect(bear.target).toBe(0);
    other.position.set(4, 0, 107);
    w.run(1);
    expect(bear.target).toBe(0);
    bear.setState('chase', 1);
    bear.attack = null;
    w.system.strikeIds([bear.id], 5, 0, 1, 1);
    expect(bear.target).toBe(1);
    expect(bear.health).toBe(bear.maxHealth - 5);
  });

  it('leave those who are down and go on to those who stand', () => {
    const w = new SharedWorld();
    const other = mate(1, 12, 100);
    w.others = [other];
    const wolf = w.spawn('wolf', 11, 4);
    w.run(0.5);
    expect(wolf.target).toBe(1);
    other.down = true;
    w.runUntil(() => wolf.target === 0, 8);
    w.runUntil(() => w.hits.length > 0);
  });

  it('a number is never used twice in a run', () => {
    const w = new SharedWorld();
    const first = w.spawn('wolf', 0, 20);
    w.system.clear();
    const second = w.spawn('wolf', 0, 20);
    expect(second.id).toBeGreaterThan(first.id);
    expect(w.left).toEqual([first.id]);
  });

  it('are tougher for a party, and as ever for one', () => {
    const w = new SharedWorld();
    const alone = new TestWorld();
    expect(w.spawn('wolf', 0, 9).maxHealth).toBe(Math.round(alone.spawn('wolf', 0, 9).maxHealth * 1.5));
    expect(w.spawn('yeti', 0, 9, 0, true).maxHealth).toBe(Math.round(alone.spawn('yeti', 0, 9, 0, true).maxHealth * 1.7));
  });

  it('only leave when the last hero is past them', () => {
    const w = new SharedWorld();
    w.others = [mate(1, 0, 100)];
    w.heroPosition.z = 300;
    const c = w.system.spawn('wolf', new THREE.Vector3(0, 0, 110), 0, false);
    w.run(0.3);
    expect(c.removed).toBe(false);
  });
});
