import { describe, expect, it } from 'vitest';
import type { HudState } from '../../src/meta';
import { ACTIONS, FLOW, FLOW_STEPS, GRADES, SCORE_GROUPS, gradeFor } from '../../src/meta/tables';
import { quick, result, setup, start, DAY } from './helpers';

const pops = (hud: HudState) => hud.pops.filter((p) => p.seq > 0).sort((a, b) => a.seq - b.seq);

describe('flow', () => {
  it('rises with skilled play and names each step', () => {
    const { meta } = setup();
    start(meta);
    expect(meta.hud.multiplier).toBe(1);
    const seen = new Set([1]);
    for (let i = 0; i < 16; i++) {
      meta.onEvent('creature:died', { kind: 'bear' });
      seen.add(meta.hud.multiplier);
    }
    for (let i = 0; i < 8; i++) {
      meta.onEvent('thrill:nearMiss', { source: 'wolf' });
      seen.add(meta.hud.multiplier);
    }
    expect([...seen]).toEqual([1, 2, 3, 4, 5]);
    expect(pops(meta.hud).some((p) => p.kind === 'stepUp' && p.key === 'meta.flow.5')).toBe(true);
  });

  it('holds for the grace time, then falls; slower while the hero keeps moving', () => {
    const fall = (moving: boolean) => {
      const { meta } = setup();
      start(meta);
      meta.onEvent('item:collected', { kind: 'relic', amount: 1 });
      const top = meta.hud.flow;
      for (let t = 0; t < FLOW.grace - 0.2; t += 0.1) meta.update(0.1);
      expect(meta.hud.flow).toBe(top);
      for (let t = 0; t < 4; t += 0.1) {
        if (moving) meta.onEvent('player:step', {});
        meta.update(0.1);
      }
      return top - meta.hud.flow;
    };
    expect(fall(false)).toBeGreaterThan(5);
    expect(fall(true)).toBeCloseTo(fall(false) * FLOW.strideDecay, 1);
  });

  it('a hit costs one step, never all, and a pack bites once', () => {
    const { meta } = setup();
    start(meta);
    for (let i = 0; i < 12; i++) meta.onEvent('creature:died', { kind: 'wolf' });
    for (let i = 0; i < 2; i++) meta.onEvent('creature:died', { kind: 'bear' });
    const before = meta.hud.multiplier;
    expect(before).toBe(4);
    meta.update(2);
    meta.onEvent('player:damaged', { amount: 8, source: 'wolf' });
    meta.onEvent('player:damaged', { amount: 8, source: 'wolf' });
    expect(meta.hud.multiplier).toBe(before - 1);
    expect(meta.hud.flow).toBeGreaterThan(FLOW_STEPS[before - 2].from);
    meta.update(FLOW.hitGrace);
    meta.onEvent('player:damaged', { amount: 8, source: 'wolf' });
    expect(meta.hud.multiplier).toBe(before - 2);
  });

  it('cold is not a hit', () => {
    const { meta } = setup();
    start(meta);
    for (let i = 0; i < 5; i++) meta.onEvent('item:collected', { kind: 'stone', amount: 2 });
    const { flow, chain } = meta.hud;
    meta.onEvent('player:damaged', { amount: 3, source: 'cold' });
    expect([meta.hud.flow, meta.hud.chain]).toEqual([flow, chain]);
  });

  it('a banked token saves flow and chain once', () => {
    const { meta } = setup();
    start(meta);
    meta.update(2);
    for (let i = 0; i < 3; i++) meta.onEvent('thrill:nearMiss', { source: 'yeti' });
    meta.onEvent('item:collected', { kind: 'stone', amount: 1 });
    expect(meta.hud.token).toBe(1);
    const { multiplier } = meta.hud;
    expect(multiplier).toBeGreaterThan(1);
    meta.onEvent('player:damaged', { amount: 20, source: 'yeti' });
    expect([meta.hud.multiplier, meta.hud.token, meta.hud.chain]).toEqual([multiplier, 0, 1]);
    meta.update(2);
    meta.onEvent('player:damaged', { amount: 20, source: 'yeti' });
    expect([meta.hud.multiplier, meta.hud.chain]).toEqual([multiplier - 1, 0]);
  });

  it('chains grow with stones, live on through other feats and break with time', () => {
    const { meta } = setup();
    start(meta);
    meta.onEvent('item:collected', { kind: 'stone', amount: 2 });
    meta.update(FLOW.chainWindow - 1);
    meta.onEvent('creature:died', { kind: 'crawler' });
    meta.update(FLOW.chainWindow - 1);
    meta.onEvent('item:collected', { kind: 'stone', amount: 2 });
    expect(meta.hud.chain).toBe(2);
    meta.update(FLOW.chainWindow + 0.1);
    expect(meta.hud.chain).toBe(0);
  });

  it('stops while the hero is down, and starts again from nothing after a revive', () => {
    const { meta } = setup();
    start(meta);
    for (let i = 0; i < 4; i++) meta.onEvent('item:collected', { kind: 'relic', amount: 1 });
    meta.onEvent('player:died', { cause: 'wolf' });
    expect(meta.hud.flow).toBe(0);
    const { score } = meta.hud;
    meta.onEvent('run:revived', {});
    meta.onEvent('item:collected', { kind: 'stone', amount: 1 });
    expect(meta.hud.score).toBe(score + ACTIONS.stone.points);
  });
});

describe('points', () => {
  it('pays through the multiplier, and the breakdown adds up', () => {
    const { meta } = setup();
    const r = quick(meta, DAY, { outcome: 'summit', distance: 1200, relics: 1 }, () => {
      for (let i = 0; i < 30; i++) meta.onEvent('item:collected', { kind: 'stone', amount: 2 });
      for (let i = 0; i < 5; i++) meta.onEvent('creature:died', { kind: 'wraith' });
      meta.onEvent('item:collected', { kind: 'relic', amount: 1 });
    });
    expect(r.breakdown.reduce((sum, b) => sum + b.points, 0)).toBe(r.score);
    expect(r.flowBonus).toBeGreaterThan(0);
    expect(r.breakdown.every((b) => SCORE_GROUPS.includes(b.group))).toBe(true);
    expect(r.longestChain).toBe(30);
  });

  it('repeating one trick on the spot soon pays little', () => {
    const { meta } = setup();
    start(meta);
    const gain = () => {
      const before = meta.hud.score / 1;
      meta.onEvent('thrill:nearMiss', { source: 'yeti' });
      return (meta.hud.score - before) / meta.hud.multiplier;
    };
    const first = gain();
    for (let i = 0; i < ACTIONS.perfectDodge.full; i++) gain();
    expect(gain()).toBe(first * FLOW.repeatShare);
  });

  it('credits an obstacle that woke and did no harm, once', () => {
    const { meta } = setup();
    start(meta);
    meta.onEvent('hazard:triggered', { kind: 'spikeTrap' });
    meta.onEvent('hazard:triggered', { kind: 'spikeTrap' });
    meta.update(FLOW.hazardSettle + 0.1);
    expect(meta.hud.score).toBe(ACTIONS.hazard.points);
    meta.onEvent('hazard:triggered', { kind: 'rockfall' });
    meta.update(1);
    meta.onEvent('player:damaged', { amount: 9, source: 'rockfall' });
    meta.update(FLOW.hazardSettle + 0.1);
    expect(meta.hud.score).toBe(ACTIONS.hazard.points);
    // The explicit event takes over from the guess.
    meta.onEvent('hazard:cleared', { kind: 'rockfall', untouched: true });
    const { score } = meta.hud;
    expect(score).toBeGreaterThan(ACTIONS.hazard.points);
    meta.onEvent('hazard:triggered', { kind: 'icicles' });
    meta.update(FLOW.hazardSettle + 0.1);
    expect(meta.hud.score).toBe(score);
  });

  it('waiting beside a trap that arms itself again does not finish a mission', () => {
    const { meta, state } = setup();
    quick(meta, DAY, {}, () => {
      for (let i = 0; i < 100; i++) {
        meta.onEvent('hazard:triggered', { kind: 'spikeTrap' });
        meta.update(FLOW.hazardSettle + 0.1);
      }
    });
    expect(state().life.hazardsCleared).toBe(ACTIONS.hazard.full);
  });

  it('rewards a clean, fast stage', () => {
    const { meta, state } = setup();
    quick(meta, DAY, {}, () => {
      meta.update(60);
      meta.onEvent('checkpoint:reached', { index: 1 });
      meta.onEvent('run:stageEntered', { index: 1, biome: 'forest' });
      meta.onEvent('player:damaged', { amount: 9, source: 'bear' });
      meta.update(400);
      meta.onEvent('checkpoint:reached', { index: 2 });
    });
    expect(state().life).toMatchObject({ stages: 2, cleanStages: 1, fastStages: 1 });
  });

  it('S asks for the pass as well as the points', () => {
    expect(gradeFor('route1', 1e6, false)).toBe('A');
    expect(gradeFor('route1', 1e6, true)).toBe('S');
    expect(gradeFor('route1', 0, false)).toBe('D');
    expect(GRADES).toHaveLength(5);
  });
});

describe('medals', () => {
  it('gives each for its feat', () => {
    const { meta } = setup();
    const r = quick(meta, DAY, { outcome: 'summit', distance: 1200, relics: 2 }, () => {
      meta.onEvent('run:layout', { relics: 2 });
      for (let i = 0; i < 2; i++) meta.onEvent('item:collected', { kind: 'relic', amount: 1 });
      for (let i = 0; i < 25; i++) meta.onEvent('item:collected', { kind: 'stone', amount: 1 });
      for (let i = 0; i < 12; i++) meta.onEvent('thrill:nearMiss', { source: 'yak' });
      for (const kind of ['stampede', 'rockslide'] as const) {
        meta.onEvent('setPiece:started', { kind });
        meta.onEvent('setPiece:ended', { kind, survived: true });
      }
      for (let i = 0; i < 40; i++) {
        meta.update(1);
        meta.onEvent('item:collected', { kind: 'stone', amount: 1 });
      }
      meta.onEvent('thrill:cinematic', { kind: 'bossIntro' });
      meta.onEvent('thrill:cinematic', { kind: 'bossDown' });
      meta.onEvent('creature:died', { kind: 'yeti' });
    });
    expect(r.medals.map((m) => m.id).sort()).toEqual(
      ['allRelics', 'cleanStage', 'closeShave', 'fever', 'flawlessBoss', 'pacifist', 'steadfast', 'swift', 'unbroken', 'untouched'],
    );
  });

  it('withholds them otherwise', () => {
    const { meta } = setup();
    const r = quick(meta, DAY, { outcome: 'summit', distance: 1200 }, () => {
      meta.update(2);
      meta.onEvent('thrill:cinematic', { kind: 'bossIntro' });
      meta.onEvent('player:damaged', { amount: 24, source: 'yeti' });
      meta.onEvent('thrill:cinematic', { kind: 'bossDown' });
      meta.onEvent('creature:died', { kind: 'wolf' });
      meta.onEvent('creature:died', { kind: 'yeti' });
      meta.update(400);
    });
    expect(r.medals).toEqual([]);
    expect(r.nearMisses.map((l) => l.key)).toContain('meta.near.untouched');
  });
});

describe('hot path', () => {
  it('reuses its pops and its state object', () => {
    const { meta } = setup();
    start(meta);
    const { hud } = meta;
    const list = hud.pops;
    const slots = [...list];
    const stone = { kind: 'stone', amount: 1 } as const;
    const wolf = { source: 'wolf' } as const;
    const crack = { kind: 'crevasse' } as const;
    for (let i = 0; i < 200_000; i++) {
      meta.update(1 / 60);
      if (i % 7 === 0) meta.onEvent('item:collected', stone);
      if (i % 31 === 0) meta.onEvent('thrill:nearMiss', wolf);
      if (i % 53 === 0) meta.onEvent('hazard:triggered', crack);
    }
    expect(meta.hud).toBe(hud);
    expect(hud.pops).toBe(list);
    expect(list.length).toBe(slots.length);
    slots.forEach((slot, i) => expect(list[i]).toBe(slot));
    expect(hud.popCount).toBeGreaterThan(slots.length);
  });

  it('ignores events and nonsense outside a run', () => {
    const { meta } = setup();
    meta.onEvent('creature:died', { kind: 'wolf' });
    meta.update(1);
    expect(meta.hud.score).toBe(0);
    start(meta);
    meta.update(Number.NaN);
    meta.update(-1);
    meta.onEvent('creature:died', { kind: 'dragon' as never });
    meta.onEvent('item:collected', { kind: 'stone', amount: Number.NaN });
    expect(Number.isFinite(meta.hud.score)).toBe(true);
    expect(meta.endRun(result(), 'not a date').score).toBeGreaterThan(0);
  });
});
