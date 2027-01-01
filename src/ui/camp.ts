/** The base camp hub: expedition, climbers, gear and journal, as glass over the live camp. */
import * as THREE from 'three';
import { getCharacterDef } from '../core/constants';
import type { CharacterId, CharacterView, CreatureKind, JournalPageDef, MetaApi, NpcId, RouteId, RouteView, UpgradeView, ExpressionId } from '../core/types';
import { upgradeEffects } from '../gameplay/upgrades';
import { beast, cardArt, fullArt, vista } from './art';
import { h, iconEl, type Child } from './dom';
import { hasIcon, type IconName } from './icons';
import { Goals, perkRibbon } from './goals';
import { dialog, type Kit, type Modals } from './kit';
import { difficultyPips } from './logic';
import { journey } from './menus';
import type { PartyGate } from './party/gate';
import type { SettingsUi } from './settings';
import { Slider } from './slider';
import { Wardrobe } from './wardrobe';
import type { CampView } from '../meta';

type Choice = RouteId | 'daily';
/** Faces the run may need besides the plain one. */
const MOODS: ExpressionId[] = ['strained', 'hurt', 'cold'];

type Tab = 'expedition' | 'goals' | 'climbers' | 'gear' | 'journal';

const TABS: [Tab, IconName, NpcId][] = [
  ['expedition', 'map', 'pema'],
  ['goals', 'star', 'tenzin'],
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

type Daily = ReturnType<MetaApi['getDaily']>;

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
  private stage: HTMLElement | null = null;
  private chip = h('div');
  private talk = h('div');
  private talkOf: NpcId | null = null;
  private tabButtons: [Tab, HTMLButtonElement][] = [];
  private adsTab: HTMLButtonElement | null = null;
  /** The row of routes, kept between visits so its pictures are decoded once. */
  private routes: { key: string; slider: Slider; choices: Choice[]; cards: HTMLElement[]; pick: (choice: Choice, tapped: boolean) => void } | null = null;
  private gearAt = 0;
  /** What the meta layer shows today; read again at every redraw. */
  private view: CampView | null = null;
  private goals: Goals;
  private wardrobe: Wardrobe;
  private dressing = false;
  private rank = h('div', 'sk-chip-slot');
  /** The mountain each picture showed, so that the run is the one that was looked at. */
  private seeds = new Map<Choice, number>();

  constructor(
    private kit: Kit,
    private modals: Modals,
    private settings: SettingsUi,
    private party: PartyGate,
  ) {
    this.goals = new Goals(kit, modals, (enter) => this.refresh(false, enter));
    this.wardrobe = new Wardrobe(kit, () => this.refresh(false), () => {
      this.dressing = false;
      this.refresh(false, true);
    });
  }

  /** Called when the camp is entered: a new line of talk for each character. */
  enter(): void {
    for (const id of Object.keys(this.lineIndex) as NpcId[]) this.lineIndex[id]++;
    this.stonesShown = null;
    this.climber = null;
    this.showcase = false;
    this.dressing = false;
    this.seeds.clear();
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

  /** The whole screen. Built on arrival; after that `refresh` changes only what differs. */
  build(): HTMLElement {
    const kit = this.kit;
    const t = (key: string) => kit.t(key);
    this.chip = h('div', 'sk-chip-slot');
    this.talk = h('div', 'sk-talk');
    this.talkOf = null;
    this.rank = h('div', 'sk-chip-slot');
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
      this.talk,
      this.rank,
      this.chip,
      kit.button({ action: 'settings', icon: 'gear', aria: t('ui.settings'), className: 'sk-round', sound: 'uiOpen', onTap: () => this.settings.openSettings() }),
    );

    const dock = h('nav', 'sk-glass sk-dock');
    this.tabButtons = [];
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
          this.dressing = false;
          this.refresh(false, true);
        },
      });
      this.tabButtons.push([tab, button]);
      dock.append(button);
    }
    this.adsTab = kit.button({
      action: 'remove-ads',
      icon: 'noads',
      label: t('ui.ads.remove'),
      className: 'sk-tab sk-tab-ads',
      onTap: () => this.settings.openRemoveAds(),
    });
    dock.append(h('i', 'sk-dock-gap'), this.adsTab);

    this.stage = h('main', 'sk-stage');
    this.root = h('div', 'sk-screen sk-camp', top, this.stage, dock);
    this.fill();
    return this.root;
  }

  private facesFor = '';
  /** What a run will show of the climber in these clothes, made while there is time. */
  private prepareFaces(): void {
    const { kit } = this;
    const climber = kit.ctx.save.data.selectedCharacter;
    const key = `${climber} ${JSON.stringify(kit.ctx.progress?.equipped ?? null)}`;
    if (key === this.facesFor) return;
    this.facesFor = key;
    kit.prepareFace(climber, 160);
    if (kit.ctx.render.tier !== 'low') for (const mood of MOODS) kit.prepareFace(climber, 160, mood);
  }

  /** Brings every part that can change up to date. */
  private fill(): void {
    const { kit, stage } = this;
    if (!stage) return;
    this.view = kit.campView();
    const { view } = this;
    this.prepareFaces();
    if (view) {
      this.rank.replaceChildren(this.goals.rankChip(view));
      if (view.autoPaid > 0) this.thank(view.autoPaid);
    }
    const stones = kit.ctx.save.data.stones;
    if (stones !== this.stonesShown || !this.chip.firstChild) {
      const chip = kit.stonesChip(stones);
      if (this.stonesShown !== null && this.stonesShown !== stones) {
        kit.countUp(chip.querySelector('b')!, this.stonesShown, stones, (n) => kit.num(n), 600);
        chip.classList.add('is-changed');
      }
      this.stonesShown = stones;
      this.chip.replaceChildren(chip);
    }
    for (const [tab, button] of this.tabButtons) {
      button.setAttribute('aria-current', String(tab === this.tab));
      if (tab !== 'goals') continue;
      button.querySelector('.sk-badge')?.remove();
      if (view?.waiting) button.append(h('i', 'sk-badge', String(view.waiting)));
    }
    this.adsTab?.querySelector('.sk-ic')?.replaceWith(iconEl(kit.ctx.monetization.adsRemoved ? 'check' : 'noads'));
    const npc = TABS.find(([tab]) => tab === this.tab)![2];
    if (npc !== this.talkOf) {
      this.talkOf = npc;
      this.talk.replaceChildren(this.speech(npc) as Node);
    }
    stage.className = `sk-stage is-${this.tab}`;
    this.syncCamera();
    stage.replaceChildren(...(this.buildTab().filter(Boolean) as Node[]));
    this.justBought = null;
  }

  private thanked = 0;
  /** Missions of an earlier day that were never collected were paid by themselves: say so once. */
  private thank(stones: number): void {
    if (stones === this.thanked) return;
    this.thanked = stones;
    this.kit.ctx.events.emit('ui:toast', { key: 'meta.missions.autoPaid', params: { n: this.kit.num(stones) } });
  }

  /** Redraws the open tab, keeping scroll positions. `enter` replays the panel entrance. */
  refresh(keepScroll = true, enter = false): void {
    const { root, stage } = this;
    if (!root?.isConnected || !stage) return;
    const scrolls = Array.from(stage.querySelectorAll('.sk-scroll'), (el) => el.scrollTop);
    root.classList.remove('is-still');
    this.fill();
    stage.classList.toggle('is-still', !enter);
    if (keepScroll) stage.querySelectorAll('.sk-scroll').forEach((el, i) => (el.scrollTop = scrolls[i] ?? 0));
  }

  /** Left and right on a keyboard. */
  slide(step: number): boolean {
    if (this.tab !== 'expedition' || !this.routes) return false;
    this.routes.slider.step(step);
    return true;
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
      case 'goals':
        return [this.view ? this.goals.panel(this.view) : null];
      case 'climbers':
        if (this.dressing && this.view) return [this.wardrobe.panel(this.view)];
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

  /** One place in the gallery: a strip while shut, the whole picture while open. */
  private galleryCard(choice: Choice, routeId: RouteId, name: string, locked: boolean, top: Child[], note: Child, biomes: RouteView['biomes'], pick: () => void): HTMLElement {
    const { kit } = this;
    const card = kit.button({ action: `route-${choice}`, sound: null, onTap: pick });
    card.className = `sk-btn sk-card${locked ? ' is-locked' : ''}`;
    card.append(
      cardArt(routeId),
      h('span', 'sk-card-strip', iconEl(locked ? 'lock' : choice === 'daily' ? 'star' : 'summit'), h('b', '', name)),
      h('span', 'sk-card-open', h('span', 'sk-card-top', ...top), h('span', 'sk-card-text', h('span', 'sk-card-name', h('b', '', name), h('span', 'sk-card-way', ...biomes.map((biome) => iconEl(biome)))), note)),
    );
    const enlarge = kit.button({ action: `preview-${choice}`, icon: 'expand', aria: `${name}: ${kit.t('ui.route.preview')}`, className: 'sk-round sk-enlarge', sound: 'uiOpen', onTap: () => this.openPicture(choice) });
    return h('div', 'sk-slot', card, enlarge);
  }

  private routeCard(r: RouteView, pick: () => void): HTMLElement {
    const { kit } = this;
    const best = this.view?.bests[r.id];
    const note = !r.unlocked
      ? h('small', '', this.lockReason(r))
      : best
        ? h('small', 'sk-best', iconEl('trophy'), h('span', 'sk-num', kit.num(best.score)))
        : h('small', '', kit.t('ui.route.unclimbed'));
    const top = [
      this.pips(difficultyPips(r.difficulty), 5, kit.t('ui.route.difficulty'), 'is-peaks'),
      r.unlocked ? (r.summits > 0 ? h('span', 'sk-tag is-gold', iconEl('summit'), h('b', 'sk-num', String(r.summits))) : null) : h('span', 'sk-tag', iconEl('lock'), h('b', '', kit.t('ui.locked'))),
    ];
    return this.galleryCard(r.id, r.id, kit.name(`route.${r.id}.name`, r.id), !r.unlocked, top, note, r.biomes, pick);
  }

  /** Climbs until the Daily Expedition opens; 0 once it is open. */
  private get dailyOpensIn(): number {
    return this.view && !this.view.features.daily ? (this.view.opensIn.daily ?? 1) : 0;
  }

  private lockReason(route: RouteView, choice: Choice = route.id): string {
    const { kit } = this;
    if (choice === 'daily') return kit.t('meta.unlock.in', { n: this.dailyOpensIn });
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
    const key = JSON.stringify([kit.ctx.i18n.language, routes, daily, this.view?.bests, this.view?.dailyBest, this.view?.opensIn.daily]);
    if (this.routes?.key !== key) this.routes = this.routeRow(key, routes, daily);
    const { slider, choices, cards } = this.routes;
    this.press(cards, choices);
    const at = choices.indexOf(this.routeChoice);
    if (at !== slider.index) slider.go(at, false);
    return [slider.element, this.brief(routes, daily)];
  }

  private press(cards: HTMLElement[], choices: Choice[]): void {
    cards.forEach((card, i) => card.firstElementChild!.setAttribute('aria-pressed', String(choices[i] === this.routeChoice)));
  }

  private routeRow(key: string, routes: RouteView[], daily: Daily): NonNullable<CampScreen['routes']> {
    const kit = this.kit;
    const pick = (choice: Choice, tapped: boolean) => {
      const row = this.routes;
      if (!row) return;
      if (tapped) {
        const at = row.choices.indexOf(choice);
        // The first tap opens and chooses; the next one shows the whole picture.
        if (this.routeChoice === choice && row.slider.open === at) {
          kit.play('uiOpen');
          this.openPicture(choice);
          return;
        }
        kit.play(row.cards[at].querySelector('.is-locked') ? 'uiLocked' : 'uiTap');
        row.slider.go(at);
      }
      if (this.routeChoice === choice) return;
      this.routeChoice = choice;
      this.press(row.cards, row.choices);
      const old = this.stage?.querySelector('.sk-brief');
      if (!old) return;
      const next = this.brief(meta.listRoutes(), meta.getDaily());
      next.classList.add('is-swap');
      old.replaceWith(next);
    };
    const meta = kit.ctx.gameplay.meta;
    const home = routes.find((r) => r.id === daily.routeId) ?? routes[0];
    const closed = this.dailyOpensIn;
    const best = this.view?.dailyBest;
    const today = this.galleryCard(
      'daily',
      daily.routeId,
      kit.t('ui.daily'),
      closed > 0,
      [h('span', 'sk-tag is-gold', iconEl('star'), h('b', '', kit.t('ui.today'))), h('span', 'sk-tag', this.date(daily.dayKey))],
      closed > 0 ? h('small', '', kit.t('meta.unlock.in', { n: closed })) : best ? h('small', 'sk-best', iconEl('trophy'), h('span', 'sk-num', kit.num(best.score))) : h('small', '', kit.t('ui.route.unclimbed')),
      home.biomes,
      () => pick('daily', true),
    );
    const choices: Choice[] = ['daily', ...routes.map((r) => r.id)];
    const cards = [today, ...routes.map((r) => this.routeCard(r, () => pick(r.id, true)))];
    const slider = new Slider(kit, {
      items: cards,
      label: kit.t('ui.route.list'),
      align: 'gallery',
      start: Math.max(0, choices.indexOf(this.routeChoice!)),
      arrows: { prev: 'route-prev', next: 'route-next', prevLabel: kit.t('ui.route.prev'), nextLabel: kit.t('ui.route.next') },
      onSettle: (i) => pick(choices[i], false),
    });
    return { key, slider, choices, cards, pick };
  }

  /** Everything the panel and the full picture say about a choice. */
  private about(choice: Choice, routes: RouteView[], daily: Daily): { route: RouteView; name: string; title: string; kicker: string | null; text: string; locked: boolean } {
    const { kit } = this;
    const isDaily = choice === 'daily';
    const route = routes.find((r) => r.id === (isDaily ? daily.routeId : choice)) ?? routes[0];
    const locked = isDaily ? this.dailyOpensIn > 0 : !route.unlocked;
    const name = kit.name(`route.${route.id}.name`, route.id);
    return {
      route,
      name,
      title: isDaily ? kit.t('ui.daily') : name,
      kicker: isDaily ? `${kit.t('ui.daily')}, ${this.date(daily.dayKey)}` : null,
      text: isDaily ? kit.t('ui.daily.desc') : kit.name(`route.${route.id}.desc`),
      locked,
    };
  }

  private setOut(action: string, choice: Choice, route: RouteView, locked: boolean): HTMLButtonElement {
    const { kit } = this;
    return kit.button({
      action,
      label: kit.t(locked ? 'ui.locked' : 'ui.route.setout'),
      icon: locked ? 'lock' : 'summit',
      className: 'sk-primary sk-hero',
      disabled: locked,
      onTap: () => {
        this.modals.clear();
        kit.loadingRoute = route.id;
        // The run cannot make portraits. The plain one is a must; moods come from quiet frames at camp.
        kit.portraitUrl(kit.ctx.save.data.selectedCharacter, 160);
        void kit.ctx.flow.startRun(route.id, choice === 'daily' ? { daily: true } : { seed: this.seeds.get(choice) });
      },
    });
  }

  /** The mountain this choice stands for: today's, or one picked now and kept until the run. */
  private seedOf(choice: Choice, daily: Daily): number {
    if (choice === 'daily') return daily.seed;
    let seed = this.seeds.get(choice);
    if (seed === undefined) this.seeds.set(choice, (seed = this.kit.ctx.debug.seed ?? 1 + Math.floor(Math.random() * 2147483646)));
    return seed;
  }

  /** The route's picture as large as the screen allows, with the very map of the run under it. */
  private openPicture(choice: Choice): void {
    const { kit } = this;
    let map: ReturnType<NonNullable<typeof kit.ctx.map>['preview']> | null = null;
    let shown: string | null = null;
    this.modals.push(
      () => {
        const meta = kit.ctx.gameplay.meta;
        const daily = meta.getDaily();
        const { route, title, kicker, text, locked } = this.about(choice, meta.listRoutes(), daily);
        // A redraw (another language, ads removed) keeps the drawing unless its words changed.
        if (kit.ctx.map && shown !== kit.ctx.i18n.language) {
          map?.dispose();
          map = kit.ctx.map.preview(route.id, this.seedOf(choice, daily));
          shown = kit.ctx.i18n.language;
        }
        return dialog(
          kit,
          title,
          'sk-preview',
          () => this.modals.pop(),
          h('div', `sk-preview-art${map ? ' has-map' : ''}`, fullArt(route.id), map ? h('div', 'sk-preview-map', map.element) : null),
          h(
            'div',
            'sk-preview-side',
            h(
              'div',
              'sk-scroll',
              kicker ? h('small', 'sk-kicker', kicker) : null,
              this.pips(difficultyPips(route.difficulty), 5, kit.t('ui.route.difficulty'), 'is-peaks'),
              h('p', '', text),
              locked ? h('p', 'sk-why', iconEl('lock'), h('span', '', this.lockReason(route, choice))) : null,
              h('h3', '', kit.t('ui.route.journey')),
              journey(kit, route.biomes),
            ),
            this.setOut('preview-set-out', choice, route, locked),
          ),
        );
      },
      () => map?.dispose(),
      true,
    );
  }

  /** What the chosen route is, and the way out. */
  private brief(routes: RouteView[], daily: Daily): HTMLElement {
    const kit = this.kit;
    const choice = this.routeChoice!;
    const { route, name, kicker, text, locked } = this.about(choice, routes, daily);
    return h(
      'section',
      'sk-glass sk-brief',
      h(
        'div',
        'sk-scroll sk-brief-body',
        kicker ? h('small', 'sk-kicker', kicker) : null,
        h('h2', '', name),
        h('p', '', locked ? this.lockReason(route, choice) : text),
      ),
      journey(kit, route.biomes),
      h('div', 'sk-brief-go', this.party.entry('camp'), this.setOut('set-out', choice, route, locked)),
    );
  }

  // ---------------------------------------------------------------- climbers

  private climbers(): Child[] {
    const kit = this.kit;
    const meta = kit.ctx.gameplay.meta;
    const characters = meta.listCharacters();
    const viewed = characters.find((c) => c.id === this.climber) ?? characters.find((c) => c.selected) ?? characters[0];
    const roster = h('div', 'sk-roster');
    const faces = new Map<CharacterId, HTMLElement>();
    for (const c of characters) {
      const button = kit.button({
        action: `climber-${c.id}`,
        sound: c.unlocked ? 'uiTab' : 'uiLocked',
        aria: kit.name(`char.${c.id}.name`, c.id),
        onTap: () => {
          if ((this.climber ?? viewed?.id) === c.id) return;
          this.climber = c.id;
          for (const [id, face] of faces) face.setAttribute('aria-pressed', String(id === c.id));
          panel.querySelector('.sk-profile-main')?.replaceWith(this.profile(c));
          panel.parentElement?.querySelector('.sk-stand')?.remove();
          const stand = this.stand(c);
          if (stand) panel.after(stand);
        },
      });
      button.className = `sk-btn sk-face${c.unlocked ? '' : ' is-locked'}${c.selected ? ' is-chosen' : ''}`;
      button.setAttribute('aria-pressed', String(c.id === viewed?.id));
      button.append(kit.portrait(c.id, '', 160));
      if (!c.unlocked) button.append(h('span', 'sk-face-mark', iconEl('lock')));
      else if (c.selected) button.append(h('span', 'sk-face-mark is-on', iconEl('check')));
      faces.set(c.id, button);
      roster.append(button);
    }
    const panel = h('section', 'sk-glass sk-profile', roster, viewed ? this.profile(viewed) : null);
    return viewed ? [panel, this.stand(viewed)] : [panel];
  }

  /** The figure in the camp is the chosen climber. While looking at someone else, show their picture. */
  private stand(viewed: CharacterView): HTMLElement | null {
    if (this.preview(viewed.selected ? null : viewed.id) || viewed.selected) return null;
    return h('div', 'sk-stand', this.kit.portrait(viewed.id, 'is-large', 512));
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

    const title = this.view?.equipped.title;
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
      h(
        'div',
        'sk-name',
        h('h2', '', kit.name(`char.${c.id}.name`, c.id)),
        h('small', 'sk-kicker', title && c.selected ? kit.t(`meta.cos.${title}`) : kit.t(`ui.role.${c.id}`)),
        this.view && c.unlocked
          ? kit.button({
              action: 'wardrobe',
              icon: 'person',
              label: kit.t('meta.wardrobe'),
              className: 'sk-dress',
              onTap: () => {
                this.climber = null;
                this.dressing = true;
                this.refresh(false, true);
              },
            })
          : null,
      ),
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
    if (!upgrades.length) return h('section', 'sk-glass sk-shop', h('p', 'sk-empty', kit.t('ui.gear.empty')));
    // Columns of three: they fill a wide screen, and slide sideways on a narrow one.
    const columns: HTMLElement[] = [];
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
        h('div', 'sk-tile-buy', buy, up.fullCost && !poor ? h('small', 'sk-was', h('s', 'sk-num', kit.num(up.fullCost))) : poor ? h('small', 'sk-short', kit.t('ui.gear.short', { n: kit.num(short) })) : max ? h('small', '', kit.t('ui.gear.max')) : null),
      );
      tile.title = desc;
      if (bought) tile.append(h('span', 'sk-burst'));
      if ((columns[columns.length - 1]?.childElementCount ?? 3) >= 3) columns.push(h('div', 'sk-gear-column'));
      columns[columns.length - 1].append(tile);
    }
    const slider = new Slider(kit, { items: columns, className: 'sk-gear', label: kit.t('ui.tab.gear'), align: 'start', start: this.gearAt, onMove: (i) => (this.gearAt = i) });
    return h('section', 'sk-glass sk-shop', slider.element);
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
    if (!pages.length) return h('p', 'sk-empty', kit.t('ui.journal.empty'));
    const chapters: HTMLElement[] = [];
    const byRoute = new Map<RouteId, JournalPageDef[]>();
    pages.forEach((page) => byRoute.set(page.routeId, [...(byRoute.get(page.routeId) ?? []), page]));
    for (const [routeId, list] of byRoute) {
      const chapter = h('section', 'sk-chapter', h('header', '', cardArt(routeId), h('b', '', kit.name(`route.${routeId}.name`, routeId))));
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
      const set = this.view?.collections.find((c) => c.kind === 'chapter' && c.routeId === routeId);
      if (set) chapter.append(perkRibbon(kit, set));
      chapters.push(chapter);
    }
    return new Slider(kit, { items: chapters, className: 'sk-chapters', label: kit.t('ui.journal.pages'), align: 'start' }).element;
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
    const set = this.view?.collections.find((c) => c.kind === 'bestiary');
    if (set) entry.append(perkRibbon(kit, set));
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
