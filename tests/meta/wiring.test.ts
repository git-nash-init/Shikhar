/** The wiring of docs/RETENTION.md, tried on the real gameplay module and event bus. */
import * as THREE from 'three';
import { expect, it } from 'vitest';
import type { GameEvents } from '../../src/core/types';
import { META_EVENTS, createMeta, type MetaEvents, type RunReport } from '../../src/meta';
import { harness } from '../gameplay/fakes';
import { DAY } from './helpers';

it('scores a run of the real game through its own events', () => {
  const { ctx, gameplay, player, start, step } = harness();
  const meta = createMeta(ctx.save, DAY);
  let report: RunReport | null = null;
  for (const name of META_EVENTS) {
    ctx.events.on(name as keyof GameEvents, (payload) => meta.onEvent(name, payload as MetaEvents[typeof name]));
  }
  ctx.events.on('run:ended', ({ result }) => (report = meta.endRun(result, DAY)));
  const play = (seconds: number) => {
    for (let t = 0; t < seconds; t += 1 / 30) {
      meta.update(1 / 30);
      step(1 / 30);
    }
  };

  start();
  expect(meta.hud.active).toBe(true);
  ctx.events.emit('creature:died', { kind: 'wolf', position: new THREE.Vector3(0, 0, 10) });
  play(1);
  ctx.events.emit('thrill:nearMiss', { source: 'wolf' });
  gameplay.damagePlayer(5, 'wolf');
  player.position.z = 405;
  play(0.2);
  expect(meta.hud.score).toBeGreaterThan(0);

  const before = ctx.save.data.stones;
  const banked = gameplay.finalizeRun('died');
  expect(report!.score).toBeGreaterThan(405);
  expect(report!.breakdown.map((b) => b.group)).toEqual(expect.arrayContaining(['trail', 'fight', 'nerve', 'pace']));
  expect(report!.medals).toEqual([]);
  expect(ctx.save.data.stones).toBe(before + banked.stones + report!.stones.total);
  expect(meta.hud.active).toBe(false);
});
