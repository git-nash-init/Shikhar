/**
 * Story content owner: names, camp dialogue, journal, creatures, causes of the
 * run ending and tips, in English and Hindi. Text is looked up by key through
 * ctx.i18n, so the rest of the game only ever holds keys.
 */
import type { ContentApi, GameContext, JournalPageDef, NpcId } from '../core/types';
import { en } from './en';
import { hi } from './hi';
import { JOURNAL_PAGES, NPC_LINE_KEYS, TIP_KEYS } from './data';

export function createContent(ctx: GameContext): ContentApi {
  ctx.i18n.register('en', en);
  ctx.i18n.register('hi', hi);

  return {
    getJournalPages: (): readonly JournalPageDef[] => JOURNAL_PAGES,
    getNpcLines: (id: NpcId): readonly string[] => NPC_LINE_KEYS[id] ?? [],
    getTips: (): readonly string[] => TIP_KEYS,
  };
}
