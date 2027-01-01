/**
 * Joins the meta layer to the running game: one layer for the life of the page, fed by the
 * game's own events. Everyone else reaches it as `ctx.progress`.
 */
import type { GameContext, GameEvents } from '../core/types';
import { localDay, type LocalDay } from './day';
import { META_EVENTS, type MetaEvents } from './events';
import { createMeta, type MetaLayer, type RunReport } from './index';
import { metaStrings } from './strings';

export interface Progress extends MetaLayer {
  /** What the run that just ended was worth; null while a run is on and before the first one. */
  readonly report: RunReport | null;
  /** The device's own date, for `camp` and `reroll`. */
  today(): LocalDay;
}

/** Create it before the interface, so that the report is there when the interface hears of the end. */
export function connectProgress(ctx: Pick<GameContext, 'save' | 'events' | 'i18n'>, clock: () => Date = () => new Date()): Progress {
  ctx.i18n.register('en', metaStrings.en);
  ctx.i18n.register('hi', metaStrings.hi);
  const today = () => localDay(clock());
  const layer = createMeta(ctx.save, today());
  let report: RunReport | null = null;
  for (const name of META_EVENTS) {
    ctx.events.on(name as keyof GameEvents, (payload) => layer.onEvent(name, payload as MetaEvents[typeof name]));
  }
  ctx.events.on('run:started', () => (report = null));
  ctx.events.on('run:ended', ({ result }) => (report = layer.endRun(result, today())));
  return {
    ...layer,
    get report() {
      return report;
    },
    get equipped() {
      return layer.equipped;
    },
    today,
  };
}
