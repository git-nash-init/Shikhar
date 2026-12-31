/** The base camp hub: expedition, climbers, gear and journal. */
import { getCharacterDef } from '../core/constants';
import type { CharacterId, CreatureKind, NpcId, RouteId } from '../core/types';
import { h, iconEl, type Child } from './dom';
import { dialog, type Kit, type Modals } from './kit';
import { difficultyPips } from './logic';
import type { IconName } from './icons';
import type { SettingsUi } from './settings';

type Tab = 'expedition' | 'climbers' | 'gear' | 'journal';

const TABS: [Tab, IconName, NpcId][] = [
  ['expedition', 'map', 'pema'],
  ['climbers', 'person', 'sheru'],
  ['gear', 'pack', 'pema'],
  ['journal', 'book', 'tenzin'],
];

const CREATURES: CreatureKind[] = ['wolf', 'yak', 'bear', 'leopard', 'guardian', 'crawler', 'wraith', 'yeti'];

const hex = (value: number) => `#${value.toString(16).padStart(6, '0')}`;

/** A small drawn portrait from the climber's own colours. */
function portrait(id: CharacterId): HTMLElement {
  const p = getCharacterDef(id).palette;
  const span = h('span', 'sk-portrait');
  span.innerHTML = `<svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="20" fill="#2b3b4a"/><path d="M6 37c1-9 7-13 14-13s13 4 14 13a20 20 0 0 1-28 0z" fill="${hex(p.jacket)}"/><circle cx="20" cy="17" r="8" fill="${hex(p.skin)}"/><path d="M11.500 16c0-6 4-9 8.500-9s8.500 3 8.500 9c-3-2.500-6-3.500-8.500-3.500s-5.500 1-8.500 3.500z" fill="${hex(p.hair)}"/><path d="M15 27l5 5 5-5" fill="none" stroke="${hex(p.accent)}" stroke-width="2.500"/></svg>`;
  return span;
}

export class CampScreen {
  private tab: Tab = 'expedition';
  private routeChoice: RouteId | 'daily' | null = null;
  private climber: CharacterId | null = null;
  private journalView: 'pages' | 'creatures' = 'pages';
  private lineIndex: Record<NpcId, number> = { pema: 0, tenzin: 0, sheru: 0 };
  private root: HTMLElement | null = null;

  constructor(
    private kit: Kit,
    private modals: Modals,
    private settings: SettingsUi,
  ) {}

  /** Called when the camp is entered: a new line of talk for each character. */
  enter(): void {
    for (const id of Object.keys(this.lineIndex) as NpcId[]) this.lineIndex[id]++;
  }

  build(): HTMLElement {
    const kit = this.kit;
    const t = (key: string) => kit.t(key);
    const data = kit.ctx.save.data;

    const top = h(
      'header',
      'sk-camp-top',
      kit.button({
        action: 'camp-back',
        icon: 'back',
        aria: t('ui.back'),
        className: 'sk-icon-btn',
        sound: 'uiBack',
        onTap: () => void kit.ctx.flow.toMenu(),
      }),
      h('div', 'sk-heading', h('h1', '', t('ui.camp.title')), kit.flags()),
      h('div', 'sk-spacer'),
      kit.stonesChip(data.stones),
      kit.button({ action: 'settings', icon: 'gear', aria: t('ui.settings'), className: 'sk-icon-btn', onTap: () => this.settings.openSettings() }),
    );

    const rail = h('nav', 'sk-rail');
    for (const [tab, iconName] of TABS) {
      const button = kit.button({
        action: `tab-${tab}`,
        icon: iconName,
        label: t(`ui.tab.${tab}`),
        className: 'sk-tab',
        onTap: () => {
          if (this.tab === tab) return;
          this.tab = tab;
          this.refresh(false);
        },
      });
      button.setAttribute('aria-current', String(tab === this.tab));
      rail.append(button);
    }
    rail.append(h('div', 'sk-spacer'));
    rail.append(
      kit.button({
        action: 'remove-ads',
        icon: kit.ctx.monetization.adsRemoved ? 'check' : 'noads',
        label: t('ui.ads.remove'),
        className: 'sk-tab sk-ads-card',
        onTap: () => this.settings.openRemoveAds(),
      }),
    );

    const npc = TABS.find(([tab]) => tab === this.tab)![2];
    const panel = h('main', 'sk-panel sk-camp-panel', this.npcLine(npc), this.buildTab());
    this.root = h('div', 'sk-screen sk-camp', top, h('div', 'sk-camp-body', rail, panel));
    return this.root;
  }

  /** Rebuilds in place, keeping scroll positions. */
  refresh(keepScroll = true): void {
    const old = this.root;
    if (!old || !old.isConnected) return;
    const scrolls = Array.from(old.querySelectorAll('.sk-scroll'), (el) => el.scrollTop);
    const next = this.build();
    next.classList.add('is-still');
    old.replaceWith(next);
    if (keepScroll) next.querySelectorAll('.sk-scroll').forEach((el, i) => (el.scrollTop = scrolls[i] ?? 0));
  }

  private npcLine(id: NpcId): Child {
    const lines = this.kit.ctx.content.getNpcLines(id).filter((key) => this.kit.ctx.i18n.has(key));
    if (!lines.length) return null;
    const line = lines[this.lineIndex[id] % lines.length];
    return h('p', 'sk-say', h('b', '', this.kit.name(`npc.${id}.name`, id)), h('span', '', this.kit.t(line)));
  }

  private buildTab(): HTMLElement {
    switch (this.tab) {
      case 'expedition':
        return this.expedition();
      case 'climbers':
        return this.climbers();
      case 'gear':
        return this.gear();
      case 'journal':
        return this.journal();
    }
  }

  private listItem(action: string, selected: boolean, locked: boolean, lead: Child, title: string, sub: Child, onTap: () => void): HTMLElement {
    const button = this.kit.button({ action, onTap });
    button.className = `sk-btn sk-item${locked ? ' is-locked' : ''}`;
    button.setAttribute('aria-pressed', String(selected));
    if (lead) button.append(lead);
    button.append(h('span', 'sk-item-text', h('b', '', title), sub));
    if (locked) button.append(iconEl('lock'));
    return button;
  }

  private pips(difficulty: number): HTMLElement {
    const filled = difficultyPips(difficulty);
    const wrap = h('span', 'sk-pips');
    for (let i = 0; i < 5; i++) wrap.append(h('i', i < filled ? 'on' : ''));
    wrap.setAttribute('aria-label', `${this.kit.t('ui.route.difficulty')} ${filled}/5`);
    wrap.setAttribute('role', 'img');
    return wrap;
  }

  private expedition(): HTMLElement {
    const kit = this.kit;
    const meta = kit.ctx.gameplay.meta;
    const routes = meta.listRoutes();
    const daily = meta.getDaily();
    if (this.routeChoice === null) {
      const open = routes.filter((r) => r.unlocked);
      this.routeChoice = (open.find((r) => r.summits === 0) ?? open[open.length - 1])?.id ?? 'route1';
    }
    const isDaily = this.routeChoice === 'daily';
    const route = routes.find((r) => r.id === (isDaily ? daily.routeId : this.routeChoice)) ?? routes[0];
    const list = h('div', 'sk-list sk-scroll');
    const choose = (id: RouteId | 'daily') => () => {
      this.routeChoice = id;
      this.refresh();
    };
    for (const r of routes) {
      list.append(
        this.listItem(
          `route-${r.id}`,
          !isDaily && r.id === route?.id,
          !r.unlocked,
          null,
          kit.name(`route.${r.id}.name`, r.id),
          this.pips(r.difficulty),
          choose(r.id),
        ),
      );
    }
    const dailyItem = this.listItem(
      'route-daily',
      isDaily,
      false,
      null,
      kit.t('ui.daily'),
      h('small', '', daily.dayKey),
      choose('daily'),
    );
    dailyItem.classList.add('sk-daily');
    list.prepend(dailyItem);

    if (!route) return h('div', 'sk-split', list);
    const locked = !isDaily && !route.unlocked;
    const routeName = kit.name(`route.${route.id}.name`, route.id);
    const desc = isDaily ? kit.t('ui.daily.desc') : kit.name(`route.${route.id}.desc`);
    const biomes = h('div', 'sk-biomes');
    route.biomes.forEach((biome) => biomes.append(h('span', `sk-biome is-${biome}`, kit.name(`biome.${biome}.name`, biome))));

    const info = h(
      'div',
      'sk-scroll sk-detail-body',
      h('h2', '', isDaily ? kit.t('ui.daily') : routeName),
      isDaily ? h('p', 'sk-sub', routeName) : null,
      desc ? h('p', '', desc) : null,
      biomes,
      h(
        'div',
        'sk-facts',
        h('div', '', h('small', '', kit.t('ui.route.difficulty')), this.pips(route.difficulty)),
        h('div', '', h('small', '', kit.t('ui.route.best')), h('b', '', kit.num(isDaily ? daily.bestScore : route.bestScore))),
        isDaily ? null : h('div', '', h('small', '', kit.t('ui.route.summits')), h('b', '', kit.num(route.summits))),
      ),
    );
    // The way to open it is pinned above the button: on small phones the details scroll.
    let lock: HTMLElement | null = null;
    if (locked) {
      const reason = route.lockKey && kit.ctx.i18n.has(route.lockKey) ? kit.t(route.lockKey) : kit.t('ui.locked.route');
      lock = h('p', 'sk-lock', iconEl('lock'), h('span', '', reason));
    }
    const go = kit.button({
      action: 'set-out',
      label: kit.t(locked ? 'ui.locked' : 'ui.route.setout'),
      className: 'sk-primary sk-big',
      disabled: locked,
      onTap: () => void kit.ctx.flow.startRun(route.id, { daily: isDaily }),
    });
    return h('div', 'sk-split', list, h('div', 'sk-detail', info, lock, go));
  }

  private climbers(): HTMLElement {
    const kit = this.kit;
    const meta = kit.ctx.gameplay.meta;
    const characters = meta.listCharacters();
    const selected = characters.find((c) => c.id === this.climber) ?? characters.find((c) => c.selected) ?? characters[0];
    const list = h('div', 'sk-list sk-scroll');
    for (const c of characters) {
      list.append(
        this.listItem(
          `climber-${c.id}`,
          c.id === selected?.id,
          !c.unlocked,
          portrait(c.id),
          kit.name(`char.${c.id}.name`, c.id),
          c.selected ? h('small', 'sk-accent', kit.t('ui.char.selected')) : null,
          () => {
            this.climber = c.id;
            this.refresh();
          },
        ),
      );
    }
    if (!selected) return h('div', 'sk-split', list);
    const bio = kit.name(`char.${selected.id}.bio`);
    const perk = kit.name(`char.${selected.id}.perk`);
    const info = h(
      'div',
      'sk-scroll sk-detail-body',
      h('h2', '', kit.name(`char.${selected.id}.name`, selected.id)),
      bio ? h('p', '', bio) : null,
      perk ? h('p', 'sk-perk', h('small', '', kit.t('ui.char.perk')), h('span', '', perk)) : null,
    );
    const stones = kit.ctx.save.data.stones;
    let action: HTMLElement;
    let need: HTMLElement | null = null;
    if (!selected.unlocked) {
      const short = selected.cost - stones;
      if (short > 0) need = h('p', 'sk-lock', kit.t('ui.needStones', { n: kit.num(short) }));
      action = kit.button({
        action: 'climber-unlock',
        label: kit.t('ui.char.unlock', { cost: kit.num(selected.cost) }),
        className: 'sk-primary sk-big',
        disabled: short > 0,
        sound: null,
        onTap: () => kit.play(meta.unlockCharacter(selected.id) ? 'uiBuy' : 'uiError'),
      });
    } else {
      action = kit.button({
        action: 'climber-select',
        label: kit.t(selected.selected ? 'ui.char.selected' : 'ui.char.select'),
        className: 'sk-primary sk-big',
        disabled: selected.selected,
        onTap: () => {
          meta.selectCharacter(selected.id);
          this.refresh();
        },
      });
    }
    return h('div', 'sk-split', list, h('div', 'sk-detail', info, need, action));
  }

  private gear(): HTMLElement {
    const kit = this.kit;
    const meta = kit.ctx.gameplay.meta;
    const upgrades = meta.listUpgrades();
    const stones = kit.ctx.save.data.stones;
    const grid = h('div', 'sk-gear sk-scroll');
    if (!upgrades.length) grid.append(h('p', 'sk-empty', kit.t('ui.gear.empty')));
    for (const up of upgrades) {
      const pips = h('span', 'sk-pips');
      for (let i = 0; i < up.maxLevel; i++) pips.append(h('i', i < up.level ? 'on' : ''));
      pips.setAttribute('role', 'img');
      pips.setAttribute('aria-label', kit.t('ui.gear.level', { level: up.level, max: up.maxLevel }));
      const desc = kit.name(up.descKey);
      const max = up.cost === null;
      const poor = !max && up.cost! > stones;
      const buy = kit.button({
        action: `buy-${up.id}`,
        label: max ? kit.t('ui.gear.max') : kit.t('ui.gear.buy', { cost: kit.num(up.cost!) }),
        icon: max ? 'check' : 'stone',
        className: max ? 'sk-buy is-max' : poor ? 'sk-buy is-poor' : 'sk-buy sk-primary',
        disabled: max,
        sound: null,
        onTap: () => kit.play(meta.buyUpgrade(up.id) ? 'uiBuy' : 'uiError'),
      });
      if (poor) {
        buy.setAttribute('aria-disabled', 'true');
        buy.title = kit.t('ui.needStones', { n: up.cost! - stones });
      }
      grid.append(
        h(
          'article',
          'sk-gear-card',
          h('b', '', kit.name(up.nameKey, up.id)),
          pips,
          desc ? h('p', '', desc) : null,
          poor ? h('small', 'sk-short', kit.t('ui.needStones', { n: kit.num(up.cost! - stones) })) : null,
          buy,
        ),
      );
    }
    return h('div', 'sk-tab-body', grid);
  }

  private journal(): HTMLElement {
    const kit = this.kit;
    const data = kit.ctx.save.data;
    const pages = kit.ctx.content.getJournalPages();
    const found = pages.filter((p) => data.journal.includes(p.id)).length;
    const met = CREATURES.filter((k) => data.bestiary.includes(k)).length;
    const toggle = h('div', 'sk-seg');
    for (const view of ['pages', 'creatures'] as const) {
      const button = kit.button({
        action: `journal-${view}`,
        label: kit.t(`ui.journal.${view}`),
        onTap: () => {
          this.journalView = view;
          this.refresh(false);
        },
      });
      button.setAttribute('aria-pressed', String(this.journalView === view));
      toggle.append(button);
    }
    const isPages = this.journalView === 'pages';
    const count = h(
      'span',
      'sk-count',
      kit.t('ui.journal.found', { n: isPages ? found : met, total: isPages ? pages.length : CREATURES.length }),
    );
    const grid = h('div', 'sk-journal sk-scroll');
    if (isPages) {
      if (!pages.length) grid.append(h('p', 'sk-empty', kit.t('ui.journal.empty')));
      pages.forEach((page, i) => {
        const has = data.journal.includes(page.id);
        const title = has ? kit.name(page.titleKey, page.id) : kit.t('ui.journal.blank');
        const card = kit.button({ action: `page-${page.id}`, disabled: !has, onTap: () => this.readPage(page.titleKey, page.bodyKey, page.id) });
        card.className = `sk-btn sk-page${has ? '' : ' is-blank'}`;
        card.append(h('small', '', String(i + 1)), h('span', '', title));
        grid.append(card);
      });
    } else {
      for (const kind of CREATURES) {
        const has = data.bestiary.includes(kind);
        const desc = has ? kit.name(`creature.${kind}.desc`) : '';
        grid.append(
          h(
            'article',
            `sk-beast${has ? '' : ' is-blank'}`,
            h('b', '', has ? kit.name(`creature.${kind}.name`, kind) : kit.t('ui.journal.unknown')),
            desc ? h('p', '', desc) : null,
          ),
        );
      }
    }
    return h('div', 'sk-tab-body', h('div', 'sk-journal-head', toggle, count), grid);
  }

  private readPage(titleKey: string, bodyKey: string, id: string): void {
    const kit = this.kit;
    this.modals.push(() =>
      dialog(
        kit,
        kit.name(titleKey, id),
        'sk-reader sk-parchment',
        () => this.modals.pop(),
        h('div', 'sk-scroll', h('p', '', kit.name(bodyKey))),
      ),
    );
  }
}
