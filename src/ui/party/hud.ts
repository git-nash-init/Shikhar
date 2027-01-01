/**
 * What a party adds to the display in a run: who is with me and how they are, what to do when
 * someone is down, and the marks and greetings. Everything is made once; afterwards only values
 * that changed are written, ten times a second at most, and bars move by transform.
 */
import { SLOT_COLOURS } from '../../coop/types';
import { COOP, type EmoteKind, type HeroView, type PartyApi, type PingKind } from '../../net';
import { attrSetter, classToggler, fillSetter, h, iconEl, moment, styleSetter, textSetter } from '../dom';
import type { IconName } from '../icons';
import type { Kit } from '../kit';

const PINGS: [PingKind, IconName][] = [['thisWay', 'arrow'], ['danger', 'warn'], ['help', 'heal'], ['wait', 'hand'], ['gather', 'camp'], ['item', 'star']];
const EMOTES: [EmoteKind, string][] = [['wave', '👋'], ['nice', '👍'], ['thanks', '🙏'], ['cheer', '🎉'], ['sorry', '😅'], ['tired', '😮‍💨']];
/** Gestures of the whole body, from the wardrobe: offered only to a player who has earned them. */
const GESTURES: [EmoteKind, string, string][] = [['dance', '💃', 'emote.dance'], ['snowball', '❄️', 'emote.snowball']];
const TICK = 0.1;
/** From here on the prompt says what to do; further away it only says where. */
const NEAR = 6;
/** How far ahead a mark lands. */
const AHEAD = 14;
const TRAY_SECONDS = 6;

interface Row {
  el: HTMLElement;
  on(value: boolean): void;
  name(value: string): void;
  colour(value: string): void;
  health(percent: number): void;
  low(value: boolean): void;
  down(value: boolean): void;
  away(value: boolean): void;
  label(value: string): void;
}

/** What the band in the middle says. Pure, for tests. */
export type Band =
  | { kind: 'none' }
  | { kind: 'down'; helper: string | null; near: boolean; progress: number }
  | { kind: 'help'; name: string; metres: number; progress: number }
  | { kind: 'host' };

export interface BandInput {
  down: boolean;
  ownRevive: number;
  hostSilent: boolean;
  x: number;
  z: number;
  heroes: readonly Pick<HeroView, 'x' | 'z' | 'down' | 'fresh' | 'reviveProgress' | 'slot'>[];
  nameOf: (slot: number) => string;
}

export function bandFor(i: BandInput): Band {
  let best: (typeof i.heroes)[number] | null = null;
  let metres = Infinity;
  for (const hero of i.heroes) {
    // Lying down one needs someone who stands; standing, the one who lies.
    if (!hero.fresh || hero.down === i.down) continue;
    const d = Math.hypot(hero.x - i.x, hero.z - i.z);
    if (d < metres) {
      metres = d;
      best = hero;
    }
  }
  if (i.down) {
    const helping = best !== null && metres <= COOP.reviveMetres * 1.3 && i.ownRevive > 0;
    return { kind: 'down', helper: helping ? i.nameOf(best!.slot) : null, near: metres < 40, progress: i.ownRevive };
  }
  if (best) return { kind: 'help', name: i.nameOf(best.slot), metres, progress: best.reviveProgress };
  return i.hostSilent ? { kind: 'host' } : { kind: 'none' };
}

export class PartyHud {
  readonly element = h('div', 'skp-hud');
  hostSilent = false;
  private party: PartyApi | null = null;
  private since = 0;
  private readonly rows: Row[] = [];
  private readonly band = h('div', 'skp-band');
  private readonly bandTitle = h('b');
  private readonly bandSub = h('span');
  private readonly bandOn = classToggler(this.band, 'is-on');
  private readonly bandDown = classToggler(this.band, 'is-down');
  private readonly bandBar = h('i');
  private readonly bandHasBar = classToggler(this.band, 'has-bar');
  private readonly setTitle = textSetter(this.bandTitle);
  private readonly setSub = textSetter(this.bandSub);
  private readonly setBar = fillSetter(this.bandBar);
  private readonly enter = moment(this.band, [{ transform: 'translateX(-50%) translateY(10px)', opacity: 0 }, { transform: 'translateX(-50%)', opacity: 1 }], 180);
  private bandKind = 'none';
  private signal: HTMLButtonElement;
  private tray = h('div', 'skp-tray');
  private trayFor = 0;
  /** Which row the number keys speak of: 0 shut, 1 places, 2 feelings. */
  private keyRow = 0;

  private gestureOff: ((on: boolean) => void)[] = [];
  private gestureOwned: boolean[] = [];

  constructor(private readonly kit: Kit) {
    const mates = h('div', 'skp-mates');
    for (let i = 0; i < 3; i++) {
      const name = h('b');
      const fill = h('i');
      const el = h('div', 'skp-mate', h('i', 'skp-mate-mark'), name, h('span', 'skp-mate-bar', fill), h('span', 'skp-mate-down', iconEl('heart')), h('span', 'skp-mate-away', iconEl('wifi')));
      el.setAttribute('role', 'img');
      mates.append(el);
      this.rows.push({
        el, on: classToggler(el, 'is-on'), name: textSetter(name), colour: styleSetter(el, '--slot'), health: fillSetter(fill), low: classToggler(el, 'is-low'),
        down: classToggler(el, 'is-down'), away: classToggler(el, 'is-away'), label: attrSetter(el, 'aria-label'),
      });
    }
    this.band.setAttribute('role', 'status');
    this.band.append(this.bandTitle, this.bandSub, h('span', 'skp-band-bar', this.bandBar));
    this.signal = this.signalButton();
    this.element.append(mates, this.band, this.signal, this.tray);
    this.fillTray();
    window.addEventListener('keydown', this.onKey, { capture: true });
  }

  follow(party: PartyApi | null): void {
    this.party = party;
    this.hostSilent = false;
  }

  show(on: boolean): void {
    const live = on && this.kit.ctx.coop !== null;
    this.element.classList.toggle('is-on', live);
    this.since = TICK;
    if (live) return this.ownGestures();
    this.openTray(0);
    for (const row of this.rows) row.on(false);
    this.bandOn(false);
    this.bandKind = 'none';
  }

  relabel(): void {
    const next = this.signalButton();
    this.signal.replaceWith(next);
    this.signal = next;
    this.fillTray();
    this.bandKind = '';
  }

  private signalButton(): HTMLButtonElement {
    const { kit } = this;
    return kit.button({ action: 'party-signal', icon: 'chat', aria: kit.t('party.run.signal'), className: 'sk-round skp-signal', onTap: () => this.openTray(this.trayFor > 0 ? 0 : 1) });
  }

  private fillTray(): void {
    const { kit } = this;
    const row = (title: string, items: HTMLElement[]) => {
      const el = h('div', 'skp-tray-row', ...items);
      el.setAttribute('role', 'group');
      el.setAttribute('aria-label', title);
      return el;
    };
    const button = (action: string, mark: HTMLElement, label: string, n: number, onTap: () => void) => {
      const el = kit.button({ action, className: 'skp-say-btn', sound: null, onTap });
      el.append(mark, h('small', '', label), h('kbd', '', String(n)));
      return el;
    };
    this.tray.replaceChildren(
      row(kit.t('party.run.places'), PINGS.map(([kind, icon], i) => button(`ping-${kind}`, iconEl(icon), kit.t(`party.ping.${kind}`), i + 1, () => this.ping(kind)))),
      row(kit.t('party.run.feelings'), [
        ...EMOTES.map(([kind, face], i) => button(`emote-${kind}`, h('span', 'skp-face-mark', face), kit.t(`party.emote.${kind}`), i + 1, () => this.emote(kind))),
        ...GESTURES.map(([kind, face], i) => {
          const el = button(`emote-${kind}`, h('span', 'skp-face-mark', face), kit.t(`party.emote.${kind}`), EMOTES.length + i + 1, () => this.emote(kind));
          this.gestureOff[i] = classToggler(el, 'is-off');
          return el;
        }),
      ]),
    );
    this.ownGestures();
  }

  /** Which wardrobe gestures this player may show. Looked up when a run begins, not while playing. */
  private ownGestures(): void {
    const { progress } = this.kit.ctx;
    GESTURES.forEach(([, , id], i) => {
      this.gestureOwned[i] = progress?.owns(id) === true;
      this.gestureOff[i]?.(!this.gestureOwned[i]);
    });
  }

  private openTray(row: number): void {
    this.keyRow = row;
    this.trayFor = row > 0 ? TRAY_SECONDS : 0;
    this.tray.classList.toggle('is-on', row > 0);
    this.tray.classList.toggle('is-second', row === 2);
  }

  /** G opens the marks, once more the greetings, once more shuts; 1 to 6 choose while it is open. */
  private onKey = (event: KeyboardEvent): void => {
    const { flow, coop } = this.kit.ctx;
    if (flow?.state !== 'run' || !coop || event.repeat) return;
    if (event.code === 'KeyG') return this.openTray((this.keyRow + 1) % 3);
    const n = this.keyRow > 0 ? /^(?:Digit|Numpad)([1-8])$/.exec(event.code) : null;
    if (!n) return;
    const at = Number(n[1]) - 1;
    // 7 and 8 are the gestures of the second row, for those who have them.
    if (at >= EMOTES.length && (this.keyRow !== 2 || !this.gestureOwned[at - EMOTES.length])) return;
    // These numbers also light flares and drink tea.
    event.stopImmediatePropagation();
    if (this.keyRow === 1) this.ping(PINGS[Number(n[1]) - 1][0]);
    else this.emote(at < EMOTES.length ? EMOTES[at][0] : GESTURES[at - EMOTES.length][0]);
  };

  /** Help and gather are here; everything else is where the player looks. */
  private ping(kind: PingKind): void {
    const { ctx } = this.kit;
    const { x, z } = ctx.player.position;
    this.openTray(0);
    if (!ctx.coop) return;
    if (kind === 'help' || kind === 'gather') ctx.coop.ping(kind, x, z);
    else {
      const e = ctx.render.camera.matrixWorld.elements;
      const length = Math.hypot(e[8], e[10]) || 1;
      const ahead = kind === 'item' ? AHEAD / 2 : AHEAD;
      ctx.coop.ping(kind, x - (e[8] / length) * ahead, z - (e[10] / length) * ahead);
    }
    this.kit.play('partyPing');
    this.kit.haptic();
  }

  private emote(kind: EmoteKind): void {
    this.openTray(0);
    this.kit.ctx.coop?.emote(kind);
    this.kit.play('uiSelect');
    this.kit.haptic();
  }

  update(dt: number): void {
    if (this.trayFor > 0 && (this.trayFor -= dt) <= 0) this.openTray(0);
    if ((this.since += dt) < TICK) return;
    this.since = 0;
    const { party, kit } = this;
    const { coop } = kit.ctx;
    if (!party || !coop) return;
    const { members, self } = party.state;
    let at = 0;
    for (const m of members) {
      if (m.slot === self || at >= this.rows.length) continue;
      const row = this.rows[at++];
      let view: HeroView | undefined;
      for (const hero of party.heroes) if (hero.slot === m.slot) view = hero;
      const percent = view ? Math.round(Math.max(0, Math.min(1, view.health)) * 50) * 2 : 100;
      const down = view?.down === true;
      row.name(m.name);
      row.colour(SLOT_COLOURS[m.slot % SLOT_COLOURS.length]);
      row.health(down ? 0 : percent);
      row.low(percent <= 30 && !down);
      row.down(down);
      row.away(!m.connected);
      row.label(m.name);
      row.on(true);
    }
    while (at < this.rows.length) this.rows[at++].on(false);
    this.drawBand(party);
  }

  private nameOf = (slot: number): string => {
    for (const m of this.party?.state.members ?? []) if (m.slot === slot) return m.name;
    return '';
  };

  private readonly input: BandInput = { down: false, ownRevive: 0, hostSilent: false, x: 0, z: 0, heroes: [], nameOf: this.nameOf };

  private drawBand(party: PartyApi): void {
    const { kit, input } = this;
    const { player, gameplay } = kit.ctx;
    input.down = gameplay.run?.down === true;
    input.ownRevive = party.ownRevive;
    input.hostSilent = this.hostSilent;
    input.x = player.position.x;
    input.z = player.position.z;
    input.heroes = party.heroes;
    const band = bandFor(input);
    if (band.kind !== this.bandKind) {
      this.bandKind = band.kind;
      this.bandOn(band.kind !== 'none');
      this.bandDown(band.kind === 'down');
      if (band.kind !== 'none') this.enter();
    }
    if (band.kind === 'none') return;
    const progress = band.kind === 'host' ? 0 : band.progress;
    this.bandHasBar(progress > 0);
    this.setBar(Math.round(progress * 50) * 2);
    if (band.kind === 'down') {
      this.setTitle(kit.t('party.run.down'));
      this.setSub(band.helper ? kit.t('party.run.helped', { name: band.helper }) : kit.t(band.near ? 'party.run.downSub' : 'party.run.downAlone'));
    } else if (band.kind === 'host') {
      this.setTitle(kit.t('party.run.hostSilent'));
      this.setSub('');
    } else {
      this.setTitle(band.progress > 0 && band.metres < NEAR ? kit.t('party.run.helping', { name: band.name }) : band.metres < NEAR ? kit.t('party.run.near', { name: band.name }) : kit.t('party.run.away', { name: band.name, m: Math.round(band.metres) }));
      this.setSub('');
    }
  }
}
