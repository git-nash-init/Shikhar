/**
 * The door to playing together, and the only part of it that everyone loads: the button, and
 * a fetch of the rest when it is pressed. A player who never presses it never loads the
 * screens, the network code or the online service.
 *
 * Also opened without a press: for a link with an invitation, for a player who has friends
 * already (so that their invitations arrive at camp), and after a run that was cut short.
 */
import type { NetApi } from '../../net';
import { h } from '../dom';
import { dialog, type Kit, type Modals } from '../kit';
import { hearLinks, LinkDesk } from './applink';
import type { PartyUi } from './index';

const STRINGS: Record<string, [string, string]> = {
  'party.entry': ['Play with friends', 'दोस्तों के साथ खेलें'],
  'party.entry.short': ['Friends', 'दोस्त'],
  'party.loading': ['Opening…', 'खुल रहा है…'],
  'party.loadFailed': ['This part of the game could not be loaded. Check your internet connection and try again.', 'खेल का यह हिस्सा लोड नहीं हो सका। इंटरनेट देखकर फिर कोशिश करें।'],
  'party.again': ['Try again', 'फिर कोशिश करें'],
  'party.delete': ['Delete my multiplayer data', 'मेरा मल्टीप्लेयर डेटा मिटाएँ'],
};

/** Set by src/net once this device has an identity, and while a run is under way. */
const KNOWN_KEYS = ['shikhar.net.known', 'shikhar.net.seat'];

type Want = 'home' | 'delete';

export class PartyGate {
  ui: PartyUi | null = null;
  /** Holds what the party shows over a run. In the page from the start, empty until then. */
  readonly host = h('div', 'skp-host');
  /** Notices with buttons (an invitation, a way back). Above everything. */
  readonly notices = h('div', 'skp-notices');
  private loading: Promise<PartyUi> | null = null;
  private wanted = false;
  /** Invitation links tapped on the phone. They wait here while a run goes on. */
  private readonly links = new LinkDesk((url, how) => {
    this.load().then(
      (ui) => {
        const { state } = this.kit.ctx.flow;
        // A run may have begun while the screens were loading.
        if (state === 'menu' || state === 'camp') ui.linkCame(url, how);
        else this.links.arrived(url, how, state);
      },
      (error: unknown) => console.warn('[party] not loaded', error),
    );
  });

  constructor(private readonly kit: Kit, private readonly modals: Modals, private readonly toasts: HTMLElement) {
    const table = (i: 0 | 1) => Object.fromEntries(Object.entries(STRINGS).map(([key, text]) => [key, text[i]]));
    kit.ctx.i18n.register('en', table(0));
    kit.ctx.i18n.register('hi', table(1));
  }

  /** After the title screen is up. */
  start(): void {
    const { ctx } = this.kit;
    // The two-window test address brings its own network and is picked up in `update`.
    if (ctx.debug.coop) return;
    let known = false;
    let storage: Storage | null = null;
    try {
      storage = localStorage;
      known = KNOWN_KEYS.some((key) => localStorage.getItem(key) !== null);
    } catch {
      // No storage, no identity.
    }
    hearLinks((url, how) => this.links.arrived(url, how, ctx.flow.state), { storage }).catch((error: unknown) => console.warn('[party] links unavailable', error));
    const invited = /[?&]join=/i.test(location.search);
    if (known || invited) this.load().catch((error: unknown) => console.warn('[party] not loaded', error));
  }

  private load(): Promise<PartyUi> {
    const { kit, modals } = this;
    return (this.loading ??= Promise.all([kit.ctx.net ?? kit.ctx.openNet(), import('./index')]).then(
      ([net, { PartyUi }]) => this.open(new PartyUi(kit, modals, net as NetApi, this.host, this.notices, this.toasts)),
      (error) => {
        this.loading = null;
        throw error;
      },
    ));
  }

  private open(ui: PartyUi): PartyUi {
    this.ui = this.kit.party = ui;
    if (this.kit.ctx.debug.enabled) (window as unknown as { __shikharParty: PartyUi }).__shikharParty = ui;
    return ui;
  }

  update(dt: number): void {
    this.links.look(this.kit.ctx.flow.state);
    if (this.ui) this.ui.update(dt);
    else if (this.kit.ctx.net && !this.loading) this.load().catch(() => undefined);
  }

  /** The button beside "Set out" at camp or the title screen. */
  entry(where: 'camp' | 'title'): HTMLElement {
    const { kit } = this;
    const button = kit.button({
      action: 'party',
      icon: 'friends',
      label: kit.t(where === 'title' ? 'party.entry' : 'party.entry.short'),
      aria: kit.t('party.entry'),
      className: where === 'title' ? 'sk-hero sk-party-title' : 'sk-party-entry',
      sound: 'uiOpen',
      onTap: () => {
        kit.ctx.audio.unlock();
        if (kit.ctx.flow.state !== 'menu') return this.show('home');
        void kit.ctx.flow.toCamp().then(() => this.show('home'));
      },
    });
    this.ui?.dress(button);
    return button;
  }

  show(want: Want): void {
    const { kit, modals } = this;
    if (this.ui) return want === 'delete' ? this.ui.openDelete() : this.ui.openPanel();
    this.wanted = true;
    let failed = false;
    const body = () =>
      dialog(
        kit,
        kit.t(want === 'delete' ? 'party.delete' : 'party.entry'),
        'sk-confirm',
        () => modals.pop(),
        h('p', '', kit.t(failed ? 'party.loadFailed' : 'party.loading')),
        failed ? h('div', 'sk-actions', kit.button({ action: 'party-load', label: kit.t('party.again'), icon: 'replay', className: 'sk-primary', onTap: fetch })) : null,
      );
    const fetch = () => {
      failed = false;
      modals.refresh();
      this.load().then(
        (ui) => {
          if (!this.wanted) return;
          modals.pop();
          if (want === 'delete') ui.openDelete();
          else ui.openPanel();
        },
        () => {
          failed = true;
          modals.refresh();
        },
      );
    };
    modals.push(body, () => (this.wanted = false));
    fetch();
  }
}
