/**
 * The one sheet of playing together: the name step, the three ways to meet, the lobby and the
 * two phones in one room. Parts that change while it is open (friends, seats, the message when
 * something failed) are refilled only when what they show has changed; fields keep their text.
 */
import type { RouteId } from '../../core/types';
import { SLOT_COLOURS } from '../../coop/types';
import { checkName, drawQr, inviteLink, NAME_MAX, readInvite, scanQr, showCode, tidyName, type Friend, type LocalInvite, type PartyMember, type QrScanner, type ReportReason } from '../../net';
import { vista } from '../art';
import { h, iconEl, type Child } from '../dom';
import type { IconName } from '../icons';
import { dialog } from '../kit';
import type { PartyUi, Tab, View } from './index';
import { codeOf, troubleFor, type Way } from './trouble';

interface Spot {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface Part {
  el: HTMLElement;
  key: () => string;
  fill: (el: HTMLElement) => Child[];
  last: string | null;
}

const TABS: [Tab, IconName][] = [['friends', 'friends'], ['room', 'key'], ['local', 'qr']];
const SUBVIEWS: readonly View[] = ['invite', 'localAdd', 'localJoin'];
const SEATS = [0, 1, 2, 3];
/** What the two sides of the meeting in one room exchange. */
const LOCAL_TEXT = /SHK1[A-Z2-7]{20,}/;

export class Panel {
  isOpen = false;
  /** What is in the fields, kept when the sheet is drawn again. */
  roomText = '';
  private friendText = '';
  private nameText: string | null = null;
  private pasteText = '';
  private nameProblem = '';
  private nameBusy = false;
  private addProblem = '';
  private addBusy = false;
  private parts: Part[] = [];
  private number: HTMLElement | null = null;
  private head: HTMLElement | null = null;
  private askRow: HTMLElement | null = null;

  // ---- two phones in one room
  private scanner: QrScanner | null = null;
  private scanProblem = '';
  private invite: LocalInvite | null = null;
  private localText = '';
  /** Which step of the exchange is on screen. */
  private step: 'show' | 'read' | 'busy' = 'show';
  private localProblem = '';

  constructor(private readonly ui: PartyUi) {}

  private get kit() {
    return this.ui.kit;
  }
  private t(key: string, params?: Record<string, string | number>): string {
    return this.ui.kit.t(key, params);
  }

  open(): void {
    if (this.isOpen) return this.rebuild();
    this.isOpen = true;
    this.ui.net.social.watch(true);
    this.entered(this.ui.view);
    this.ui.modals.push(
      () => this.build(),
      () => {
        this.isOpen = false;
        this.parts = [];
        this.stopScan();
        this.ui.net.social.watch(false);
        if (this.ui.view === 'where') this.ui.forgetInvitation();
        if (this.ui.view === 'localJoin' || this.ui.view === 'localAdd') {
          this.endLocal();
          this.ui.view = this.ui.party ? 'lobby' : 'home';
        }
      },
    );
  }

  private shown: View | null = null;
  rebuild(): void {
    if (this.shown !== this.ui.view) this.entered(this.ui.view);
    this.ui.modals.refresh();
  }

  /** A view begins: what the last one left behind is put away. */
  private entered(view: View): void {
    const { shown } = this;
    this.shown = view;
    this.stopScan();
    this.nameProblem = this.addProblem = this.localProblem = this.scanProblem = '';
    if ((shown === 'localAdd' || shown === 'localJoin') && view !== shown) this.endLocal();
    if (view === 'name') this.nameText = null;
    if (view === 'localAdd') void this.prepareInvite();
    if (view === 'localJoin') {
      this.step = 'read';
      this.localText = this.pasteText = '';
    }
  }

  sync(): void {
    if (!this.isOpen) return;
    for (const part of this.parts) this.apply(part);
  }

  private apply(part: Part): void {
    const key = part.key();
    if (key === part.last) return;
    part.last = key;
    part.el.replaceChildren(...(part.fill(part.el).filter(Boolean) as Node[]));
  }

  private part(className: string, key: () => string, fill: (el: HTMLElement) => Child[]): HTMLElement {
    const part: Part = { el: h('div', className), key, fill, last: null };
    this.parts.push(part);
    this.apply(part);
    return part.el;
  }

  // ------------------------------------------------------------ frame

  private build(): HTMLElement {
    const { ui, kit } = this;
    this.parts = [];
    this.number = null;
    const { view } = ui;
    const titles: Record<View, string> = {
      where: 'party.entry', name: 'party.entry', home: 'party.entry', lobby: 'party.lobby', invite: 'party.lobby.invite', localAdd: 'party.lobby.addLocal', localJoin: 'party.local.join',
    };
    const close = () => ui.modals.pop();
    const title = this.t(titles[view]);
    const back = SUBVIEWS.includes(view) ? kit.button({ action: 'party-back', icon: 'back', aria: this.t('party.back'), className: 'sk-round', sound: 'uiBack', onTap: () => this.back() }) : null;
    const head = h(
      'header',
      'sk-dialog-head skp-head',
      back,
      kit.heading('h2', title),
      view === 'lobby' ? this.codeStrip() : h('span', 'sk-spacer'),
      kit.button({ action: 'close', icon: 'close', aria: this.t(view === 'lobby' ? 'party.lobby.minimise' : 'ui.close'), className: 'sk-round', sound: 'uiClose', onTap: close }),
    );
    const body = { where: () => this.where(), name: () => this.nameStep(), home: () => this.home(), lobby: () => this.lobby(), invite: () => this.inviteList(), localAdd: () => this.localAdd(), localJoin: () => this.localJoin() }[view]();
    // In the lobby the head is full of buttons, so a question gets a line of its own there.
    this.askRow = view === 'lobby' ? this.part('skp-ask-row', () => String(ui.asking), (el) => {
      el.classList.toggle('is-on', ui.asking);
      return [];
    }) : null;
    this.head = head;
    const panel = h('section', `sk-glass sk-dialog skp-panel is-${view}`, head, this.askRow, h('div', 'skp-body', body, this.overlay()));
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', title);
    return panel;
  }

  /**
   * Where a short message (`say`) and a question with buttons (`ask`) may stand without covering a
   * control, in the interface's own coordinates: over the title, between the round buttons. In the
   * lobby: over the line of advice, and in the line kept free for it.
   */
  spots(): { say: Spot; ask: Spot } | null {
    const { head, askRow } = this;
    if (!this.isOpen || !head?.isConnected || !head.getClientRects().length) return null;
    const origin = head.closest('.sk')!.getBoundingClientRect();
    const spot = (el: Element, left?: number, right?: number): Spot => {
      const b = el.getBoundingClientRect();
      const from = left ?? b.left;
      return { left: from - origin.left, top: b.top - origin.top, width: (right ?? b.right) - from, height: b.height };
    };
    if (askRow) return { say: spot(head.parentElement!.querySelector('.skp-note')!), ask: spot(askRow) };
    const edge = (action: string) => head.querySelector(`[data-action="${action}"]`)?.getBoundingClientRect();
    const back = edge('party-back');
    const both = spot(head, back && back.right + 8, edge('close')!.left - 8);
    return { say: both, ask: both };
  }

  private back(): void {
    const { ui } = this;
    ui.go(ui.party ? 'lobby' : 'home');
  }

  /** What is being tried, or what went wrong, over the view it belongs to. */
  private overlay(): HTMLElement {
    const { ui, kit } = this;
    return this.part(
      'skp-overlay',
      () => JSON.stringify([ui.busy, ui.trouble?.key, ui.trouble?.ways, ui.trouble?.retry !== null]),
      (el) => {
        el.classList.toggle('is-on', ui.busy !== null || ui.trouble !== null);
        if (ui.busy) {
          return [h('div', 'skp-say', h('i', 'skp-dots', h('i'), h('i'), h('i')), h('p', '', this.t(ui.busy.key, ui.busy.params)), h('div', 'sk-actions', kit.button({ action: 'party-give-up', label: this.t('party.cancel'), sound: 'uiBack', onTap: () => ui.giveUp() })))];
        }
        const { trouble } = ui;
        if (!trouble) return [];
        const done = () => {
          ui.trouble = null;
          this.sync();
        };
        const ways = trouble.ways.filter((way) => way !== 'retry' || trouble.retry).filter((way) => way !== 'local' || ui.net.can.local);
        const buttons = ways.map((way, i) => this.way(way, i === 0, trouble.retry, done));
        const message = h('div', 'skp-say is-trouble', iconEl('warn'), h('p', '', this.t(trouble.key)), h('div', 'sk-actions', kit.button({ action: 'party-trouble-close', label: this.t(ways.length ? 'party.back' : 'party.ok'), sound: 'uiBack', onTap: done }), ...buttons));
        message.setAttribute('role', 'alert');
        return [message];
      },
    );
  }

  private way(way: Way, first: boolean, retry: (() => void) | null, done: () => void): HTMLElement {
    const { ui } = this;
    const to = (tab: Tab) => () => {
      ui.tab = tab;
      ui.go('home');
    };
    const act: Record<Way, [string, () => void]> = {
      retry: ['party.again', () => retry?.()],
      room: ['party.way.room', to('room')],
      local: ['party.way.local', to('local')],
      reload: ['party.way.reload', () => location.reload()],
      fix: ['party.way.fix', () => {
        done();
        this.field()?.focus();
      }],
      own: ['party.way.own', () => {
        ui.trouble = null;
        ui.hostRoom();
      }],
      newCode: ['party.way.newCode', () => {
        done();
        if (ui.view === 'localAdd') void this.prepareInvite();
      }],
    };
    const [key, run] = act[way];
    return this.kit.button({ action: `party-way-${way}`, label: this.t(key), className: first ? 'sk-primary' : '', onTap: run });
  }

  private field(): HTMLInputElement | null {
    return document.querySelector('.skp-panel .skp-field input');
  }

  // ------------------------------------------------------------ small pieces

  /**
   * A text field. The interface switches off selecting and the long-press menu everywhere, which
   * here would take pasting away, and keys typed into a name must not reach the game.
   */
  private input(action: string, label: string, value: string, max: number, changed: (text: string) => void, enter: () => void, code = false): HTMLInputElement {
    const input = h('input', code ? 'is-code' : '');
    input.type = 'text';
    input.dataset.action = action;
    input.maxLength = max;
    input.placeholder = label;
    input.setAttribute('aria-label', label);
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('autocorrect', 'off');
    input.setAttribute('autocapitalize', code ? 'characters' : 'words');
    input.enterKeyHint = 'done';
    input.value = value;
    input.addEventListener('input', () => changed(input.value));
    for (const type of ['contextmenu', 'selectstart', 'dblclick']) input.addEventListener(type, (event) => event.stopPropagation());
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) {
        input.blur();
        enter();
      }
      if (event.key !== 'Escape') event.stopPropagation();
    });
    input.addEventListener('keyup', (event) => event.stopPropagation());
    return input;
  }

  private async copy(text: string): Promise<void> {
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      // No permission, or inside another page's frame: the old way still works in most browsers.
      const area = h('textarea');
      area.value = text;
      area.style.cssText = 'position:fixed;opacity:0;user-select:text;-webkit-user-select:text';
      document.body.append(area);
      area.select();
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
      area.remove();
    }
    this.kit.ctx.ui.toast(ok ? 'party.copied' : 'party.copyFailed');
  }

  /** The phone's own share sheet; without one, the text is copied. */
  private async share(text: string): Promise<void> {
    if (typeof navigator.share === 'function' && !this.ui.framed) {
      try {
        await navigator.share({ text });
        return;
      } catch (error) {
        if ((error as Error).name === 'AbortError') return;
      }
    }
    await this.copy(text);
  }

  private whatsapp(text: string): HTMLElement {
    return this.kit.button({ action: 'party-whatsapp', icon: 'chat', aria: this.t('party.whatsapp'), className: 'sk-round', onTap: () => void window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener') });
  }

  // ------------------------------------------------------------ app or browser

  /** An invitation opened in an Android browser. A real link: browsers hand over to an app only for a tap. */
  private where(): HTMLElement {
    const { kit, ui } = this;
    const link = h('a', 'sk-btn sk-primary', iconEl('phone'), h('span', 'sk-btn-label', this.t('party.where.app')));
    link.href = ui.appLink ?? '';
    link.dataset.action = 'party-open-app';
    link.addEventListener('click', () => {
      kit.play('uiTap');
      ui.appTapped();
    });
    return h(
      'div',
      'skp-name',
      h('h3', '', this.t('party.where.title')),
      h('p', '', this.t('party.where.body', { code: showCode(readInvite(this.roomText) ?? '') })),
      h('div', 'sk-actions', kit.button({ action: 'party-stay', icon: 'globe', label: this.t('party.where.web'), onTap: () => ui.stayHere() }), link),
    );
  }

  // ------------------------------------------------------------ name

  private nameStep(): HTMLElement {
    const { kit, ui } = this;
    this.nameText ??= ui.name;
    const first = !ui.name;
    const save = async () => {
      if (this.nameBusy) return;
      const text = this.nameText ?? '';
      const problem = checkName(text);
      if (problem) {
        this.nameProblem = `party.name.${problem}`;
        kit.play('uiError');
        return this.sync();
      }
      this.nameBusy = true;
      this.nameProblem = '';
      this.sync();
      const answer = await ui.setName(text);
      this.nameBusy = false;
      if (answer === 'ok') {
        if (this.isOpen && ui.view === 'name') ui.afterName();
        return;
      }
      this.nameProblem = answer === 'badName' ? 'party.name.blocked' : troubleFor(answer).key;
      kit.play('uiError');
      this.sync();
    };
    const input = this.input('party-name', this.t('party.name.field'), this.nameText, NAME_MAX + 4, (text) => {
      this.nameText = text;
      this.nameProblem = '';
      this.sync();
    }, () => void save());
    return h(
      'div',
      'sk-scroll skp-name',
      h('h3', '', this.t('party.name.title')),
      h('p', '', this.t('party.name.body')),
      h('div', 'skp-field', input, this.part('skp-slot', () => String(this.nameBusy), () => [
        kit.button({ action: 'party-name-go', label: this.t(this.nameBusy ? 'party.working' : first ? 'party.name.go' : 'party.name.save'), className: 'sk-primary', disabled: this.nameBusy, onTap: () => void save() }),
      ])),
      this.part('skp-hint', () => this.nameProblem + [...tidyName(this.nameText ?? '')].length, () => [
        this.nameProblem ? h('p', 'skp-problem', iconEl('warn'), h('span', '', this.t(this.nameProblem))) : h('small', '', `${this.t('party.name.hint')} · ${[...tidyName(this.nameText ?? '')].length}/${NAME_MAX}`),
      ]),
      h('p', 'sk-note', this.t('party.name.privacy')),
    );
  }

  // ------------------------------------------------------------ the three ways

  private home(): HTMLElement {
    const { kit, ui } = this;
    const rail = h('nav', 'skp-rail');
    rail.setAttribute('role', 'tablist');
    for (const [tab, icon] of TABS) {
      const button = kit.button({
        action: `party-tab-${tab}`, icon, sound: 'uiTab', className: 'skp-tab',
        onTap: () => {
          if (ui.tab === tab) return;
          ui.tab = tab;
          ui.trouble = null;
          ui.modals.refresh();
        },
      });
      button.append(h('span', '', h('b', '', this.t(`party.tab.${tab}`)), h('small', '', this.t(`party.tab.${tab}.sub`))));
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-selected', String(ui.tab === tab));
      rail.append(button);
    }
    const pane = { friends: () => this.friends(), room: () => this.room(), local: () => this.localHome() }[ui.tab]();
    return h('div', 'skp-home', h('div', 'skp-side', rail, this.me()), pane);
  }

  /** Name and friend code: what a friend needs, always in view. */
  private me(): HTMLElement {
    const { kit, ui } = this;
    return this.part('skp-me', () => JSON.stringify([ui.name, ui.net.social.state.me, ui.net.social.state.status]), () => {
      const code = ui.net.social.state.me?.friendCode;
      const text = code ? this.t('party.me.share', { code: showCode(code) }) : '';
      return [
        h('div', 'skp-me-name', h('b', '', ui.name), kit.button({ action: 'party-rename', icon: 'pen', aria: this.t('party.name.change'), className: 'sk-round sk-quiet', onTap: () => ui.go('name') })),
        h('small', '', this.t(code ? 'party.me.code' : ui.net.social.state.status === 'connecting' ? 'party.working' : 'party.me.offline')),
        code
          ? h(
              'div',
              'skp-me-code',
              h('b', 'sk-num', showCode(code)),
              kit.button({ action: 'party-copy-friend', icon: 'copy', aria: this.t('party.copy'), className: 'sk-round', onTap: () => void this.copy(showCode(code)) }),
              kit.button({ action: 'party-share-friend', icon: 'share', aria: this.t('party.share'), className: 'sk-round', onTap: () => void this.share(text) }),
            )
          : null,
      ];
    });
  }

  // ------------------------------------------------------------ friends

  private friends(): HTMLElement {
    const { kit, ui } = this;
    const { social } = ui.net;
    const add = async () => {
      if (this.addBusy || !this.friendText.trim()) return;
      this.addBusy = true;
      this.addProblem = '';
      this.sync();
      try {
        if (!social.state.me) await ui.connect();
        const answer = await social.addFriend(this.friendText);
        kit.ctx.ui.toast(`party.add.${answer}`);
        kit.play('uiSelect');
        this.friendText = '';
        input.value = '';
      } catch (error) {
        this.addProblem = troubleFor(codeOf(error)).key;
        kit.play('uiError');
      }
      this.addBusy = false;
      this.sync();
    };
    const input = this.input('party-friend-code', this.t('party.add.field'), this.friendText, 12, (text) => {
      this.friendText = text;
      this.addProblem = '';
      this.sync();
    }, () => void add(), true);
    const list = this.part(
      'skp-list',
      () => {
        const s = social.state;
        return JSON.stringify([s.status, s.friends, s.requests, s.sent, s.friends.map((f) => ui.isAsked(f.id))]);
      },
      () => {
        const s = social.state;
        if (!s.me) {
          if (s.status === 'connecting') return [h('p', 'sk-empty', this.t('party.working'))];
          const key = s.status === 'notSetUp' ? 'party.err.notSetUp' : 'party.friends.signedOut';
          return [h('div', 'skp-void', h('p', '', this.t(key)), s.status === 'notSetUp' ? null : kit.button({ action: 'party-reconnect', icon: 'replay', label: this.t('party.again'), onTap: () => void ui.friendly(() => ui.connect()) }))];
        }
        const rows: Child[] = [];
        if (s.status === 'offline') rows.push(h('p', 'skp-problem', iconEl('warn'), h('span', '', this.t('party.friends.offline'))));
        for (const r of s.requests) {
          rows.push(
            this.row(
              r.from.name, this.t('party.friends.asks'), 'is-request',
              kit.button({ action: 'party-request-no', icon: 'close', aria: this.t('party.decline'), className: 'sk-round', sound: 'uiBack', onTap: () => void ui.friendly(() => social.answerRequest(r.id, false)) }),
              kit.button({ action: 'party-request-yes', icon: 'check', label: this.t('party.accept'), className: 'sk-primary', onTap: () => void ui.friendly(() => social.answerRequest(r.id, true), 'party.add.friends') }),
            ),
          );
        }
        for (const f of this.sorted()) rows.push(this.friendRow(f));
        for (const p of s.sent) rows.push(this.row(p.name, this.t('party.friends.sent'), 'is-sent'));
        if (rows.length === 0) rows.push(h('div', 'skp-void', iconEl('friends'), h('p', '', this.t('party.friends.empty'))));
        return rows;
      },
    );
    return h(
      'div',
      'skp-pane',
      h('div', 'skp-field', input, this.part('skp-slot', () => String(this.addBusy), () => [
        kit.button({ action: 'party-add', icon: 'plus', label: this.t('party.add.go'), disabled: this.addBusy, onTap: () => void add() }),
      ])),
      this.part('skp-hint', () => this.addProblem, () => (this.addProblem ? [h('p', 'skp-problem', iconEl('warn'), h('span', '', this.t(this.addProblem)))] : [])),
      h('div', 'sk-scroll', list),
    );
  }

  private sorted(): Friend[] {
    const order = { party: 0, camp: 1, online: 2, run: 3, offline: 4 };
    return [...this.ui.net.social.state.friends].sort((a, b) => order[a.presence] - order[b.presence] || a.name.localeCompare(b.name));
  }

  private row(name: string, sub: string, className: string, ...buttons: Child[]): HTMLElement {
    return h('div', `skp-row ${className}`, h('i', 'skp-dot'), h('span', 'skp-who', h('b', '', name), h('small', '', sub)), ...buttons);
  }

  private friendRow(f: Friend, inviteOnly = false): HTMLElement {
    const { kit, ui } = this;
    const asked = ui.isAsked(f.id);
    const here = f.presence !== 'offline';
    // A friend with a party is asked along; one without is invited.
    const join = !inviteOnly && f.presence === 'party' && f.partySize < 4;
    const action = !here || f.presence === 'run' || (!inviteOnly && f.presence === 'party' && !join)
      ? null
      : kit.button({
          action: join ? 'party-ask' : 'party-invite',
          label: this.t(asked ? (join ? 'party.asked' : 'party.invited') : join ? 'party.ask' : 'party.invite'),
          disabled: asked,
          className: asked ? '' : 'sk-primary',
          onTap: () => (join ? ui.askFriend(f.id) : ui.inviteFriend(f.id)),
        });
    return this.row(
      f.name, this.t(`party.presence.${f.presence}`, { n: f.partySize }), `is-${f.presence}`,
      action,
      kit.button({ action: 'party-more', icon: 'more', aria: this.t('party.more', { name: f.name }), className: 'sk-round sk-quiet', onTap: () => this.more(f) }),
    );
  }

  /** Remove, block and report. Nothing here can be typed. */
  private more(f: Friend): void {
    const { kit, ui } = this;
    const { social } = ui.net;
    const { modals } = ui;
    let step: 'menu' | 'block' | 'report' = 'menu';
    const to = (next: typeof step) => () => {
      step = next;
      modals.refresh();
    };
    const act = (work: () => Promise<unknown>, done: string) => () => {
      modals.pop();
      void ui.friendly(work, done, { name: f.name });
    };
    const button = (action: string, key: string, onTap: () => void, className = '') => kit.button({ action, label: this.t(key), className, onTap });
    modals.push(() => {
      const body =
        step === 'menu'
          ? [h('div', 'skp-choices', button('friend-remove', 'party.more.remove', act(() => social.removeFriend(f.id), 'party.removed')), button('friend-block', 'party.more.block', to('block')), button('friend-report', 'party.more.report', to('report')))]
          : step === 'block'
            ? [h('p', '', this.t('party.more.blockBody')), h('div', 'sk-actions', button('friend-cancel', 'party.cancel', () => modals.pop()), button('friend-block-go', 'party.more.block', act(() => social.block(f.id), 'party.blocked'), 'sk-primary'))]
            : [h('p', '', this.t('party.report.title')), h('div', 'skp-choices', ...(['name', 'behaviour', 'cheating'] as ReportReason[]).map((reason) => button(`friend-report-${reason}`, `party.report.${reason}`, act(() => social.report(f.id, reason), 'party.report.done'))))];
      return dialog(kit, f.name, 'sk-confirm skp-more', () => modals.pop(), ...body);
    }, undefined, true);
  }

  // ------------------------------------------------------------ room code

  private room(): HTMLElement {
    const { kit, ui } = this;
    const join = () => {
      if (!readInvite(this.roomText)) return ui.fail('badCode', null);
      ui.joinRoom(readInvite(this.roomText)!);
    };
    const input = this.input('party-room-code', this.t('party.room.field'), this.roomText, 300, (text) => {
      // The whole message or its link may be pasted: what counts is shown.
      const code = /[?=/]/.test(text) ? readInvite(text) : null;
      if (code) input.value = code;
      this.roomText = code ?? text;
    }, join, true);
    return h(
      'div',
      'skp-pane sk-scroll',
      h('p', 'skp-tip', iconEl('globe'), h('span', '', this.t('party.room.tip'))),
      h(
        'div',
        'skp-cards',
        h('section', 'skp-card', h('h3', '', this.t('party.room.join')), h('p', '', this.t('party.room.joinBody')), h('div', 'skp-field', input, kit.button({ action: 'party-join', label: this.t('party.room.joinGo'), className: 'sk-primary', onTap: join }))),
        h('section', 'skp-card', h('h3', '', this.t('party.room.make')), h('p', '', this.t('party.room.makeBody')), kit.button({ action: 'party-host', icon: 'plus', label: this.t('party.room.makeGo'), className: 'sk-primary', onTap: () => ui.hostRoom() })),
      ),
    );
  }

  // ------------------------------------------------------------ same room, no internet

  private localHome(): HTMLElement {
    const { kit, ui } = this;
    const able = ui.net.can.local;
    return h(
      'div',
      'skp-pane sk-scroll',
      h('p', 'skp-tip', iconEl('wifi'), h('span', '', this.t(able ? 'party.local.wifi' : 'party.err.noWebRtc'))),
      h(
        'div',
        'skp-cards',
        h('section', 'skp-card', h('h3', '', this.t('party.local.host')), h('p', '', this.t('party.local.hostBody')), kit.button({ action: 'party-local-host', icon: 'qr', label: this.t('party.local.hostGo'), className: 'sk-primary', disabled: !able, onTap: () => ui.hostLocal() })),
        h('section', 'skp-card', h('h3', '', this.t('party.local.join')), h('p', '', this.t('party.local.joinBody')), kit.button({ action: 'party-local-join', icon: 'eye', label: this.t('party.local.joinGo'), className: 'sk-primary', disabled: !able, onTap: () => ui.go('localJoin') })),
      ),
    );
  }

  private async prepareInvite(): Promise<void> {
    this.endLocal();
    this.step = 'busy';
    this.localProblem = '';
    this.sync();
    try {
      const invite = await this.ui.net.createLocalInvite();
      if (!this.isOpen || this.ui.view !== 'localAdd') return invite.cancel();
      this.invite = invite;
      this.localText = invite.text;
      this.step = 'show';
    } catch (error) {
      this.step = 'show';
      this.ui.fail(codeOf(error), () => void this.prepareInvite(), true);
    }
    this.sync();
  }

  private endLocal(): void {
    this.invite?.cancel();
    this.invite = null;
    this.localText = this.pasteText = '';
    // A guest whose seat never came.
    if (!this.ui.party) this.ui.net.party?.leave();
  }

  /** The host's side: show, then read the answer. */
  private localAdd(): HTMLElement {
    const accept = (text: string) => void this.hostReads(text);
    return h(
      'div',
      'skp-local',
      h('div', 'skp-local-col', h('p', 'skp-step', this.t('party.local.step1')), this.codeCard(), h('small', 'skp-wifi', iconEl('wifi'), h('span', '', this.t('party.local.wifi')))),
      h('div', 'skp-local-col', h('p', 'skp-step', this.t('party.local.step2')), this.reader(accept)),
    );
  }

  private async hostReads(text: string): Promise<void> {
    const { invite } = this;
    if (!invite || this.step === 'busy') return;
    this.step = 'busy';
    this.localProblem = '';
    this.sync();
    try {
      await invite.accept(text);
      // The new seat itself moves the screen on to the lobby.
    } catch (error) {
      const code = codeOf(error);
      if (code === 'badInvite' || code === 'noLocalNetwork') {
        // The invitation still stands: only the answer was wrong.
        this.step = 'show';
        this.localProblem = troubleFor(code).key;
        this.kit.play('uiError');
      } else if (this.isOpen && this.ui.view === 'localAdd') this.ui.fail(code, () => void this.prepareInvite(), true);
      this.sync();
    }
  }

  /** The guest's side: read, then show the reply and wait. */
  private localJoin(): HTMLElement {
    return this.part('skp-local-steps', () => this.localText, () => {
      if (!this.localText) {
        return [h('div', 'skp-local', h('div', 'skp-local-col is-wide', h('p', 'skp-step', this.t('party.local.read')), this.reader((text) => void this.guestReads(text))), h('div', 'skp-local-col', h('small', 'skp-wifi', iconEl('wifi'), h('span', '', this.t('party.local.wifi')))))];
      }
      return [
        h(
          'div',
          'skp-local',
          h('div', 'skp-local-col', h('p', 'skp-step', this.t('party.local.reply')), this.codeCard()),
          h('div', 'skp-local-col', h('p', '', this.t('party.local.replyBody')), h('p', 'skp-waiting', h('i', 'skp-dots', h('i'), h('i'), h('i')), h('span', '', this.t('party.local.waiting'))), h('small', 'skp-wifi', iconEl('wifi'), h('span', '', this.t('party.local.wifi')))),
        ),
      ];
    });
  }

  private async guestReads(text: string): Promise<void> {
    const { ui } = this;
    if (this.step === 'busy') return;
    this.step = 'busy';
    this.localProblem = '';
    this.sync();
    try {
      const { answer, party } = await ui.net.joinLocal(text, { name: ui.name, climber: ui.climber });
      if (!this.isOpen || ui.view !== 'localJoin') return void ui.net.party?.leave();
      this.step = 'show';
      this.localText = answer;
      this.sync();
      await party;
    } catch (error) {
      if (!this.isOpen || ui.view !== 'localJoin') return;
      const code = codeOf(error);
      const reading = !this.localText;
      this.localText = '';
      this.step = 'read';
      if (reading && (code === 'badInvite' || code === 'noLocalNetwork' || code === 'inviteExpired')) {
        this.localProblem = troubleFor(code).key;
        this.kit.play('uiError');
        this.sync();
      } else ui.fail(code, () => {
        ui.trouble = null;
        this.sync();
      }, true);
    }
  }

  /** The square to scan, and the same as text. */
  private codeCard(): HTMLElement {
    const { kit } = this;
    return this.part('skp-code', () => this.localText, () => {
      const text = this.localText;
      if (!text) return [h('div', 'skp-qr is-empty', h('small', '', this.t('party.local.preparing')))];
      const canvas = h('canvas', 'skp-qr');
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', this.t('party.tab.local'));
      // Drawn larger than shown, so that every small square is sharp.
      void drawQr(canvas, text, 720).catch(() => undefined);
      return [
        canvas,
        h(
          'div',
          'skp-code-side',
          kit.button({ action: 'party-copy-local', icon: 'copy', label: this.t('party.local.copyText'), onTap: () => void this.copy(text) }),
          kit.button({ action: 'party-share-local', icon: 'share', label: this.t('party.local.sendText'), onTap: () => void this.share(text) }),
          h('small', '', this.t('party.local.minutes')),
        ),
      ];
    });
  }

  /** Camera or paste. The camera starts only with its button. */
  private reader(read: (text: string) => void): HTMLElement {
    const { kit, ui } = this;
    const video = h('video', 'skp-video');
    video.muted = true;
    video.playsInline = true;
    const camera = !ui.framed && typeof navigator.mediaDevices?.getUserMedia === 'function';
    const use = (text: string) => {
      // Messengers add words around it and some break it into lines.
      const found = LOCAL_TEXT.exec(text) ?? LOCAL_TEXT.exec(text.replace(/\s+/g, ''));
      if (found) return read(found[0]);
      this.localProblem = 'party.err.badInvite';
      kit.play('uiError');
      this.sync();
    };
    const scan = () => {
      this.scanProblem = '';
      const scanner = (this.scanner = scanQr(video, (text) => LOCAL_TEXT.test(text)));
      this.sync();
      scanner.found.then(
        (text) => {
          this.stopScan();
          kit.play('uiSelect');
          kit.haptic(20);
          use(text);
        },
        (error: Error) => {
          // Stopped by hand is no problem to talk about.
          if (error.name !== 'AbortError') this.scanProblem = error.name === 'NotAllowedError' ? 'party.local.noPermission' : 'party.local.noCamera';
          if (this.scanner === scanner) this.scanner = null;
          this.sync();
        },
      );
    };
    const input = this.input('party-paste', this.t('party.local.paste'), this.pasteText, 4000, (text) => (this.pasteText = text), () => use(this.pasteText));
    const go = this.part('skp-slot', () => String(this.step === 'busy'), () => [
      kit.button({ action: 'party-paste-go', label: this.t(this.step === 'busy' ? 'party.working' : 'party.local.pasteGo'), className: 'sk-primary', disabled: this.step === 'busy', onTap: () => use(this.pasteText) }),
    ]);
    const view = h('div', 'skp-camera', video, h('small', '', this.t('party.local.scanHint')));
    const buttons = this.part('skp-slot', () => String(this.scanner !== null), () => {
      view.classList.toggle('is-on', this.scanner !== null);
      if (!camera) return [h('small', '', this.t('party.local.noCamera'))];
      return [this.scanner ? kit.button({ action: 'party-scan-stop', icon: 'close', label: this.t('party.local.scanStop'), onTap: () => this.stopScan(true) }) : kit.button({ action: 'party-scan', icon: 'eye', label: this.t('party.local.scan'), onTap: scan })];
    });
    return h(
      'div',
      'skp-reader',
      buttons,
      view,
      h('div', 'skp-field', input, go),
      this.part('skp-hint', () => this.localProblem + this.scanProblem, () => {
        const key = this.localProblem || this.scanProblem;
        return key ? [h('p', 'skp-problem', iconEl('warn'), h('span', '', this.t(key)))] : [];
      }),
    );
  }

  private stopScan(redraw = false): void {
    const { scanner } = this;
    this.scanner = null;
    scanner?.stop();
    if (redraw) this.sync();
  }

  // ------------------------------------------------------------ lobby

  /** Room code with its buttons, in the head of the lobby where everyone looks for it. */
  private codeStrip(): HTMLElement {
    const { kit, ui } = this;
    const code = ui.party?.state.code ?? '';
    if (!code) return h('div', 'skp-strip', iconEl('wifi'), h('small', '', this.t('party.tab.local')));
    const text = this.t('party.room.share', { code: showCode(code), link: inviteLink(code) });
    const strip = h(
      'div',
      'skp-strip',
      h('span', '', h('small', '', this.t('party.lobby.code')), h('b', 'sk-num', showCode(code))),
      kit.button({ action: 'party-copy-room', icon: 'copy', aria: this.t('party.copy'), className: 'sk-round', onTap: () => void this.copy(text) }),
      kit.button({ action: 'party-share-room', icon: 'share', aria: this.t('party.lobby.link'), className: 'sk-round', onTap: () => void this.share(text) }),
      this.whatsapp(text),
    );
    strip.dataset.code = code;
    return strip;
  }

  private lobby(): HTMLElement {
    const { ui } = this;
    const { party } = ui;
    if (!party) return h('div');
    const state = () => party.state;
    const seats = this.part('skp-seats', () => JSON.stringify([state().members, state().phase, state().self]), () => SEATS.map((slot) => this.seat(slot, state().members.find((m) => m.slot === slot))));
    return h(
      'div',
      'skp-lobby',
      seats,
      h(
        'div',
        'skp-lobby-mid',
        this.part('skp-route', () => JSON.stringify([state().setup, state().phase]), () => this.route()),
        this.part('skp-note', () => `${state().phase}${state().isHost}`, () => [h('p', '', iconEl(state().phase === 'results' ? 'clock' : 'phone'), h('span', '', this.t(state().phase === 'results' && !state().isHost ? 'party.lobby.waitHost' : 'party.lobby.keepOpen')))]),
      ),
      this.part('sk-actions skp-foot', () => JSON.stringify([state().phase, state().members.map((m) => [m.ready, m.connected]), state().self]), () => this.foot()),
      this.countdown(),
    );
  }

  private seat(slot: number, m: PartyMember | undefined): HTMLElement {
    const { kit, ui } = this;
    const { state } = ui.party!;
    const open = state.phase === 'lobby';
    const colour = SLOT_COLOURS[slot];
    if (!m) {
      const local = state.mode === 'local';
      const add = state.isHost || !local
        ? kit.button({ action: 'party-add-seat', icon: local ? 'qr' : 'plus', label: this.t(local ? 'party.lobby.addLocal' : 'party.invite'), className: 'sk-quiet', disabled: !open, onTap: () => ui.go(local ? 'localAdd' : 'invite') })
        : null;
      return h('div', 'skp-seat is-free', h('small', '', this.t('party.lobby.free')), add);
    }
    const me = slot === state.self;
    const status = !m.connected ? 'away' : m.host ? 'host' : m.ready ? 'ready' : 'notReady';
    const face = h('div', 'skp-face', kit.portrait(m.climber, '', 160));
    if (me && open) face.append(kit.button({ action: 'party-climber', icon: 'replay', aria: this.t('party.lobby.climber'), className: 'sk-round', onTap: () => ui.nextClimber() }));
    if (!me && state.isHost && open) face.append(kit.button({ action: 'party-remove', icon: 'close', aria: this.t('party.lobby.remove', { name: m.name }), className: 'sk-round', sound: 'uiBack', onTap: () => this.confirmRemove(m) }));
    const seat = h(
      'div',
      `skp-seat is-${status}${me ? ' is-me' : ''}`,
      face,
      h('b', 'skp-seat-name', m.name),
      h('small', 'skp-state', iconEl(status === 'host' ? 'crown' : status === 'ready' ? 'check' : status === 'away' ? 'warn' : 'clock'), h('span', '', `${this.t(`party.lobby.${status}`)}${me ? ` · ${this.t('party.lobby.you')}` : ''}`)),
    );
    seat.style.setProperty('--slot', colour);
    seat.dataset.slot = String(slot);
    return seat;
  }

  private confirmRemove(m: PartyMember): void {
    const { kit, ui } = this;
    const { modals } = ui;
    modals.push(() =>
      dialog(
        kit,
        this.t('party.lobby.remove', { name: m.name }),
        'sk-confirm',
        () => modals.pop(),
        h('p', '', this.t('party.lobby.removeBody')),
        h('div', 'sk-actions', kit.button({ action: 'party-remove-no', label: this.t('party.cancel'), sound: 'uiBack', onTap: () => modals.pop() }), kit.button({ action: 'party-remove-yes', label: this.t('party.lobby.removeGo'), className: 'sk-primary', onTap: () => {
          modals.pop();
          ui.party?.remove(m.slot);
        } })),
      ), undefined, true);
  }

  /** The host's open routes and today's shared one. */
  private choices(): { id: RouteId; daily: boolean; seed: number }[] {
    const { meta } = this.kit.ctx.gameplay;
    const daily = meta.getDaily();
    return [...meta.listRoutes().filter((r) => r.unlocked).map((r) => ({ id: r.id, daily: false, seed: 0 })), { id: daily.routeId, daily: true, seed: daily.seed }];
  }

  private route(): Child[] {
    const { kit, ui } = this;
    const party = ui.party!;
    const { setup, isHost, phase } = party.state;
    const name = kit.name(`route.${setup.routeId}.name`, setup.routeId);
    const step = (by: number) => () => {
      const all = this.choices();
      const at = all.findIndex((c) => c.id === setup.routeId && c.daily === setup.daily);
      const next = all[(at + by + all.length) % all.length];
      party.setRoute(next.id, { daily: next.daily, seed: next.seed });
    };
    const arrow = (action: string, icon: IconName, key: string, by: number) => (isHost ? kit.button({ action, icon, aria: this.t(key), className: 'sk-round', disabled: phase !== 'lobby', onTap: step(by) }) : null);
    return [
      h('div', 'skp-route-art', vista(setup.routeId)),
      arrow('party-route-prev', 'back', 'party.lobby.prev', -1),
      h('div', 'skp-route-name', h('small', '', setup.daily ? this.t('ui.daily') : this.t(isHost ? 'party.lobby.route' : 'party.lobby.routeBy')), h('b', '', name)),
      arrow('party-route-next', 'next', 'party.lobby.next', 1),
    ];
  }

  private foot(): Child[] {
    const { kit, ui } = this;
    const party = ui.party!;
    const { state } = party;
    const me = state.members.find((m) => m.slot === state.self);
    const others = state.members.filter((m) => m.slot !== 0);
    const leave = kit.button({ action: 'party-leave', icon: 'back', label: this.t('party.lobby.leave'), sound: 'uiBack', onTap: () => ui.leave() });
    if (state.isHost) {
      const ready = others.length > 0 && others.every((m) => m.ready && m.connected);
      const key = others.length === 0 ? 'party.lobby.needOne' : ready ? 'party.lobby.start' : 'party.lobby.needReady';
      return [leave, kit.button({ action: 'party-start', icon: ready ? 'summit' : 'clock', label: this.t(key), className: 'sk-primary sk-hero', disabled: !ready || state.phase !== 'lobby', onTap: () => void party.start() })];
    }
    const on = me?.ready === true;
    return [leave, kit.button({ action: 'party-ready', icon: 'check', label: this.t(on ? 'party.lobby.unready' : 'party.lobby.imReady'), className: on ? 'sk-hero is-settled' : 'sk-primary sk-hero', disabled: state.phase !== 'lobby', onTap: () => party.setReady(!on) })];
  }

  private countdown(): HTMLElement {
    const { kit, ui } = this;
    return this.part('skp-countdown', () => String(ui.party?.state.phase === 'countdown' || ui.party?.state.phase === 'loading'), (el) => {
      const { party } = ui;
      const on = party?.state.phase === 'countdown' || party?.state.phase === 'loading';
      el.classList.toggle('is-on', on);
      this.number = null;
      if (!party || !on) return [];
      this.number = h('b', 'sk-num', String(Math.max(1, Math.ceil(party.state.secondsLeft))));
      return [h('small', '', this.t('party.lobby.count')), this.number, kit.button({ action: 'party-stop', label: this.t('party.lobby.stop'), sound: 'uiBack', onTap: () => (party.state.isHost ? party.cancelStart() : party.setReady(false)) })];
    });
  }

  count(left: number): void {
    const { number } = this;
    if (!number) return;
    number.textContent = String(left);
    number.animate?.([{ transform: 'scale(1.5)', opacity: 0.2 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: 'ease-out' });
  }

  // ------------------------------------------------------------ friends, from the lobby

  private inviteList(): HTMLElement {
    const { ui } = this;
    const { social } = ui.net;
    return h(
      'div',
      'skp-pane',
      h('div', 'sk-scroll', this.part('skp-list', () => JSON.stringify([social.state.status, social.state.friends, social.state.friends.map((f) => ui.isAsked(f.id))]), () => {
        const friends = this.sorted();
        return friends.length ? friends.map((f) => this.friendRow(f, true)) : [h('div', 'skp-void', iconEl('friends'), h('p', '', this.t('party.lobby.noFriends')))];
      })),
    );
  }
}

