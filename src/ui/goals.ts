/** The "Goals" tab of the camp, the rank in its header, and the track of ranks. */
import { cosmetic, type AchievementView, type CampView, type CollectionView, type MissionView } from '../meta';
import { h, iconEl, type Child } from './dom';
import type { IconName } from './icons';
import { dialog, type Kit, type Modals } from './kit';
import { cosmeticArt, goalBar } from './metaParts';
import { streakCells } from './results';

type View = 'missions' | 'streak' | 'feats' | 'sets';
const VIEWS: [View, IconName, string][] = [
  ['missions', 'star', 'meta.missions'],
  ['streak', 'flame', 'meta.streak'],
  ['feats', 'trophy', 'ui.goals.feats'],
  ['sets', 'relic', 'meta.collections'],
];
const CATEGORY_ICONS: Record<AchievementView['category'], IconName> = {
  exploration: 'map', combat: 'claw', survival: 'shield', collection: 'relic', coop: 'person', mastery: 'summit',
};

export class Goals {
  private view: View = 'missions';
  constructor(private kit: Kit, private modals: Modals, private redraw: (enter: boolean) => void) {}

  // ---------------------------------------------------------------- rank

  /** Rank and experience, always in the camp's header. */
  rankChip(view: CampView): HTMLElement {
    const { kit } = this;
    const { rank } = view;
    const name = this.rankName(rank.rank, rank.stars);
    const button = kit.button({ action: 'rank', icon: 'summit', className: 'sk-rank', sound: 'uiOpen', aria: `${name}, ${kit.num(rank.into)} / ${kit.num(rank.need)}`, onTap: () => this.openRank() });
    button.append(h('span', '', h('b', '', name), goalBar(rank.into / rank.need)));
    return button;
  }

  private rankName(rank: number, stars: number): string {
    const { kit } = this;
    return kit.t('meta.rank', { n: rank }) + (stars > 0 ? ` · ${kit.t('meta.rank.star', { n: stars })}` : '');
  }

  private rewards(reward: { stones: number; discount: number; cosmetics: readonly string[] }): HTMLElement {
    const { kit } = this;
    const row = h('div', 'sk-track-gifts');
    if (reward.stones) row.append(h('span', '', iconEl('stone'), kit.t('meta.rank.stones', { n: kit.num(reward.stones) })));
    if (reward.discount) row.append(h('span', '', iconEl('pack'), kit.t('meta.rank.discount', { n: reward.discount })));
    for (const id of reward.cosmetics) row.append(h('span', '', cosmeticArt(cosmetic(id) ?? null), kit.t(`meta.cos.${id}`)));
    return row;
  }

  openRank(): void {
    const { kit } = this;
    this.modals.push(() => {
      const view = kit.campView();
      if (!view) return null;
      const { rank } = view;
      const list = h('ol', 'sk-rank-track sk-scroll');
      for (const reward of view.track) {
        const done = reward.rank <= rank.rank;
        const next = reward.rank === rank.rank + 1;
        list.append(h('li', done ? 'is-done' : next ? 'is-next' : '', h('b', 'sk-num', String(reward.rank)), this.rewards(reward), done ? iconEl('check') : null));
      }
      const panel = dialog(
        kit,
        this.rankName(rank.rank, rank.stars),
        'sk-rank-sheet',
        () => this.modals.pop(),
        h('div', 'sk-rank-now', goalBar(rank.into / rank.need), h('small', 'sk-num', `${kit.num(rank.into)} / ${kit.num(rank.need)}`), h('p', 'sk-sub', kit.t('ui.goals.rankHow'))),
        h('div', 'sk-rank-next', h('small', 'sk-kicker', kit.t('meta.rank.next')), this.rewards(rank.next)),
        list,
      );
      // Opens where the climber stands.
      requestAnimationFrame(() => {
        const at = list.querySelector<HTMLElement>('.is-next');
        if (at) list.scrollTop = at.offsetTop - list.offsetTop - 60;
      });
      return panel;
    });
  }

  // ---------------------------------------------------------------- the tab

  panel(view: CampView): HTMLElement {
    const { kit } = this;
    const side = h('div', 'sk-journal-side sk-goals-side');
    const waiting: Record<View, number> = {
      missions: view.missions.filter(open).length + (view.weekly ? view.weekly.missions.filter(open).length + Number(view.weekly.ready && !view.weekly.claimed) : 0),
      streak: 0,
      feats: view.achievements.filter(open).length,
      sets: 0,
    };
    for (const [id, icon, key] of VIEWS) {
      const button = kit.button({
        action: `goals-${id}`,
        sound: 'uiTab',
        icon,
        label: kit.t(key),
        className: 'sk-side-tab',
        onTap: () => {
          if (this.view === id) return;
          this.view = id;
          this.redraw(true);
        },
      });
      button.setAttribute('aria-pressed', String(this.view === id));
      if (waiting[id]) button.append(h('i', 'sk-badge', String(waiting[id])));
      side.append(button);
    }
    const body = h('div', 'sk-scroll sk-goals-body', ...this.body(view));
    return h('section', 'sk-glass sk-journal sk-goals', side, body);
  }

  private body(view: CampView): Child[] {
    switch (this.view) {
      case 'missions':
        return this.missions(view);
      case 'streak':
        return this.streak(view);
      case 'feats':
        return this.feats(view);
      case 'sets':
        return view.collections.filter((c) => c.kind === 'relics').map((c) => this.set(c));
    }
  }

  private claimed(id: string): void {
    const { kit } = this;
    const got = kit.ctx.progress?.claim(id) ?? null;
    kit.play(got ? 'uiBuy' : 'uiError');
    if (!got) return;
    kit.haptic([15, 35, 50]);
    for (const piece of got.cosmetics) kit.ctx.events.emit('ui:toast', { key: 'meta.wardrobe.new', params: { name: kit.t(`meta.cos.${piece}`) } });
    kit.ctx.events.emit('meta:changed', {});
  }

  /** The header line of a list, with "collect all" when that saves taps. */
  private head(title: string, note: string | null, all: boolean): HTMLElement {
    const { kit } = this;
    return h(
      'header',
      'sk-goals-head',
      h('h3', '', title),
      note ? h('small', '', note) : null,
      all ? kit.button({ action: 'claim-all', icon: 'check', label: kit.t('meta.claimAll'), className: 'sk-primary', sound: null, onTap: () => this.claimed('all') }) : null,
    );
  }

  /** Where a feature is not open yet: when it will be, in climbs. */
  private closed(icon: IconName, left: number): HTMLElement {
    return h('p', 'sk-goals-closed', iconEl(icon), h('span', '', this.kit.t('meta.unlock.in', { n: left })));
  }

  private missions(view: CampView): Child[] {
    const { kit } = this;
    const ready = view.missions.filter(open).length + (view.weekly ? view.weekly.missions.filter(open).length + Number(view.weekly.ready && !view.weekly.claimed) : 0);
    const t = (key: string, params?: Record<string, string | number>) => kit.t(key, params);
    const out: Child[] = [this.head(t('meta.missions.daily'), view.features.missions ? (view.canReroll ? null : t('meta.missions.rerolled')) : null, ready > 1)];
    if (!view.features.missions) out.push(this.closed('star', view.opensIn.missions ?? 1));
    else out.push(h('div', 'sk-goal-cards', ...view.missions.map((m, i) => this.mission(m, view.canReroll && !m.done ? i : null))));
    const { weekly } = view;
    if (!weekly) return [...out, this.head(t('meta.missions.weekly'), null, false), this.closed('star', view.opensIn.weekly ?? 1)];
    const set: Child = h(
      'div',
      `sk-goal is-set${weekly.claimed ? ' is-claimed' : weekly.ready ? ' is-ready' : ''}`,
      h('b', '', t('meta.missions.set')),
      h('div', 'sk-goal-line', goalBar(weekly.done / weekly.missions.length), h('small', 'sk-num', t('meta.progress', { n: weekly.done, target: weekly.missions.length }))),
      this.pay(weekly.stones, weekly.ready, weekly.claimed, weekly.claimId),
    );
    return [...out, this.head(t('meta.missions.weekly'), t('meta.missions.daysLeft', { n: weekly.daysLeft }), false), h('div', 'sk-goal-cards', ...weekly.missions.map((m) => this.mission(m, null)), set)];
  }

  private pay(stones: number, ready: boolean, claimed: boolean, id: string, swap: HTMLElement | null = null): HTMLElement {
    const { kit } = this;
    const worth = h('span', 'sk-goal-pay', iconEl('stone'), h('b', 'sk-num', kit.num(stones)));
    if (claimed) return h('div', 'sk-goal-foot', h('span', 'sk-goal-pay is-claimed', iconEl('check'), kit.t('meta.claimed')));
    if (!ready) return h('div', 'sk-goal-foot', worth, swap);
    return h('div', 'sk-goal-foot', worth, kit.button({ action: `claim-${id}`, label: kit.t('meta.claim'), className: 'sk-primary sk-claim', sound: null, onTap: () => this.claimed(id) }));
  }

  private mission(m: MissionView, swapAt: number | null): HTMLElement {
    const { kit } = this;
    const swap = swapAt === null ? null : kit.button({
      action: `swap-${swapAt}`,
      icon: 'replay',
      label: kit.t('meta.missions.reroll'),
      className: 'sk-quiet sk-swap',
      onTap: () => {
        const { progress } = kit.ctx;
        if (progress?.reroll(swapAt, progress.today())) kit.ctx.events.emit('meta:changed', {});
      },
    });
    return h(
      'div',
      `sk-goal is-${m.level}${m.claimed ? ' is-claimed' : m.done ? ' is-ready' : ''}`,
      h('b', '', kit.line(m.text)),
      h('div', 'sk-goal-line', goalBar(m.progress / m.target), h('small', 'sk-num', kit.t('meta.progress', { n: kit.num(Math.min(m.progress, m.target)), target: kit.num(m.target) }))),
      this.pay(m.stones, m.done, m.claimed, m.claimId, swap),
    );
  }

  private streak(view: CampView): Child[] {
    const { kit } = this;
    const { streak } = view;
    const say = streak.count === 0 ? null : streak.atRisk ? kit.t('meta.streak.halved', { n: streak.next }) : kit.t('meta.streak.extended', { n: streak.count });
    const tents = h('span', 'sk-tents');
    for (let i = 0; i < streak.restMax; i++) tents.append(iconEl('tent', i < streak.rest ? 'is-on' : ''));
    return [
      h('div', 'sk-streak-top', h('b', 'sk-streak-count sk-num', String(streak.count)), h('div', '', say ? h('h3', '', say) : null, streak.playedToday ? null : h('p', '', kit.t('meta.streak.today')))),
      streakCells(kit, streak.cells),
      h('div', 'sk-streak-rest', tents, h('span', '', h('b', '', kit.t('meta.streak.rest', { n: streak.rest })), h('small', '', kit.t('ui.goals.restHow')))),
    ];
  }

  /** One card a family: what can be collected first, then the fullest bar. */
  private feats(view: CampView): Child[] {
    const { kit } = this;
    const families = new Map<string, AchievementView>();
    for (const a of view.achievements) {
      // Nothing is asked for that cannot be done: climbs with friends show once there has been one.
      if (a.category === 'coop' && a.progress === 0) continue;
      const shown = families.get(a.name.key);
      if (!shown || (shown.claimed && !open(shown))) families.set(a.name.key, a);
    }
    const order = (a: AchievementView) => (open(a) ? 2 : a.claimed ? -1 : a.progress / a.target);
    const cards = [...families.values()].sort((a, b) => order(b) - order(a)).map((a) => {
      const piece = a.cosmeticId;
      return h(
        'div',
        `sk-goal is-feat is-${a.tier}${a.claimed ? ' is-claimed' : a.done ? ' is-ready' : ''}`,
        h('div', 'sk-feat-name', iconEl(CATEGORY_ICONS[a.category]), h('span', '', h('b', '', kit.line(a.name)), h('small', '', kit.line(a.text))), h('em', '', kit.t(`meta.ach.${a.tier}`))),
        h('div', 'sk-goal-line', goalBar(a.progress / a.target), h('small', 'sk-num', kit.t('meta.progress', { n: kit.num(Math.min(a.progress, a.target)), target: kit.num(a.target) }))),
        piece && !a.claimed ? h('small', 'sk-feat-piece', cosmeticArt(cosmetic(piece) ?? null), kit.t(`meta.cos.${piece}`)) : null,
        this.pay(a.stones, a.done, a.claimed, a.claimId),
      );
    });
    return [this.head(kit.t('meta.achievements'), null, view.achievements.filter(open).length > 1), h('div', 'sk-goal-cards is-two', ...cards)];
  }

  private set(c: CollectionView): HTMLElement {
    const { kit } = this;
    return h(
      'section',
      `sk-set${c.complete ? ' is-whole' : ''}`,
      h('header', '', h('b', '', kit.line(c.name)), h('small', '', kit.name(`route.${c.routeId}.name`))),
      h('div', 'sk-set-items', ...c.items.map((item) => h('span', item.owned ? 'is-on' : '', iconEl(item.owned ? 'relic' : 'lock'), item.owned ? kit.t(`meta.relic.${item.id}`) : kit.t('ui.goals.unfound')))),
      perkRibbon(kit, c),
    );
  }
}

const open = (x: { done: boolean; claimed: boolean }) => x.done && !x.claimed;

/** What a whole set gives, and how far it is. */
export function perkRibbon(kit: Kit, c: CollectionView): HTMLElement {
  // The pages of a chapter are in plain sight above it: no need to count them.
  const count = c.kind === 'chapter' ? null : h('b', 'sk-num', `${c.owned}/${c.items.length}`);
  return h('p', `sk-ribbon${c.complete ? ' is-on' : ''}`, iconEl(c.complete ? 'check' : 'star'), h('span', '', kit.line(c.perk)), count);
}
