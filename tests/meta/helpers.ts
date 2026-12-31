import { SaveStore, type SaveData } from '../../src/core/save';
import type { RouteId, RunResult } from '../../src/core/types';
import { createMeta, type MetaLayer } from '../../src/meta';
import { dayNumber, dayText } from '../../src/meta/day';
import type { MetaState } from '../../src/meta/state';

export const DAY = '2026-03-02'; // a Monday

export function after(days: number, from = DAY): string {
  return dayText(dayNumber(from)! + days);
}

export function setup(opts: { data?: Partial<SaveData>; slot?: unknown; day?: string } = {}) {
  const save = new SaveStore(null);
  Object.assign(save.data, opts.data);
  if (opts.slot !== undefined) save.data.modules.meta = opts.slot;
  const meta = createMeta(save, opts.day ?? DAY);
  const state = () => save.data.modules.meta as MetaState;
  return { save, meta, state };
}

export function result(over: Partial<RunResult> = {}): RunResult {
  return {
    outcome: 'died', cause: 'wolf', routeId: 'route1', seed: 7, daily: false, characterId: 'tara', elapsed: 120, distance: 500, progress: 0.4,
    stageReached: 1, stones: 20, relics: 0, kills: 0, journalPages: [], score: 0, isBest: false, newUnlocks: [], ...over,
  };
}

export function start(meta: MetaLayer, routeId: RouteId = 'route1', seed = 7, daily = false): void {
  meta.onEvent('run:started', { plan: { routeId, seed, daily } });
  meta.onEvent('run:stageEntered', { index: 0, biome: 'valley' });
}

/** A short finished run. */
export function quick(meta: MetaLayer, day: string, over: Partial<RunResult> = {}, during: () => void = () => {}) {
  start(meta, over.routeId, over.seed, over.daily);
  meta.update(1);
  during();
  if (over.outcome === 'summit') meta.onEvent('run:summit', {});
  return meta.endRun(result(over), day);
}
