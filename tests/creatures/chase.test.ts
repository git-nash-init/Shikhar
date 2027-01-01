import { describe, expect, it } from 'vitest';
import type { CreatureKind } from '../../src/core/types';
import { KINDS } from '../../src/creatures/kinds';
import { HERO, STAMPEDE } from '../../src/gameplay/setPieces/plan';
import { MOVE } from '../../src/player/movement';
import { TestWorld } from './helpers';

/** Hits taken in `seconds` by a hero who runs straight on at `speed` with the creature `behind` metres back. */
function chased(kind: CreatureKind, speed: number, seconds: number, behind = 9): { hits: number; gap: number; alerted: boolean } {
  let hits = 0;
  let gap = 0;
  let alerted = false;
  for (let seed = 1; seed <= 6; seed++) {
    const w = new TestWorld();
    w.seed = seed;
    w.maxZ = 2000;
    const c = w.spawn(kind, 0, -behind);
    c.alerted = true;
    w.heroVelocity.set(0, 0, speed);
    w.run(seconds);
    hits += w.hits.length;
    gap += c.distance / 6;
    alerted ||= c.alerted && c.distance < c.def.giveUp;
  }
  return { hits: hits / 6, gap, alerted };
}

describe('chasing a running hero', () => {
  it('uses the speeds the player really has', () => {
    expect(HERO.walk).toBe(MOVE.walkSpeed);
    expect(HERO.sprint).toBe(MOVE.sprintSpeed);
  });

  it('a wolf and a leopard run down someone who only runs', () => {
    expect(KINDS.wolf.run).toBeGreaterThan(HERO.sprint);
    expect(KINDS.leopard.run).toBeGreaterThan(HERO.sprint);
    for (const kind of ['wolf', 'leopard'] as const) expect(chased(kind, HERO.walk, 15).hits, kind).toBeGreaterThanOrEqual(1);
  });

  it('a sprint gets clear of a single wolf for as long as the breath lasts', () => {
    expect(chased('wolf', HERO.sprint, 9).hits).toBeLessThan(chased('wolf', HERO.walk, 9).hits);
  });

  it('bears and crawlers are faster than a run, slower than a sprint, and lose a sprinter', () => {
    for (const kind of ['bear', 'crawler'] as const) {
      expect(KINDS[kind].run).toBeGreaterThan(HERO.walk);
      expect(KINDS[kind].run).toBeLessThan(HERO.sprint);
      const r = chased(kind, HERO.sprint, 9);
      expect(r.hits, kind).toBe(0);
      expect(r.alerted, kind).toBe(false);
    }
  });

  it('a driven herd reaches a runner, and leaves time to step aside', () => {
    const contact = (from: number, speed: number) => {
      const w = new TestWorld();
      w.maxZ = 2000;
      w.heroPosition.z = 300;
      const yak = w.spawn('yak', 0, from);
      w.heroVelocity.set(0, 0, speed);
      w.run(STAMPEDE.warning);
      w.system.scare(w.heroPosition.clone().setZ(300 + from + Math.sign(from) * 12), 26, STAMPEDE.seconds);
      return STAMPEDE.warning + w.runUntil(() => Math.abs(yak.position.z - w.heroPosition.z) < 2, 20);
    };
    const aside = HERO.react + STAMPEDE.clear / HERO.walk;
    for (const speed of [0, HERO.walk]) {
      for (const from of [STAMPEDE.ahead, -STAMPEDE.behind]) expect(contact(from, speed)).toBeGreaterThan(aside + 1.5);
    }
    expect(contact(-STAMPEDE.behind, HERO.walk)).toBeLessThan(STAMPEDE.seconds);
  });
});
