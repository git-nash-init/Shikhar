/** The base camp hub: expedition, climbers, gear and journal, as glass over the live camp. */
import * as THREE from 'three';
import { getCharacterDef } from '../core/constants';
import type { CharacterId, CharacterView, CreatureKind, JournalPageDef, NpcId, RouteId, RouteView, UpgradeView, ExpressionId } from '../core/types';
import { upgradeEffects } from '../gameplay/upgrades';
import { beast, vista } from './art';
import { h, iconEl, type Child } from './dom';
import { hasIcon, type IconName } from './icons';
import { dialog, type Kit, type Modals } from './kit';
import { difficultyPips } from './logic';
import { journey } from './menus';
import type { SettingsUi } from './settings';

type Tab = 'expedition' | 'climbers' | 'gear' | 'journal';

const TABS: [Tab, IconName, NpcId][] = [
  ['expedition', 'map', 'pema'],
  ['climbers', 'person', 'sheru'],
  ['gear', 'pack', 'pema'],
  ['journal', 'book', 'tenzin'],
];

/** Creatures with their threat, 1 to 5, mildest first. */
const CREATURES: [CreatureKind, number][] = [
  ['yak', 1],
  ['wolf', 2],
  ['bear', 3],
  ['leopard', 3],
  ['crawler', 2],
  ['guardian', 4],
  ['wraith', 4],
  ['yeti', 5],
];

const pct = (n: number) => `${Math.round(n * 100)}%`;
/** What an upgrade does, as a number a player can compare. Falls back to the description. */
const EFFECTS: Record<string, [string, (l: Record<string, number>) => string]> = {
  warmCoat: ['ui.gear.cold', (l) => pct(upgradeEffects(l).coldLoss)],
  ironLungs: ['ui.gear.stamina', (l) => `+${upgradeEffects(l).bonusStamina}`],
  vitality: ['ui.gear.health', (l) => `+${upgradeEffects(l).bonusHealth}`],
  sharpAxe: ['ui.gear.damage', (l) => pct(upgradeEffects(l).axeDamage)],
  flarePouch: ['ui.gear.carry', (l) => String(upgradeEffects(l).flareCap)],
  teaFlask: ['ui.gear.carry', (l) => String(upgradeEffects(l).teaCap)],
  lanternOil: ['ui.gear.carry', (l) => String(upgradeEffects(l).oilCap)],
  sheruTraining: ['ui.gear.reach', (l) => upgradeEffects(l).magnet.toFixed(1)],
  luckyCharm: ['ui.gear.luck', (l) => pct(upgradeEffects(l).stoneBonus)],
};

export class CampScreen {
  private tab: Tab = 'expedition';
  private routeChoice: RouteId | 'daily' | null = null;
  private climber: CharacterId | null = null;
  private journalView: 'pages' | 'creatures' = 'pages';
  private creature: CreatureKind | null = null;
  private lineIndex: Record<NpcId, number> = { pema: 0, tenzin: 0, sheru: 0 };
  private root: HTMLElement | null = null;
  /** Set for the one rebuild that follows a purchase, to play its moment. */
  private justBought: string | null = null;
  private stonesShown: number | null = null;
  private showcase = false;

  constructor(
    private kit: Kit,
    private modals: Modals,
    private settings: SettingsUi,
  ) {}

  /** Called when the camp is entered: a new line of talk for each character. */
  enter(): void {
    for (const id of Object.keys(this.lineIndex) as NpcId[]) this.lineIndex[id]++;
    this.stonesShown = null;
    this.climber = null;
    this.showcase = false;
    this.syncCamera();
  }

  /** The camp was left: the flow owns the camera again. */
  leave(): void {
    this.showcase = false;
    this.preview(null);
  }

  /** The climbers tab looks at the climber; every other tab at the fire. */
  private syncCamera(): void {
    const { player, world } = this.kit.ctx;
    const want = this.tab === 'climbers';
    if (want !== this.showcase) {
      this.showcase = want;
      if (want) player.setCameraMode('showcase');
      else player.setCameraMode('orbit', new THREE.Vector3(0, world.heightAt(0, 0) + 1.2, 0));
    }
    if (!want) this.preview(null);
  }

  /** Optional: lets the figure in front of the camera change before it is chosen. */
  private preview(id: CharacterId | null): boolean {
    const player = this.kit.ctx.player as { previewCharacter?: (id: CharacterId | null) => void };
    if (!player.previewCharacter) return false;
    player.previewCharacter(id);
    return true;
  }

  build(): HTMLElement {
    const kit = this.kit;
    const t = (key: string) => kit.t(key);
    const stones = kit.ctx.save.data.stones;

    const chip = kit.stonesChip(stones);
    if (this.stonesShown !== null && this.stonesShown !== stones) {
      kit.countUp(chip.querySelector('b')!, this.stonesShown, stones, (n) => kit.num(n), 600);
      chip.classList.add('is-changed');
    }
    this.stonesShown = stones;

    const npc = TABS.find(([tab]) => tab === this.tab)![2];
    const top = h(
      'header',
      'sk-top',
      kit.button({
        action: 'camp-back',
        icon: 'back',
        aria: t('ui.back'),
        className: 'sk-round',
        sound: 'uiBack',
        onTap: () => void kit.ctx.flow.toMenu(),
      }),
      kit.heading('h1', t('ui.camp.title')),
      this.speech(npc),
      chip,
      kit.button({ action: 'settings', icon: 'gear', aria: t('ui.settings'), className: 'sk-round', sound: 'uiOpen', onTap: () => this.settings.openSettings() }),
    );

    const dock = h('nav', 'sk-glass sk-dock');
    for (const [tab, iconName] of TABS) {
      const button = kit.button({
        action: `tab-${tab}`,
        sound: 'uiTab',
        icon: iconName,
        label: t(`ui.tab.${tab}`),
        className: 'sk-tab',
        onTap: () => {
          if (this.tab === tab) return;
          this.tab = tab;
          this.climber = null;
          this.refresh(false, true);
        },
      });
      button.setAttribute('aria-current', String(tab === this.tab));
      dock.append(button);
    }
    dock.append(
      h('i', 'sk-dock-gap'),
      kit.button({
        action: 'remove-ads',
        icon: kit.ctx.monetization.adsRemoved ? 'check' : 'noads',
        label: t('ui.ads.remove'),
        className: 'sk-tab sk-tab-ads',
        onTap: () => this.settings.openRemoveAds(),
      }),
    );

    const stage = h('main', `sk-stage is-${this.tab}`, ...this.buildTab());
    this.root = h('div', 'sk-screen sk-camp', top, stage, dock);
    this.justBought = null;
    this.syncCamera();
    this.reveal(this.root);
    return this.root;
  }

  /** Scrolls the chosen card into view once the screen is in the page. */
  private reveal(root: HTMLElement): void {
    requestAnimationFrame(() => {
      const rail = root.querySelector<HTMLElement>('.sk-rail');
      const card = rail?.querySelector<HTMLElement>('[aria-pressed="true"]');
      if (!rail || !card || rail.scrollLeft > 0) return;
      const over = card.offsetLeft + card.offsetWidth + 24 - rail.clientWidth;
      if (over > 0) rail.scrollLeft = over;
    });
  }

  /** Rebuilds in place, keeping scroll positions. `enter` replays the panel entrance. */
  refresh(keepScroll = true, enter = false): void {
    const old = this.root;
    if (!old || !old.isConnected) return;
    const scrolls = Array.from(old.querySelectorAll('.sk-scroll'), (el) => [el.scrollTop, el.scrollLeft]);
    const next = this.build();
    next.classList.add(enter ? 'is-switch' : 'is-still');
    old.replaceWith(next);
    if (keepScroll) {
      next.querySelectorAll('.sk-scroll').forEach((el, i) => {
        el.scrollTop = scrolls[i]?.[0] ?? 0;
        el.scrollLeft = scrolls[i]?.[1] ?? 0;
      });
    }
  }

  private speech(id: NpcId): Child {
    const { kit } = this;
    const lines = kit.ctx.content.getNpcLines(id).filter((key) => kit.ctx.i18n.has(key));
    if (!lines.length) return h('div', 'sk-spacer');
    const line = kit.t(lines[this.lineIndex[id] % lines.length]);
    const name = kit.name(`npc.${id}.name`, id);
    return h('div', 'sk-speech', kit.portrait(id, 'is-round', 96), h('p', '', line.startsWith(name) ? null : h('b', '', name), h('span', '', line)));
  }

  private buildTab(): Child[] {
    switch (this.tab) {
      case 'expedition':
        return this.expedition();
      case 'climbers':
        return this.climbers();
      case 'gear':
        return [this.gear()];
      case 'journal':
        return [this.journal()];
    }
  }

  private pips(filled: number, total: number, label: string, className = ''): HTMLElement {
    const wrap = h('span', `sk-pips ${className}`);
    for (let i = 0; i < total; i++) wrap.append(h('i', i < filled ? 'on' : ''));
    wrap.setAttribute('aria-label', `${label} ${filled}/${total}`);
    wrap.setAttribute('role', 'img');
    return wrap;
  }

  // ---------------------------------------------------------------- expedition

  private date(dayKey: string): string {
    const day = new Date(`${dayKey}T00:00:00Z`);
    if (Number.isNaN(day.getTime())) return dayKey;
    const lang = this.kit.ctx.i18n.language === 'hi' ? 'hi-IN-u-nu-latn' : 'en-IN';
    return new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(day);
  }

  private routeCard(r: RouteView, selected: boolean, choose: () => void): HTMLElement {
    const { kit } = this;
    const card = kit.button({ action: `route-${r.id}`, onTap: choose });
    card.className = `sk-btn sk-card${r.unlocked ? '' : ' is-locked'}`;
    card.setAttribute('aria-pressed', String(selected));
    const difficulty = this.pips(difficultyPips(r.difficulty), 5, kit.t('ui.route.difficulty'), 'is-peaks');
    card.append(
      vista(r.id),
      r.unlocked
        ? h('span', 'sk-card-top', difficulty, r.summits > 0 ? h('span', 'sk-tag is-gold', iconEl('summit'), h('b', 'sk-num', String(r.summits))) : null)
        : h('span', 'sk-card-top', difficulty, h('span', 'sk-tag', iconEl('lock'))),
      h(
        'span',
        'sk-card-text',
        h('b', '', kit.name(`route.${r.id}.name`, r.id)),
        r.unlocked
          ? r.bestScore > 0
            ? h('small', 'sk-best', iconEl('trophy'), h('span', 'sk-num', kit.num(r.bestScore)))
            : h('small', '', kit.t('ui.route.unclimbed'))
          : h('small', '', this.lockReason(r)),
      ),
    );
    return card;
  }

  private lockReason(route: RouteView): string {
    const { kit } = this;
    return route.lockKey && kit.ctx.i18n.has(route.lockKey) ? kit.t(route.lockKey) : kit.t('ui.locked.route');
  }

  private expedition(): Child[] {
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
    const choose = (id: RouteId | 'daily') => () => {
      if (this.routeChoice === id) return;
      this.routeChoice = id;
      this.refresh();
    };

    const today = kit.button({ action: 'route-daily', onTap: choose('daily') });
    today.className = 'sk-btn sk-card sk-daily';
    today.setAttribute('aria-pressed', String(isDaily));
    today.append(
      vista(daily.routeId),
      h('span', 'sk-card-top', h('span', 'sk-tag is-gold', iconEl('star'), h('b', '', kit.t('ui.today')))),
      h(
        'span',
        'sk-card-text',
        h('small', 'sk-date', this.date(daily.dayKey)),
        h('b', '', kit.t('ui.daily')),
        daily.bestScore > 0 ? h('small', 'sk-best', iconEl('trophy'), h('span', 'sk-num', kit.num(daily.bestScore))) : h('small', '', kit.t('ui.route.unclimbed')),
      ),
    );
    const rail = h('div', 'sk-rail sk-scroll', today);
    for (const r of routes) rail.append(this.routeCard(r, !isDaily && r.id === route?.id, choose(r.id)));
    if (!route) return [rail];

    const locked = !isDaily && !route.unlocked;
    const routeName = kit.name(`route.${route.id}.name`, route.id);
    const desc = isDaily ? kit.t('ui.daily.desc') : kit.name(`route.${route.id}.desc`);
    const go = kit.button({
      action: 'set-out',
      label: kit.t(locked ? 'ui.locked' : 'ui.route.setout'),
      icon: locked ? 'lock' : 'summit',
      className: 'sk-primary sk-hero',
      disabled: locked,
      onTap: () => {
        kit.loadingRoute = route.id;
        // Portraits can only be made at camp, so make the ones the run will show now.
        const climber = kit.ctx.save.data.selectedCharacter;
        const faces: ExpressionId[] = kit.ctx.render.tier === 'low' ? ['neutral'] : ['neutral', 'strained', 'hurt', 'cold'];
        for (const face of faces) kit.portraitUrl(climber, 128, face);
        kit.portraitUrl(climber, 128);
        kit.portraitUrl(climber, 160);
        void kit.ctx.flow.startRun(route.id, { daily: isDaily });
      },
    });
    const detail = h(
      'section',
      'sk-glass sk-brief',
      h(
        'div',
        'sk-scroll sk-brief-body',
        isDaily ? h('small', 'sk-kicker', `${kit.t('ui.daily')}, ${this.date(daily.dayKey)}`) : null,
        h('h2', '', routeName),
        h('p', '', locked ? this.lockReason(route) : desc),
      ),
      journey(kit, route.biomes),
      go,
    );
    return [rail, detail];
  }

  // ---------------------------------------------------------------- climbers

  private climbers(): Child[] {
    const kit = this.kit;
    const meta = kit.ctx.gameplay.meta;
    const characters = meta.listCharacters();
    const viewed = characters.find((c) => c.id === this.climber) ?? characters.find((c) => c.selected) ?? characters[0];
    const roster = h('div', 'sk-roster');
    for (const c of characters) {
      const button = kit.button({
        action: `climber-${c.id}`,
        sound: 'uiTab',
        aria: kit.name(`char.${c.id}.name`, c.id),
        onTap: () => {
          if (this.climber === c.id) return;
          this.climber = c.id;
          this.refresh(false);
        },
      });
      button.className = `sk-btn sk-face${c.unlocked ? '' : ' is-locked'}${c.selected ? ' is-chosen' : ''}`;
      button.setAttribute('aria-pressed', String(c.id === viewed?.id));
      button.append(kit.portrait(c.id, '', 160));
      if (!c.unlocked) button.append(h('span', 'sk-face-mark', iconEl('lock')));
      else if (c.selected) button.append(h('span', 'sk-face-mark is-on', iconEl('check')));
      roster.append(button);
    }
    if (!viewed) return [h('section', 'sk-glass sk-profile', roster)];

    const panel = h('section', 'sk-glass sk-profile', roster, this.profile(viewed));
    // The figure in the camp is the chosen climber. While looking at someone else, show their picture.
    let stand: HTMLElement | null = null;
    if (!this.preview(viewed.selected ? null : viewed.id) && !viewed.selected) {
      stand = h('div', 'sk-stand', kit.portrait(viewed.id, 'is-large', 512));
    }
    return [panel, stand];
  }

  private profile(c: CharacterView): HTMLElement {
    const kit = this.kit;
    const meta = kit.ctx.gameplay.meta;
    const stones = kit.ctx.save.data.stones;
    const perk = getCharacterDef(c.id).perk;
    // Bars share one scale: half full is ordinary, so a strength stands out at a glance.
    const stats: [IconName, string, number, boolean][] = [
      ['heart', 'ui.stat.health', (perk.maxHealth - 80) / 40, perk.maxHealth > 100],
      ['flame', 'ui.stat.cold', 0.5 + (1 - perk.coldLoss) * 1.2, perk.coldLoss < 1],
      ['bolt', 'ui.stat.stamina', 0.5 + (1 - perk.staminaUse) * 2.4, perk.staminaUse < 1],
      ['eye', 'ui.stat.sense', 0.5 + (perk.senseRadius - 18) / 48, perk.senseRadius > 18],
      ['heal', 'ui.stat.healing', 0.5 + (perk.healing - 1) * 0.75, perk.healing > 1],
    ];
    const block = h('ul', 'sk-stats');
    for (const [icon, key, value, strong] of stats) {
      const bar = h('i');
      bar.style.setProperty('--v', String(Math.max(0.08, Math.min(1, value))));
      block.append(h('li', strong ? 'is-strong' : '', iconEl(icon), h('span', 'sk-stat-bar', bar), h('small', '', kit.t(key))));
    }
    const perkText = kit.name(`char.${c.id}.perk`);
    const bio = kit.name(`char.${c.id}.bio`);

    let action: HTMLElement;
    let need: HTMLElement | null = null;
    if (!c.unlocked) {
      const short = c.cost - stones;
      if (short > 0) need = h('p', 'sk-need', iconEl('stone'), h('span', '', kit.t('ui.needStones', { n: kit.num(short) })));
      action = kit.button({
        action: 'climber-unlock',
        label: kit.t('ui.char.unlock', { cost: kit.num(c.cost) }),
        icon: short > 0 ? 'lock' : 'unlock',
        className: 'sk-primary sk-hero',
        disabled: short > 0,
        sound: null,
        onTap: () => {
          const ok = meta.unlockCharacter(c.id);
          kit.play(ok ? 'uiBuy' : 'uiError');
          if (ok) kit.haptic([20, 40, 60]);
        },
      });
    } else {
      action = kit.button({
        action: 'climber-select',
        sound: 'uiSelect',
        label: kit.t(c.selected ? 'ui.char.selected' : 'ui.char.select'),
        icon: c.selected ? 'check' : 'arrow',
        className: c.selected ? 'sk-hero is-settled' : 'sk-primary sk-hero',
        disabled: c.selected,
        onTap: () => {
          meta.selectCharacter(c.id);
          this.refresh();
        },
      });
    }
    return h(
      'div',
      'sk-profile-main',
      h('div', 'sk-name', h('h2', '', kit.name(`char.${c.id}.name`, c.id)), h('small', 'sk-kicker', kit.t(`ui.role.${c.id}`))),
      h('div', 'sk-scroll sk-profile-body', perkText ? h('p', 'sk-perk', iconEl('star'), h('span', '', h('b', 'sk-sr', kit.t('ui.char.perk')), perkText)) : null, bio ? h('p', 'sk-bio', bio) : null),
      block,
      need,
      action,
    );
  }

  // ---------------------------------------------------------------- gear

  private effect(up: UpgradeView): HTMLElement | null {
    const { kit } = this;
    const entry = EFFECTS[up.id];
    if (!entry) return null;
    const levels = { ...kit.ctx.save.data.upgrades, [up.id]: up.level };
    const now = entry[1](levels);
    const line = h('small', 'sk-effect', h('span', '', kit.t(entry[0])), h('b', 'sk-num', now));
    if (up.cost !== null) line.append(iconEl('next'), h('em', 'sk-num', entry[1]({ ...levels, [up.id]: up.level + 1 })));
    return line;
  }

  private gear(): HTMLElement {
    const kit = this.kit;
    const meta = kit.ctx.gameplay.meta;
    const upgrades = meta.listUpgrades();
    const stones = kit.ctx.save.data.stones;
    const grid = h('div', 'sk-gear sk-scroll');
    if (!upgrades.length) grid.append(h('p', 'sk-empty', kit.t('ui.gear.empty')));
    for (const up of upgrades) {
      const max = up.cost === null;
      const short = max ? 0 : up.cost! - stones;
      const poor = short > 0;
      const desc = kit.name(up.descKey);
      const buy = kit.button({
        action: `buy-${up.id}`,
        icon: max ? 'check' : 'stone',
        label: max ? undefined : kit.num(up.cost!),
        aria: max ? kit.t('ui.gear.max') : `${kit.name(up.nameKey, up.id)}: ${kit.t('ui.gear.buy', { cost: kit.num(up.cost!) })}`,
        className: max ? 'sk-buy is-max' : poor ? 'sk-buy is-poor' : 'sk-buy sk-primary',
        disabled: max,
        sound: null,
        onTap: () => {
          this.justBought = up.id;
          const ok = meta.buyUpgrade(up.id);
          this.justBought = null;
          kit.play(ok ? 'uiBuy' : 'uiError');
          kit.haptic(ok ? [15, 35, 50] : 30);
        },
      });
      if (poor) buy.setAttribute('aria-disabled', 'true');
      const bought = this.justBought === up.id;
      const pips = this.pips(up.level, up.maxLevel, kit.t('ui.gear.level', { level: up.level, max: up.maxLevel }));
      if (bought) pips.children[up.level - 1]?.classList.add('is-new');
      const tile = h(
        'article',
        `sk-tile${max ? ' is-max' : poor ? ' is-poor' : ''}${bought ? ' is-bought' : ''}`,
        h('span', 'sk-medal', iconEl(hasIcon(up.id) ? up.id : 'pack')),
        h('div', 'sk-tile-text', h('b', '', kit.name(up.nameKey, up.id)), pips, this.effect(up) ?? h('small', 'sk-effect', desc)),
        h('div', 'sk-tile-buy', buy, poor ? h('small', 'sk-short', kit.t('ui.gear.short', { n: kit.num(short) })) : max ? h('small', '', kit.t('ui.gear.max')) : null),
      );
      tile.title = desc;
      if (bought) tile.append(h('span', 'sk-burst'));
      grid.append(tile);
    }
    return h('section', 'sk-glass sk-shop', grid);
  }

  // ---------------------------------------------------------------- journal

  private journal(): HTMLElement {
    const kit = this.kit;
    const data = kit.ctx.save.data;
    const pages = kit.ctx.content.getJournalPages();
    const isPages = this.journalView === 'pages';
    const found = pages.filter((p) => data.journal.includes(p.id)).length;
    const met = CREATURES.filter(([k]) => data.bestiary.includes(k)).length;
    const side = h('div', 'sk-journal-side');
    for (const view of ['pages', 'creatures'] as const) {
      const [n, total] = view === 'pages' ? [found, pages.length] : [met, CREATURES.length];
      const button = kit.button({
        action: `journal-${view}`,
        sound: 'uiTab',
        icon: view === 'pages' ? 'book' : 'claw',
        label: kit.t(`ui.journal.${view}`),
        className: 'sk-side-tab',
        onTap: () => {
          if (this.journalView === view) return;
          this.journalView = view;
          this.refresh(false, true);
        },
      });
      button.append(h('small', 'sk-num', `${n}/${total}`));
      button.setAttribute('aria-label', `${kit.t(`ui.journal.${view}`)}: ${kit.t('ui.journal.found', { n, total })}`);
      button.setAttribute('aria-pressed', String(this.journalView === view));
      side.append(button);
    }
    return h('section', 'sk-glass sk-journal', side, isPages ? this.chapters(pages) : this.bestiary());
  }

  private chapters(pages: readonly JournalPageDef[]): HTMLElement {
    const { kit } = this;
    const row = h('div', 'sk-chapters sk-scroll');
    if (!pages.length) row.append(h('p', 'sk-empty', kit.t('ui.journal.empty')));
    const byRoute = new Map<RouteId, JournalPageDef[]>();
    pages.forEach((page) => byRoute.set(page.routeId, [...(byRoute.get(page.routeId) ?? []), page]));
    for (const [routeId, list] of byRoute) {
      const chapter = h('section', 'sk-chapter', h('header', '', vista(routeId), h('b', '', kit.name(`route.${routeId}.name`, routeId))));
      for (const page of list) {
        const has = kit.ctx.save.data.journal.includes(page.id);
        const slip = kit.button({ action: `page-${page.id}`, disabled: !has, onTap: () => this.readPage(page) });
        slip.className = `sk-btn sk-slip${has ? '' : ' is-blank'}`;
        slip.append(
          h('small', 'sk-num', String(pages.indexOf(page) + 1)),
          h('span', '', has ? kit.name(page.titleKey, page.id) : kit.t('ui.journal.blank')),
          has ? iconEl('next') : iconEl('lock'),
        );
        chapter.append(slip);
      }
      row.append(chapter);
    }
    return row;
  }

  private bestiary(): HTMLElement {
    const { kit } = this;
    const known = kit.ctx.save.data.bestiary;
    const chosen = this.creature ?? CREATURES.find(([k]) => known.includes(k))?.[0] ?? CREATURES[0][0];
    const grid = h('div', 'sk-beasts');
    for (const [kind] of CREATURES) {
      const has = known.includes(kind);
      const name = has ? kit.name(`creature.${kind}.name`, kind) : kit.t('ui.journal.unknown');
      const tile = kit.button({
        action: `beast-${kind}`,
        aria: name,
        onTap: () => {
          this.creature = kind;
          this.refresh(false);
        },
      });
      tile.className = `sk-btn sk-beast${has ? '' : ' is-blank'}`;
      tile.setAttribute('aria-pressed', String(kind === chosen));
      tile.append(beast(kind));
      grid.append(tile);
    }
    const has = known.includes(chosen);
    const threat = CREATURES.find(([k]) => k === chosen)![1];
    const entry = h(
      'article',
      `sk-entry${has ? '' : ' is-blank'}`,
      h(
        'header',
        '',
        beast(chosen, 'sk-entry-art'),
        h('div', '', h('h2', '', has ? kit.name(`creature.${chosen}.name`, chosen) : kit.t('ui.journal.unknown')), has ? h('span', 'sk-threat', h('small', '', kit.t('ui.journal.threat')), this.pips(threat, 5, kit.t('ui.journal.threat'), 'is-claws')) : null),
      ),
      h(
        'div',
        'sk-scroll',
        has ? h('p', 'sk-survive', iconEl('shield'), h('span', '', h('small', '', kit.t('ui.journal.survive')), kit.t(`ui.beast.${chosen}`))) : null,
        h('p', '', has ? kit.name(`creature.${chosen}.desc`) : kit.t('ui.journal.unmetHint')),
      ),
    );
    return h('div', 'sk-bestiary', grid, entry);
  }

  private readPage(first: JournalPageDef): void {
    const kit = this.kit;
    let page = first;
    this.modals.push(() => {
      const mine = kit.ctx.content.getJournalPages().filter((p) => kit.ctx.save.data.journal.includes(p.id));
      const at = mine.findIndex((p) => p.id === page.id);
      const number = kit.ctx.content.getJournalPages().findIndex((p) => p.id === page.id) + 1;
      const turn = (step: number) => () => {
        page = mine[at + step] ?? page;
        this.modals.refresh();
        document.querySelector('.sk-reader .sk-scroll')?.scrollTo(0, 0);
      };
      const nav = h(
        'footer',
        'sk-turn',
        kit.button({ action: 'page-prev', icon: 'back', aria: kit.t('ui.journal.prev'), className: 'sk-round', disabled: at <= 0, onTap: turn(-1) }),
        h('span', '', kit.t('ui.journal.page', { n: number })),
        kit.button({ action: 'page-next', icon: 'next', aria: kit.t('ui.journal.next'), className: 'sk-round', disabled: at >= mine.length - 1, onTap: turn(1) }),
      );
      const plate = h('div', 'sk-reader-plate', vista(page.routeId), h('small', 'sk-kicker', kit.name(`route.${page.routeId}.name`, page.routeId)), nav);
      return dialog(kit, kit.name(page.titleKey, page.id), 'sk-reader', () => this.modals.pop(), plate, h('div', 'sk-scroll sk-paper', h('p', '', kit.name(page.bodyKey))));
    });
  }
}
