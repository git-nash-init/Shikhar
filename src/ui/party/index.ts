/**
 * Playing together, as the player sees it: what is going on, and what each button does. The
 * screens are drawn by `Panel`, the display in a run by `PartyHud`; both only read from here.
 *
 * The network layer does the work and the run starts by itself when the party has agreed
 * (src/coop). This file keeps the friends' side going: who is told that this player is at
 * camp, whose invitation is on show, and what to say when something fails.
 */
import './party.css';
import { Capacitor } from '@capacitor/core';
import type { CharacterId, GameState, RouteId } from '../../core/types';
import { checkName, readInvite, showCode, tidyName, type CoopResult, type NetApi, type NetErrorCode, type PartyApi, type PartyMail, type PartyNotice, type PartyState } from '../../net';
import { h, iconEl } from '../dom';
import { dialog, type Kit, type Modals } from '../kit';
import { appLink, cameBack, markTried, offersApp, type HowToJoin } from './applink';
import { PartyHud } from './hud';
import { Panel } from './panel';
import { PARTY_STRINGS } from './strings';
import { partyTally } from './tally';
import { codeOf, troubleFor, type Trouble } from './trouble';

export type Tab = 'friends' | 'room' | 'local';
export type View = 'where' | 'name' | 'home' | 'lobby' | 'invite' | 'localAdd' | 'localJoin';

export interface Busy {
  key: string;
  params?: Record<string, string>;
}

/** The screens on which a notice with buttons may appear. Never over a run. */
const NOTICE_STATES: readonly GameState[] = ['menu', 'camp', 'runOver'];
const REQUEST_NOTICE_MS = 12_000;
const LINK_NOTICE_MS = 300_000;

interface Notice {
  el: HTMLElement;
  left: HTMLElement;
  until: number;
  /** Seconds are shown for what really runs out. */
  clock: boolean;
}

export class PartyUi {
  readonly panel: Panel;
  readonly hud: PartyHud;
  party: PartyApi | null = null;
  tab: Tab = 'friends';
  view: View = 'home';
  busy: Busy | null = null;
  trouble: (Trouble & { retry: (() => void) | null }) | null = null;
  /** Friends already asked or invited from here, until when: shows on their button. */
  readonly asked = new Map<string, number>();

  /** Counts attempts, so that one that was given up cannot change the screen later. */
  private turn = 0;
  private readonly offs: (() => void)[] = [];
  private partyOffs: (() => void)[] = [];
  private readonly notices = new Map<string, Notice>();
  private entryButton: HTMLButtonElement | null = null;
  private before: PartyState | null = null;
  private counted = 0;
  private slow = 0;
  private awake: { release(): Promise<void> } | null = null;
  private pulse: ReturnType<typeof setInterval> | null = null;

  constructor(
    readonly kit: Kit,
    readonly modals: Modals,
    readonly net: NetApi,
    host: HTMLElement,
    private readonly noticeHost: HTMLElement,
    private readonly toastHost: HTMLElement,
  ) {
    const { ctx } = kit;
    ctx.i18n.register('en', PARTY_STRINGS.en);
    ctx.i18n.register('hi', PARTY_STRINGS.hi);
    this.panel = new Panel(this);
    this.hud = new PartyHud(kit);
    host.append(this.hud.element);
    this.offs.push(
      net.onParty((party) => this.follow(party)),
      net.social.onChange(() => this.panel.sync()),
      net.social.onMail((mail) => this.mailCame(mail)),
      net.social.onRequest((request) => this.requestCame(request.id, request.from.name)),
      ctx.events.on('meta:changed', () => this.climberChanged()),
      ctx.events.on('player:downed', () => this.kit.play('partyDowned')),
    );
    // A solo run would leave the party standing in its lobby: say so instead of starting it.
    const app = host.parentElement;
    app?.addEventListener('click', (event) => {
      if (!this.party || !(event.target as Element).closest('[data-action$="set-out"]')) return;
      event.stopPropagation();
      event.preventDefault();
      ctx.ui.toast('party.lobby.startHere');
      kit.play('uiLocked');
      modals.clear();
      this.openPanel();
    }, true);
    document.addEventListener('visibilitychange', this.visibility);

    if (net.party) this.follow(net.party);
    this.openInvitation();
    this.offerReturn();
    if (net.social.known && this.name) this.connect().catch(() => undefined);
  }

  // ------------------------------------------------------------ who this is

  get name(): string {
    return this.kit.ctx.save.module<{ name: string }>('party', { name: '' }).name;
  }

  get climber(): CharacterId {
    return this.kit.ctx.save.data.selectedCharacter;
  }

  /** The camera and the phone's own share sheet are left alone inside another page's frame. */
  get framed(): boolean {
    return window.parent !== window;
  }

  /** From the name step. Without the internet the name is kept here and everything local works. */
  async setName(text: string): Promise<NetErrorCode | 'ok'> {
    const name = tidyName(text);
    if (checkName(name) !== null) return 'badName';
    const { ctx } = this.kit;
    try {
      if (this.net.social.state.me) await this.net.social.rename(name);
      else await this.net.social.signIn(name);
    } catch (error) {
      const code = codeOf(error);
      // Anything else is about the network: the name itself is good.
      if (code === 'badName' || code === 'rateLimited') return code;
    }
    ctx.save.module<{ name: string }>('party', { name: '' }).name = name;
    ctx.save.commit();
    return 'ok';
  }

  /** Signs in again with the identity of this device, or makes one. */
  async connect(): Promise<void> {
    const { social } = this.net;
    if (social.state.me || social.state.status === 'notSetUp') return;
    await social.signIn(this.name);
    this.tellFriends();
  }

  // ------------------------------------------------------------ opening

  openPanel(view?: View): void {
    const { ctx } = this.kit;
    if (ctx.flow.state === 'menu') {
      void ctx.flow.toCamp().then(() => this.openPanel(view));
      return;
    }
    if (ctx.flow.state !== 'camp') return;
    this.view = view === 'where' ? view : !this.name ? 'name' : (view ?? (this.party ? 'lobby' : 'home'));
    this.panel.open();
  }

  go(view: View): void {
    this.view = view;
    this.trouble = null;
    if (this.panel.isOpen) this.panel.rebuild();
    else this.openPanel(view);
  }

  /** A link with a room in it: `?join=CODE`. The address is cleaned so that a reload does not join again. */
  private invited: string | null = null;
  private openInvitation(): void {
    const url = new URL(location.href);
    const code = url.searchParams.get('join');
    if (!code) return;
    url.searchParams.delete('join');
    history.replaceState(history.state, '', url);
    this.enter(code, this.appOffered());
  }

  /** Android, in a browser of its own: the same invitation may be opened in the app, if the player wants. */
  private appOffered(): boolean {
    if (!offersApp(navigator.userAgent, this.framed, Capacitor.isNativePlatform())) return false;
    try {
      return !cameBack(sessionStorage);
    } catch {
      return true;
    }
  }

  get appLink(): string | null {
    const code = this.invited && readInvite(this.invited);
    return code ? appLink(code, location.href) : null;
  }

  appTapped(): void {
    try {
      markTried(sessionStorage);
    } catch {
      // Without it the choice is only shown once more.
    }
  }

  /** The player stays on the web. */
  stayHere(): void {
    if (this.name) this.afterName();
    else this.go('name');
  }

  /** A link tapped on the phone. Only called at the title or at camp. */
  linkCame(url: string, how: HowToJoin): void {
    const code = readInvite(url);
    if (!code) {
      this.kit.ctx.ui.toast('party.err.badCode');
      return;
    }
    if (this.party?.state.code === code) return this.openPanel();
    const go = () => {
      this.drop('link');
      if (this.busy) this.giveUp();
      this.party?.leave();
      this.enter(code);
    };
    if (how === 'join' && !this.party) return go();
    this.notice('link', 'friends', 'party.link', { code: showCode(code) }, this.party ? 'party.mail.leaves' : null, 'party.mail.join', go, () => this.drop('link'), performance.now() + LINK_NOTICE_MS, false);
  }

  /** Into a room from a link: the name first if there is none, then straight in. */
  private enter(code: string, choose = false): void {
    this.invited = code;
    this.tab = 'room';
    this.panel.roomText = code;
    const go = () => {
      if (choose && this.appLink) return this.openPanel('where');
      this.openPanel();
      // Known already: straight in. Otherwise the name comes first.
      if (this.name) this.afterName();
    };
    const { flow } = this.kit.ctx;
    if (flow.state === 'menu') void flow.toCamp().then(go);
    else if (flow.state === 'camp') go();
    else this.waitingForCamp = go;
  }
  private waitingForCamp: (() => void) | null = null;

  /** The choice was closed without an answer: nothing happens later by itself. The code stays in its field. */
  forgetInvitation(): void {
    this.invited = null;
  }

  /** The name step is done. */
  afterName(): void {
    const code = this.invited;
    this.invited = null;
    this.go('home');
    if (code) this.joinRoom(code);
  }

  // ------------------------------------------------------------ trying things

  /** One thing at a time, with a word on screen for it, a way to give up, and a message when it fails. */
  attempt(busy: Busy, work: (given: () => boolean) => Promise<void>, local = false): void {
    if (this.busy) return;
    const turn = ++this.turn;
    this.busy = busy;
    this.trouble = null;
    this.panel.sync();
    const mine = () => turn === this.turn;
    void work(() => !mine()).then(
      () => {
        if (!mine()) return;
        this.busy = null;
        this.panel.sync();
      },
      (error: unknown) => {
        if (!mine()) return;
        this.busy = null;
        this.fail(codeOf(error), () => this.attempt(busy, work, local), local);
      },
    );
  }

  giveUp(): void {
    this.turn++;
    this.busy = null;
    // A guest who has no seat yet: nobody is told, there is no party to leave.
    if (!this.party) this.net.party?.leave();
    this.panel.sync();
  }

  fail(code: NetErrorCode, retry: (() => void) | null, local = false): void {
    this.trouble = { ...troubleFor(code, local), retry };
    this.kit.play('uiError');
    this.panel.sync();
  }

  hostRoom(then?: (party: PartyApi) => Promise<void>): void {
    this.attempt({ key: 'party.making' }, async (gone) => {
      await this.connect();
      if (this.net.party) this.net.party.leave();
      const party = await this.net.host({ mode: 'online', name: this.name, climber: this.climber, routeId: this.openRoute() });
      if (gone()) return party.leave();
      await then?.(party);
    });
  }

  joinRoom(code: string): void {
    this.attempt({ key: 'party.joining', params: { code: code.toUpperCase().slice(0, 12) } }, async (gone) => {
      await this.connect();
      if (this.net.party) this.net.party.leave();
      const party = await this.net.join(code, { name: this.name, climber: this.climber });
      if (gone()) party.leave();
    });
  }

  hostLocal(): void {
    this.attempt({ key: 'party.local.preparing' }, async () => {
      await this.net.host({ mode: 'local', name: this.name, climber: this.climber, routeId: this.openRoute() });
      this.go('localAdd');
    }, true);
  }

  /** The furthest route this player has open. */
  private openRoute(): RouteId {
    const open = this.kit.ctx.gameplay.meta.listRoutes().filter((r) => r.unlocked);
    return (open.find((r) => r.summits === 0) ?? open[open.length - 1])?.id ?? 'route1';
  }

  // ------------------------------------------------------------ friends

  /** Something small for one friend. Failures are said in a short notice; the list stays. */
  async friendly(work: () => Promise<unknown>, done?: string, params?: Record<string, string>): Promise<boolean> {
    try {
      await work();
      if (done) this.kit.ctx.ui.toast(done, params);
      this.panel.sync();
      return true;
    } catch (error) {
      this.kit.ctx.ui.toast(troubleFor(codeOf(error)).key);
      this.kit.play('uiError');
      this.panel.sync();
      return false;
    }
  }

  private mark(id: string): void {
    this.asked.set(id, performance.now() + 120_000);
    this.panel.sync();
  }

  isAsked(id: string): boolean {
    return (this.asked.get(id) ?? 0) > performance.now();
  }

  /** Invites a friend; without a party, a room is made for the two first. */
  inviteFriend(id: string): void {
    const send = async (party: PartyApi) => {
      await this.net.social.invite(id, party.state.code);
      this.mark(id);
    };
    const { party } = this;
    if (party) void this.friendly(() => send(party));
    else this.hostRoom(send);
  }

  askFriend(id: string): void {
    void this.friendly(async () => {
      await this.net.social.askToJoin(id);
      this.mark(id);
    });
  }

  private mailCame(mail: PartyMail): void {
    const state = this.kit.ctx.flow.state;
    // The answer to one's own question: in, without asking again.
    if (mail.asked && !this.party && (state === 'camp' || state === 'menu')) {
      void this.net.social.acceptMail(mail.id).then((code) => {
        this.openPanel();
        this.joinRoom(code);
      }, () => undefined);
      return;
    }
    if (mail.kind === 'joinRequest' && this.party && (!this.party.state.code || this.party.state.members.length >= 4)) return;
    const accept = () => {
      this.drop(mail.id);
      if (mail.kind === 'invite') {
        void this.friendly(async () => {
          const code = await this.net.social.acceptMail(mail.id);
          if (this.busy) this.giveUp();
          this.party?.leave();
          this.openPanel();
          this.joinRoom(code);
        });
      } else if (this.party) void this.friendly(() => this.net.social.acceptMail(mail.id, this.party!.state.code));
      else {
        this.openPanel();
        this.hostRoom(async (party) => void (await this.net.social.acceptMail(mail.id, party.state.code)));
      }
    };
    const decline = () => {
      this.drop(mail.id);
      void this.net.social.declineMail(mail.id).catch(() => undefined);
    };
    const note = mail.kind === 'invite' && this.party ? 'party.mail.leaves' : null;
    this.notice(mail.id, mail.kind === 'invite' ? 'friends' : 'hand', `party.mail.${mail.kind}`, { name: mail.from.name }, note, mail.kind === 'invite' ? 'party.mail.join' : 'party.mail.let', accept, decline, mail.expiresAt, true);
  }

  private requestCame(id: string, name: string): void {
    // In the open list the request is a row of its own.
    if (this.panel.isOpen && this.view === 'home' && this.tab === 'friends') return;
    const answer = (yes: boolean) => () => {
      this.drop(`f${id}`);
      void this.friendly(() => this.net.social.answerRequest(id, yes), yes ? 'party.add.friends' : undefined);
    };
    this.notice(`f${id}`, 'person', 'party.request', { name }, null, 'party.accept', answer(true), answer(false), performance.now() + REQUEST_NOTICE_MS, false);
  }

  // ------------------------------------------------------------ notices with buttons

  private notice(id: string, icon: Parameters<typeof iconEl>[0], key: string, params: Record<string, string>, note: string | null, yes: string, accept: () => void, decline: () => void, until: number, clock: boolean): void {
    const { kit } = this;
    this.drop(id);
    const left = h('small', 'sk-num');
    const el = h(
      'section',
      'skp-notice',
      iconEl(icon),
      h('p', '', h('b', '', kit.t(key, params)), h('span', '', note ? h('small', '', kit.t(note)) : null, left)),
      kit.button({ action: 'notice-no', label: kit.t('party.decline'), className: 'sk-quiet', sound: 'uiBack', onTap: decline }),
      kit.button({ action: 'notice-yes', label: kit.t(yes), className: 'sk-primary', onTap: accept }),
    );
    el.setAttribute('role', 'alertdialog');
    el.setAttribute('aria-label', kit.t(key, params));
    this.notices.set(id, { el, left, until, clock });
    this.noticeHost.append(el);
    if (NOTICE_STATES.includes(kit.ctx.flow.state)) {
      kit.play('partyPing');
      kit.haptic(20);
    }
    this.tickNotices();
    this.settle();
  }

  private drop(id: string): void {
    this.notices.get(id)?.el.remove();
    this.notices.delete(id);
    this.panel.sync();
  }

  get asking(): boolean {
    return this.notices.size > 0;
  }

  /**
   * With the sheet open, short messages and questions stand where it has no control; otherwise in
   * their usual place under the top edge. True while the sheet decides.
   */
  settle(): boolean {
    const spots = this.panel.spots();
    for (const [host, spot] of [[this.toastHost, spots?.say], [this.noticeHost, spots?.ask]] as const) {
      host.classList.toggle('is-spot', !!spot);
      for (const side of ['left', 'top', 'width', 'height'] as const) host.style[side] = spot ? `${spot[side]}px` : '';
    }
    // The same place for both: the question waits until the message has gone.
    this.noticeHost.classList.toggle('is-shared', !!spots && spots.say === spots.ask);
    return spots !== null;
  }

  private tickNotices(): void {
    const now = performance.now();
    for (const [id, n] of this.notices) {
      if (now >= n.until) this.drop(id);
      else if (n.clock) {
        const text = this.kit.t('party.mail.left', { s: Math.ceil((n.until - now) / 1000) });
        if (n.left.textContent !== text) n.left.textContent = text;
      }
    }
  }

  /** The seat of a run that was cut short is kept for half a minute. */
  private offerReturn(): void {
    const back = this.net.rejoinable;
    if (!back) return;
    this.notice('return', 'replay', 'party.rejoin', {}, null, 'party.rejoin.go', () => {
      this.drop('return');
      this.openPanel();
      this.attempt({ key: 'party.returning' }, async () => void (await this.net.rejoin()));
    }, () => this.drop('return'), performance.now() + back.secondsLeft * 1000, true);
  }

  // ------------------------------------------------------------ the party

  private follow(party: PartyApi | null): void {
    for (const off of this.partyOffs.splice(0)) off();
    this.party = party;
    this.before = party?.state ?? null;
    this.counted = 0;
    this.hud.follow(party);
    this.stayAwake(party !== null);
    this.tellFriends();
    this.dressEntry();
    if (!party) {
      if (this.view === 'lobby' || this.view === 'invite' || this.view === 'localAdd') this.go2('home');
      return;
    }
    if (!party.state.isHost || party.state.members.length > 1) this.kit.play('partyJoin');
    this.partyOffs.push(
      party.onChange((state) => this.changed(state)),
      party.onNotice((notice) => this.noticed(notice)),
      party.onClosed((why) => this.closed(why, party)),
      party.onEvent((event) => {
        if (event.replay) return;
        const name = (slot: number) => party.state.members.find((m) => m.slot === slot)?.name ?? '';
        const { ui, events } = this.kit.ctx;
        if (event.type === 'ping') this.kit.play('partyPing');
        else if (event.type === 'downed') {
          this.kit.play('partyDowned');
          ui.toast('party.news.downed', { name: name(event.from) });
        } else if (event.type === 'revived') {
          this.kit.play('partyRevived');
          const { self } = party.state;
          if (event.data.slot !== self) ui.toast('party.news.revived', { name: name(event.data.slot), by: name(event.data.by) });
          // Heard by the layer between runs, where there is one: helping a friend counts.
          if (event.data.by === self) events.emit('coop:revivedTeammate', {});
        }
      }),
    );
    this.busy = null;
    this.trouble = null;
    this.go2('lobby');
  }

  /** Changes the view without opening a panel that is shut. */
  private go2(view: View): void {
    this.view = this.name ? view : 'name';
    if (this.panel.isOpen) this.panel.rebuild();
  }

  private changed(state: PartyState): void {
    const { kit, before } = this;
    this.before = state;
    for (const m of state.members) {
      const old = before?.members.find((o) => o.slot === m.slot);
      if (old && !old.ready && m.ready && state.phase === 'lobby') kit.play('partyReady');
    }
    if (state.phase === 'countdown' || state.phase === 'loading') kit.loadingRoute = state.setup.routeId;
    if (state.phase === 'countdown' && before?.phase !== 'countdown') {
      this.counted = 0;
      // Whoever is looking around the camp must see it coming.
      if (!this.panel.isOpen || this.view !== 'lobby') {
        kit.portraitUrl(this.climber, 160);
        this.openPanel('lobby');
        this.go2('lobby');
      }
    }
    if (state.phase === 'run' && before?.phase !== 'run') {
      kit.ctx.events.emit('coop:party', { players: state.partySize });
    }
    if (before?.phase !== state.phase || before.members.length !== state.members.length) this.tellFriends();
    this.meetInLobby();
    this.dressEntry();
    this.panel.sync();
  }

  /** The host is back at camp: the lobby opens again for everyone. */
  private meetInLobby(): void {
    if (this.party?.state.isHost && this.party.state.phase === 'results' && this.kit.ctx.flow.state === 'camp') this.party.backToLobby();
  }

  private noticed(notice: PartyNotice): void {
    const { kit } = this;
    if (notice.kind === 'route') return;
    if (!('name' in notice)) {
      this.hud.hostSilent = notice.kind === 'hostSilent';
      return;
    }
    kit.play(notice.kind === 'joined' || notice.kind === 'rejoined' ? 'partyJoin' : 'partyLeave');
    // In the open lobby everyone can see the seats fill.
    if (!(this.panel.isOpen && this.view === 'lobby')) kit.ctx.ui.toast(`party.news.${notice.kind}`, { name: notice.name });
    if (notice.kind === 'joined' && this.view === 'localAdd') this.go2('lobby');
  }

  private closed(why: NetErrorCode | 'left', party: PartyApi): void {
    if (why === 'left') return;
    this.kit.play('partyLeave');
    const state = this.kit.ctx.flow.state;
    const local = party.state.mode === 'local';
    // `follow(null)` comes right after this; what went wrong is shown on the screen it opens.
    queueMicrotask(() => {
      if (state === 'camp' || state === 'menu') {
        this.openPanel();
        const { code } = party.state;
        const again = (why === 'connectionLost' || why === 'timeout') && code ? () => this.joinRoom(code) : null;
        this.fail(why, again, local);
      } else {
        this.kit.ctx.ui.toast(troubleFor(why, local).key);
        this.offerReturn();
      }
    });
  }

  leave(): void {
    this.party?.leave();
  }

  nextClimber(): void {
    const { gameplay } = this.kit.ctx;
    const mine = gameplay.meta.listCharacters().filter((c) => c.unlocked);
    const at = mine.findIndex((c) => c.id === this.climber);
    gameplay.meta.selectCharacter(mine[(at + 1) % mine.length].id);
    this.climberChanged();
  }

  private climberChanged(): void {
    const { party } = this;
    const me = party?.state.members.find((m) => m.slot === party.state.self);
    if (party && me && me.climber !== this.climber) party.setClimber(this.climber);
  }

  // ------------------------------------------------------------ deleting

  openDelete(): void {
    const { kit, modals, net } = this;
    let state: 'ask' | 'busy' | 'done' | 'none' | 'failed' = net.social.known || net.social.state.me ? 'ask' : 'none';
    let message = '';
    const go = async () => {
      state = 'busy';
      modals.refresh();
      try {
        this.party?.leave();
        await this.connect();
        await net.social.deleteAccount();
        kit.ctx.save.module<{ name: string }>('party', { name: '' }).name = '';
        kit.ctx.save.commit();
        for (const id of [...this.notices.keys()]) this.drop(id);
        state = 'done';
        this.dressEntry();
      } catch (error) {
        message = troubleFor(codeOf(error)).key;
        state = 'failed';
        kit.play('uiError');
      }
      modals.refresh();
    };
    modals.push(() =>
      dialog(
        kit,
        kit.t('party.delete'),
        'sk-confirm',
        () => modals.pop(),
        h('p', '', kit.t({ ask: 'party.del.body', busy: 'party.working', done: 'party.del.done', none: 'party.del.none', failed: message }[state])),
        state === 'busy'
          ? null
          : h(
              'div',
              'sk-actions',
              kit.button({ action: 'party-delete-close', label: kit.t(state === 'ask' || state === 'failed' ? 'party.cancel' : 'party.ok'), sound: 'uiBack', onTap: () => modals.pop() }),
              state === 'ask' || state === 'failed' ? kit.button({ action: 'party-delete-go', label: kit.t('party.del.go'), className: 'sk-primary', onTap: () => void go() }) : null,
            ),
      ),
    );
  }

  // ------------------------------------------------------------ what other screens ask

  /** What the pause screen says differently while the party climbs on. */
  pauseNotes(): { note: string; leave: string } | undefined {
    const { coop } = this.kit.ctx;
    if (!coop) return undefined;
    return { note: this.kit.t('party.pause.note'), leave: this.kit.t(coop.host ? 'party.pause.host' : 'party.pause.guest') };
  }

  /** After a shared run: the page with everyone's part in it, and the word on the button that goes on. */
  results(): { tally: HTMLElement; again: string | null } | null {
    const { ctx } = this.kit;
    const result: CoopResult | null | undefined = ctx.flow.lastCoop;
    if (!ctx.coop || !result || result.members.length === 0) return null;
    return { tally: partyTally(this.kit, result, ctx.coop.party.state), again: this.party ? this.kit.t('party.tally.again') : null };
  }

  /** The button at camp: how many are in the party, or that someone is waiting for an answer. */
  dress(button: HTMLButtonElement): void {
    this.entryButton = button;
    const { party } = this;
    const waiting = party ? 0 : this.net.social.state.requests.length;
    button.classList.toggle('is-live', party !== null);
    button.classList.toggle('is-waiting', waiting > 0);
    const label = button.querySelector('.sk-btn-label');
    if (!label || button.classList.contains('sk-party-title')) return;
    const text = party ? `${party.state.members.length} / 4` : this.kit.t('party.entry.short');
    if (label.textContent !== text) label.textContent = text;
  }

  private dressEntry(): void {
    if (this.entryButton?.isConnected) this.dress(this.entryButton);
  }

  // ------------------------------------------------------------ the rest of the game

  stateChanged(from: GameState, to: GameState): void {
    this.hud.show(to === 'run' || to === 'paused');
    // Presence first: friends should see "on the mountain" at once.
    this.tellFriends();
    this.meetInLobby();
    // Opened by an invitation: on from the title, once it stands.
    if (to === 'menu' && this.waitingForCamp) setTimeout(() => void this.kit.ctx.flow.toCamp());
    if (to !== 'camp') return;
    const waiting = this.waitingForCamp;
    this.waitingForCamp = null;
    if (waiting) waiting();
    else if (this.party && from !== 'menu') this.openPanel();
  }

  private tellFriends(): void {
    const { party } = this;
    const state = this.kit.ctx.flow?.state;
    const climbing = state === 'run' || state === 'paused' || (state === 'boot' && party !== null);
    this.net.social.setPresence(climbing ? 'run' : party ? 'party' : 'camp', party?.state.members.length ?? 0);
  }

  relabel(): void {
    this.hud.relabel();
  }

  update(dt: number): void {
    const { party } = this;
    if (this.kit.ctx.flow.state === 'run') this.hud.update(dt);
    if (this.panel.isOpen || this.noticeHost.classList.contains('is-spot')) this.settle();
    if (party?.state.phase === 'countdown') {
      const left = Math.ceil(party.state.secondsLeft);
      if (left !== this.counted && left > 0) {
        this.counted = left;
        this.kit.play('partyCount', 1);
        this.kit.haptic(12);
        this.panel.count(left);
      }
    }
    if ((this.slow += dt) < 0.25) return;
    this.slow = 0;
    if (this.notices.size > 0) this.tickNotices();
    if (this.panel.isOpen) this.panel.sync();
    this.dressEntry();
  }

  /** The screen must not go dark while others look for the code on it. The Android app never lets it. */
  private stayAwake(on: boolean): void {
    if (!on) {
      void this.awake?.release().catch(() => undefined);
      this.awake = null;
      return;
    }
    const lock = (navigator as unknown as { wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
    if (!lock || this.framed) return;
    void lock.request('screen').then((got) => {
      if (this.party) this.awake = got;
      else void got.release();
    }, () => undefined);
  }

  /**
   * A page in the background gets no frames. In a lobby that would close the room while its host
   * is sending the code in another app, so there a slow timer keeps the connection alive.
   */
  private visibility = (): void => {
    const keep = document.hidden && this.party !== null && this.party.state.phase === 'lobby';
    if (keep && this.pulse === null) this.pulse = setInterval(() => this.net.update(0.5), 500);
    else if (!keep && this.pulse !== null) {
      clearInterval(this.pulse);
      this.pulse = null;
    }
    if (!document.hidden && this.party) this.stayAwake(true);
  };
}
