/** The wardrobe: what the climbers can wear, in the climbers' tab beside the live figure. */
import { SLOTS, type CampView, type CosmeticDef, type CosmeticSlot } from '../meta';
import { h, iconEl } from './dom';
import type { Kit } from './kit';
import { cosmeticArt } from './metaParts';

/** Gestures the figures have no movement for yet (none at present): they can be earned, say so, and cannot be worn. */
export const NO_MOVE: ReadonlySet<string> = new Set<string>();

export class Wardrobe {
  private slot: CosmeticSlot = 'jacket';
  constructor(private kit: Kit, private redraw: () => void, private close: () => void) {}

  panel(view: CampView): HTMLElement {
    const { kit } = this;
    const t = (key: string, params?: Record<string, string | number>) => kit.t(key, params);
    const head = h('header', 'sk-wardrobe-head', kit.button({ action: 'wardrobe-close', icon: 'back', aria: t('ui.back'), className: 'sk-round', sound: 'uiBack', onTap: this.close }), h('h2', '', t('meta.wardrobe')), h('small', 'sk-num', iconEl('rope'), t('meta.spool', { n: view.spool.threads, need: view.spool.need })));
    if (!view.features.wardrobe) return h('section', 'sk-glass sk-wardrobe', head, h('p', 'sk-goals-closed', iconEl('lock'), h('span', '', t('meta.unlock.in', { n: view.opensIn.wardrobe ?? 1 }))));
    const tabs = h('div', 'sk-wardrobe-slots');
    for (const slot of SLOTS) {
      const button = kit.button({
        action: `slot-${slot}`,
        sound: 'uiTab',
        label: t(`meta.wardrobe.slot.${slot}`),
        className: 'sk-slot-tab',
        onTap: () => {
          this.slot = slot;
          this.redraw();
        },
      });
      button.setAttribute('aria-pressed', String(slot === this.slot));
      tabs.append(button);
    }
    const pieces = view.wardrobe.filter((w) => w.def.slot === this.slot).sort((a, b) => Number(b.owned) - Number(a.owned));
    return h('section', 'sk-glass sk-wardrobe', head, tabs, h('div', 'sk-scroll sk-pieces', ...pieces.map((piece) => this.piece(piece))));
  }

  private from(def: CosmeticDef): string {
    const { kit } = this;
    const { from } = def;
    if (from.by === 'run') return kit.t('meta.from.run', { n: from.run });
    if (from.by === 'rank') return kit.t('meta.from.rank', { n: from.rank });
    if (from.by === 'prestige') return kit.t('meta.from.prestige', { n: from.stars });
    if (from.by === 'thread') return kit.t('meta.from.thread');
    return kit.t('meta.from.achievement', { name: kit.t(`meta.ach.${from.id.split('.')[0]}`) });
  }

  private piece({ def, owned, equipped }: CampView['wardrobe'][number]): HTMLElement {
    const { kit } = this;
    const still = NO_MOVE.has(def.id);
    const name = kit.t(`meta.cos.${def.id}`);
    const note = !owned ? this.from(def) : still ? kit.t('ui.wardrobe.soon') : equipped ? kit.t('meta.wardrobe.worn') : '';
    const button = kit.button({
      action: `wear-${def.id}`,
      sound: null,
      aria: `${name}. ${note || kit.t('meta.wardrobe.wear')}`,
      disabled: !owned || still,
      onTap: () => {
        const { progress, events, player } = kit.ctx;
        const on = !equipped;
        if (!progress?.equip(def.slot, on ? def.id : null)) return kit.play('uiError');
        kit.play('uiSelect');
        events.emit('meta:changed', {});
        if (on && def.slot === 'emote') player.emote?.(def.id);
      },
    });
    button.className = `sk-btn sk-piece${owned ? '' : ' is-locked'}${equipped ? ' is-worn' : ''}`;
    button.setAttribute('aria-pressed', String(equipped));
    button.append(cosmeticArt(def), h('span', '', h('b', '', name), note ? h('small', '', note) : null));
    if (!owned) button.append(iconEl('lock'));
    else if (equipped) button.append(iconEl('check'));
    return button;
  }
}
