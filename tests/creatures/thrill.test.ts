import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { PHASE_ATTACKS, PHASE_HASTE, bossPhase, chooseBossAttack, INTRO_SECONDS, OPENING_BONUS, PHASE_OPENER, TURNING_ARMOUR } from '../../src/creatures/boss';
import { KINDS, MIN_HEAVY_WINDUP, windupTime, PERFECT_MARGIN, PERFECT_WINDOW, isPerfectDodge } from '../../src/creatures/kinds';
import type { Creature } from '../../src/creatures/creature';
import { TestWorld } from './helpers';

class ThrillWorld extends TestWorld {
  perfect: { time: number; kind: string }[] = [];
  moments: { kind: string; seconds: number; time: number }[] = [];
  bridge: ((x: number, z: number) => boolean) | null = null;
  perfectDodge(c: Creature): void {
    this.perfect.push({ time: this.now, kind: c.kind });
  }
  bossMoment(kind: string, _c: Creature, seconds: number): void {
    this.moments.push({ kind, seconds, time: this.now });
  }
  onBridge(x: number, z: number): boolean {
    return this.bridge?.(x, z) ?? false;
  }
}

describe('perfect dodge', () => {
  it('counts only a dodge begun in the last moment, near the blow', () => {
    expect(isPerfectDodge(10, 10, 0)).toBe(true);
    expect(isPerfectDodge(10, 10 + PERFECT_WINDOW - 0.01, PERFECT_MARGIN)).toBe(true);
    expect(isPerfectDodge(10, 10 + PERFECT_WINDOW + 0.01, 0)).toBe(false);
    expect(isPerfectDodge(10, 9.9, 0)).toBe(false);
    expect(isPerfectDodge(10, 10.1, PERFECT_MARGIN + 0.1)).toBe(false);
  });

  const maul = (lateBy: number) => {
    const w = new ThrillWorld();
    const bear = w.spawn('bear', 0, 2.5);
    bear.alerted = bear.noticed = true;
    bear.setState('chase');
    w.system.beginAttack(bear, bear.def.attacks.maul);
    const total = bear.stateSpan + bear.def.attacks.maul.travel;
    const start = w.now;
    let done = false;
    w.runUntil(() => bear.state === 'recover', 5, () => {
      const t = w.now - start;
      if (!done && t >= total - lateBy) {
        done = true;
        w.system.heroDodged();
      }
      w.heroInvulnerable = done && t < total - lateBy + 0.44;
    });
    return w;
  };

  it('is reported once for a blow slipped at the end of the wind-up', () => {
    const w = maul(0.2);
    expect(w.hits).toHaveLength(0);
    expect(w.perfect).toEqual([{ time: expect.any(Number), kind: 'bear' }]);
  });

  it('is not reported when the dodge came early or not at all', () => {
    const early = maul(0.8);
    expect(early.perfect).toHaveLength(0);
    const none = maul(-9);
    expect(none.perfect).toHaveLength(0);
    expect(none.hits).toHaveLength(1);
  });
});

describe('boss phases', () => {
  it('turns at two thirds and one third', () => {
    expect([1, 0.67, 0.66, 0.34, 0.33, 0].map((h) => bossPhase(h * 100, 100))).toEqual([0, 0, 1, 1, 2, 2]);
  });

  it('only ever picks what the phase allows, never the same special twice when another fits', () => {
    for (const phase of [0, 1, 2] as const) {
      const seen = new Set<string>();
      for (let d = 0.5; d < 30; d += 0.5) {
        for (let roll = 0; roll < 1; roll += 0.1) {
          for (const specialReady of [true, false]) {
            const id = chooseBossAttack({ phase, distance: d, facing: 1, specialReady, closing: 5, previous: 'swing', roll });
            if (id) seen.add(id);
          }
        }
      }
      expect([...seen].sort()).toEqual([...PHASE_ATTACKS[phase]].sort());
    }
    for (let roll = 0; roll < 1; roll += 0.1) {
      expect(chooseBossAttack({ phase: 2, distance: 4, facing: 1, specialReady: true, closing: 0, previous: 'roar', roll })).toBe('slam');
    }
  });

  it('introduces itself once and holds everything still meanwhile', () => {
    const w = new ThrillWorld();
    const boss = w.spawn('yeti', 0, 20, 0, true);
    const wolf = w.spawn('wolf', 3, 5);
    w.run(INTRO_SECONDS - 0.1);
    expect(w.moments).toEqual([{ kind: 'bossIntro', seconds: INTRO_SECONDS, time: expect.any(Number) }]);
    expect(w.hits).toHaveLength(0);
    expect(boss.distance).toBeGreaterThan(19);
    expect(wolf.busy).toBe(false);
    w.run(10);
    expect(w.moments).toHaveLength(1);
    expect(boss.distance).toBeLessThan(19);
  });

  it('keeps a readable wind-up in every phase and reports its fall', () => {
    const w = new ThrillWorld();
    const boss = w.spawn('yeti', 0, 12, 1, true);
    const used = new Set<string>();
    const shortest = new Map<string, number>();
    const forward = new THREE.Vector3(0, 0, 1);
    for (const left of [0.5, 0.2]) {
      boss.health = boss.maxHealth * left + 1;
      w.heroPosition.copy(boss.position).z -= 2;
      w.system.damageInArc(w.heroPosition, forward, 4, 3, 1.1);
      for (let i = 0; i < 24; i++) {
        // The hero keeps changing range so that every attack gets its turn.
        const d = [3, 6, 11, 16][i % 4];
        w.heroPosition.set(boss.position.x, 0, boss.position.z - d);
        w.run(2.5, () => {
          if (boss.attack && boss.state === 'windup') {
            used.add(boss.attack.id);
            shortest.set(boss.attack.id, Math.min(shortest.get(boss.attack.id) ?? 9, boss.stateSpan));
          }
        });
      }
    }
    for (const id of ['leapSlam', 'volley', 'roar']) expect(used).toContain(id);
    for (const span of shortest.values()) expect(span).toBeGreaterThanOrEqual(MIN_HEAVY_WINDUP);
    w.heroPosition.copy(boss.position).z -= 2;
    w.system.damageInArc(w.heroPosition, forward, 4, 3, 9999);
    expect(w.moments.at(-1)?.kind).toBe('bossDown');
  });

  it('a braced hero stands through the roar, a moving one is thrown', () => {
    const hits = [0, 2].map((speed) => {
      const w = new ThrillWorld();
      const boss = w.spawn('yeti', 0, 5, 0, true);
      w.system.beginAttack(boss, boss.def.attacks.roar);
      w.heroVelocity.set(speed, 0, 0);
      w.runUntil(() => boss.state === 'recover', 5);
      return w.hits.length;
    });
    expect(hits).toEqual([0, 1]);
  });

  it('takes more from blows that land while it recovers', () => {
    const w = new ThrillWorld();
    const boss = w.spawn('yeti', 0, 2, 0, true);
    const dir = new THREE.Vector3(0, 0, 1);
    boss.setState('chase');
    w.system.damageInArc(w.heroPosition, dir, 4, 3, 10);
    const plain = boss.maxHealth - boss.health;
    boss.attack = boss.def.attacks.swing;
    boss.setState('recover', 1);
    const before = boss.health;
    w.system.damageInArc(w.heroPosition, dir, 4, 3, 10);
    expect(before - boss.health).toBeCloseTo(plain * OPENING_BONUS);
  });
});

describe('fair warning', () => {
  it('gives at least 0.8 s from the start of any attack to its blow, in every phase', () => {
    for (const kind of Object.values(KINDS)) {
      for (const attack of Object.values(kind.attacks)) {
        for (const haste of kind.kind === 'yeti' ? PHASE_HASTE : [1]) {
          expect(windupTime(attack, haste) + (attack.travel ?? 0), `${kind.kind} ${attack.id}`).toBeGreaterThanOrEqual(0.8);
        }
      }
    }
  });
});

describe('a turn of the boss fight', () => {
  it('opens each phase with its new attack, and is no free kill while it bellows', () => {
    const w = new ThrillWorld();
    const boss = w.spawn('yeti', 0, 2, 0, true);
    const dir = new THREE.Vector3(0, 0, 1);
    boss.setState('chase');
    for (const phase of [1, 2] as const) {
      boss.health = boss.maxHealth * (phase === 1 ? 0.66 : 0.33) + 1;
      w.heroPosition.copy(boss.position).z -= 2;
      w.system.damageInArc(w.heroPosition, dir, 4, 3, 5);
      expect(boss.phase).toBe(phase);
      expect(boss.state).toBe('alert');
      const before = boss.health;
      w.system.damageInArc(w.heroPosition, dir, 4, 3, 10);
      expect(before - boss.health).toBeCloseTo(10 * TURNING_ARMOUR);
      // A flurry of blows, or even a flare, does not make it forget.
      for (let i = 0; i < 12; i++) w.system.damageInArc(w.heroPosition, dir, 4, 3, 10);
      expect(boss.state).toBe('alert');
      if (phase === 2) w.system.scare(w.heroPosition, 20, 4);
      let next = '';
      w.run(4, () => (next ||= boss.attack?.id ?? ''));
      expect(next).toBe(PHASE_OPENER[phase]);
      boss.setState('chase');
    }
  });
});

describe('bridges', () => {
  it('no creature steps onto one or strikes a hero crossing it', () => {
    for (const kind of ['wolf', 'bear', 'leopard', 'crawler', 'wraith'] as const) {
      const w = new ThrillWorld();
      w.bridge = (x, z) => Math.abs(z - 100) < 9 && Math.abs(x) < 2.4;
      const c = w.spawn(kind, 0, 12);
      c.alerted = c.noticed = true;
      c.setState('chase');
      w.run(8, () => expect(w.bridge!(c.position.x, c.position.z)).toBe(false));
      expect(w.hits).toHaveLength(0);
      // Off the bridge the fight is on again.
      w.heroPosition.set(0, 0, 114);
      w.run(12);
      expect(w.hits.length + w.events('attack').length).toBeGreaterThan(0);
    }
  });
});
