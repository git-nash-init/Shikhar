/**
 * The interface: menus, camp, HUD, touch controls, run-over screens, settings
 * and the first-run tutorial, as HTML over the game canvas.
 */
import './css/tokens.css';
import './css/kit.css';
import './css/menus.css';
import './css/camp.css';
import './css/hud.css';
import './css/sheets.css';
import './css/goals.css';
import type { GameContext, GameState, UiApi } from '../core/types';
import { CampScreen } from './camp';
import { isPhoneOrTablet } from '../core/quality';
import { h, iconEl, moment } from './dom';
import { Hud } from './hud';
import { KeyHints } from './keys';
import { Kit, Modals } from './kit';
import { backAction, blurWanted } from './logic';
import { loadingScreen, pauseScreen, titleScreen } from './menus';
import { Readout } from './readout';
import { RunOverUi } from './runover';
import { PartyGate } from './party/gate';
import { RotateCover } from './screenmode';
import { SettingsUi } from './settings';
import { UI_STRINGS } from './strings';
import { TouchControls } from './touch';
import { Tutorial } from './tutorial';

const TOAST_MS = 2600;
const MAX_TOASTS = 2;

/** Fine noise laid over glass, so it reads as a material and not as a flat tint. */
function grain(): string {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const g = canvas.getContext('2d');
  if (!g) return 'none';
  const image = g.createImageData(128, 128);
  for (let i = 0; i < image.data.length; i += 4) {
    const v = Math.random() < 0.5 ? 0 : 255;
    image.data[i] = image.data[i + 1] = image.data[i + 2] = v;
    image.data[i + 3] = Math.random() * 11;
  }
  g.putImageData(image, 0, 0);
  return `url(${canvas.toDataURL()})`;
}

export function createUi(ctx: GameContext, root: HTMLElement): UiApi {
  ctx.i18n.register('en', UI_STRINGS.en);
  ctx.i18n.register('hi', UI_STRINGS.hi);

  const kit = new Kit(ctx);
  const app = h('div', 'sk');
  app.style.setProperty('--grain', grain());
  const handheld = isPhoneOrTablet() || (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);
  const readout = new Readout(kit);
  /** Glass is frosted by drawing alone unless live blur is wanted; plain fades when motion is reduced. */
  const syncLook = () => {
    app.classList.toggle('is-blur', blurWanted(ctx.save.data.settings.glassBlur, handheld));
    app.classList.toggle('is-calm', kit.calm);
    readout.sync();
  };
  const screenHost = h('div', 'sk-screen-host');
  const modalHost = h('div', 'sk-modal-host');
  const toastHost = h('div', 'sk-toasts');
  toastHost.setAttribute('aria-live', 'polite');

  let modalOpen = false;
  const syncModal = () => {
    const state = ctx.flow?.state;
    modalOpen = modals.open || state === 'paused' || state === 'runOver';
    app.classList.toggle('has-modal', modals.open);
  };
  const modals = new Modals(modalHost, syncModal, () => kit.play('uiClose'));

  // A fixed set of notices, reused: the oldest one gives way.
  const toasts = Array.from({ length: MAX_TOASTS }, () => {
    const text = h('span');
    const el = h('div', 'sk-toast', iconEl('bulb'), text);
    const enter = moment(el, [{ opacity: 0, transform: 'translateY(-14px)' }, { opacity: 1, transform: 'none' }], 200);
    return { key: '', el, text, enter, timer: 0, since: 0 };
  });
  toastHost.append(...toasts.map((entry) => entry.el));
  const dropToast = (entry: (typeof toasts)[number]) => {
    clearTimeout(entry.timer);
    entry.key = '';
    entry.since = 0;
    entry.el.classList.remove('is-on');
    app.classList.toggle('has-toast', toasts.some((t) => t.key !== ''));
  };
  const toast = (key: string, params?: Record<string, string | number>) => {
    // Never put a raw key on screen.
    if (!ctx.i18n.has(key)) return;
    const text = ctx.i18n.t(key, params);
    const entry = toasts.find((t) => t.key === text) ?? toasts.reduce((a, b) => (b.since < a.since ? b : a));
    clearTimeout(entry.timer);
    entry.key = text;
    entry.since = performance.now();
    entry.text.textContent = text;
    entry.el.classList.add('is-on');
    entry.enter();
    entry.timer = window.setTimeout(() => dropToast(entry), TOAST_MS);
    app.classList.add('has-toast');
    // In the party's sheet there is room for one.
    if (party.ui?.settle()) for (const other of toasts) if (other !== entry && other.key) dropToast(other);
  };

  const keys = new KeyHints(kit);
  /** Hints follow whatever the player used last: a finger, or a mouse and keys. */
  const usesKeys = (on: boolean) => {
    if (on === kit.keyboard) return;
    kit.keyboard = on;
    touch.releaseAll();
    app.classList.toggle('is-keys', on);
    tutorial.relabel();
  };
  const cover = new RotateCover(kit, () => app.classList.toggle('is-upright', cover.shown));
  const party = new PartyGate(kit, modals, toastHost);
  const settings = new SettingsUi(kit, modals, toast, party);
  const camp = new CampScreen(kit, modals, settings, party);
  let hud: Hud;
  let touch: TouchControls;
  let tutorial: Tutorial;
  let runOver: RunOverUi;
  let loadingTip: string | null = null;
  let shownState: GameState | null = null;
  let backBusy = false;
  const unsubscribe: (() => void)[] = [];
  const listeners: [EventTarget, string, EventListener, AddEventListenerOptions?][] = [];
  const listen = (target: EventTarget, type: string, fn: EventListener, options?: AddEventListenerOptions) => {
    target.addEventListener(type, fn, options);
    listeners.push([target, type, fn, options]);
  };

  const pickTip = () => {
    const tips = ctx.content.getTips().filter((key) => ctx.i18n.has(key));
    loadingTip = tips.length ? tips[Math.floor(Math.random() * tips.length)] : null;
  };

  /** Draws the screen that belongs to the current state. */
  const render = (still = false) => {
    const state = ctx.flow.state;
    app.dataset.state = state;
    app.lang = ctx.i18n.language;
    app.dataset.lang = ctx.i18n.language;
    app.classList.toggle('is-lefty', ctx.save.data.settings.leftHanded);
    syncLook();
    let screen: HTMLElement | null = null;
    if (state === 'menu') screen = titleScreen(kit, settings, party);
    else if (state === 'camp') screen = camp.build();
    else if (state === 'boot') screen = loadingScreen(kit, loadingTip);
    else if (state === 'paused') screen = pauseScreen(kit, modals, settings);
    else if (state === 'runOver') screen = runOver.build();
    if (screen && still) screen.classList.add('is-still');
    screenHost.replaceChildren(...(screen ? [screen] : []));
    syncModal();
  };

  const onState = ({ from, to }: { from: GameState; to: GameState }) => {
    shownState = to;
    modals.clear();
    if (to !== 'run') {
      touch.releaseAll();
      tutorial.hide();
    }
    if (to === 'boot') {
      pickTip();
      hud.reset();
    }
    // Leaving camp for a run must not clear a stage banner already queued for it.
    if (to === 'menu' || to === 'camp') hud.reset();
    if (from === 'camp' && to !== 'camp') camp.leave();
    if (to === 'camp' && from !== 'camp') camp.enter();
    // The picture belongs to one load; the next one names its own.
    if (to === 'run') kit.loadingRoute = null;
    if (to === 'run') touch.build();
    if (to === 'run') tutorial.relabel();
    render();
    party.ui?.stateChanged(from, to);
  };

  const onBack = (): boolean => {
    const action = backAction({
      state: ctx.flow.state,
      phase: ctx.flow.runOverPhase,
      panelOpen: modals.open,
      busy: backBusy || runOver.waiting,
    });
    if (action === 'exit') return false;
    if (action !== 'swallow') kit.play('uiBack');
    const transition = (promise: Promise<void>) => {
      backBusy = true;
      void promise.finally(() => (backBusy = false));
    };
    if (action === 'closePanel') modals.pop();
    else if (action === 'pause') ctx.flow.pause();
    else if (action === 'resume') ctx.flow.resume();
    else if (action === 'toMenu') transition(ctx.flow.toMenu());
    else if (action === 'toCamp') transition(ctx.flow.toCamp());
    else if (action === 'declineRevive') transition(ctx.flow.declineRevive('back'));
    return true;
  };

  const api: UiApi = {
    get modalOpen() {
      return modalOpen;
    },
    toast,
    init() {
      runOver = new RunOverUi(kit, () => render(true));
      hud = new Hud(kit);
      touch = new TouchControls(kit);
      tutorial = new Tutorial(kit, touch);
      touch.onPress = (id) => {
        if (id === 'jump' || id === 'attack' || id === 'dodge' || id === 'tea') tutorial.record(id);
      };
      touch.onLook = (px) => tutorial.record('look', px);
      app.append(hud.effects, touch.element, keys.element, hud.element, tutorial.element, hud.over, party.host, screenHost, modalHost, toastHost, party.notices, readout.element, cover.element);
      root.replaceChildren(app);

      const on = ctx.events.on.bind(ctx.events);
      unsubscribe.push(
        on('state:changed', onState),
        on('runOver:phase', ({ phase }) => {
          if (phase !== 'none') runOver.begin(phase);
          render();
        }),
        on('run:started', () => hud.begin()),
        on('run:stageEntered', ({ index }) => hud.stageEntered(index)),
        on('player:damaged', (event) => hud.onDamage(event)),
        on('player:died', ({ cause }) => (runOver.lastCause = cause)),
        on('hazard:triggered', ({ kind, position }) => hud.onHazard(kind, position)),
        on('thrill:nearMiss', () => hud.nearMiss()),
        on('thrill:cinematic', (event) => hud.cinematic(event)),
        on('setPiece:started', ({ kind }) => hud.setPieceStarted(kind)),
        on('setPiece:ended', ({ kind, survived }) => hud.setPieceEnded(kind, survived)),
        on('player:jump', () => tutorial.record('jump')),
        on('player:attack', () => tutorial.record('attack')),
        on('player:dodge', () => tutorial.record('dodge')),
        on('item:used', ({ kind }) => kind === 'tea' && tutorial.record('tea')),
        on('render:tierChanged', () => settings.tierChanged()),
        on('ui:toast', ({ key, params }) => toast(key, params)),
        on('meta:changed', () => {
          if (ctx.flow.state === 'camp') camp.refresh();
        }),
        on('ads:removed', () => {
          if (ctx.flow.state === 'camp') camp.refresh();
          else if (ctx.flow.state === 'runOver') render(true);
          modals.refresh();
        }),
        on('settings:changed', () => {
          // The shell applies the language after module listeners, so do it here first.
          const settingsData = ctx.save.data.settings;
          const relabel = ctx.i18n.language !== settingsData.language;
          const mirrored = app.classList.contains('is-lefty') !== settingsData.leftHanded;
          ctx.i18n.language = settingsData.language;
          syncLook();
          app.classList.toggle('is-lefty', settingsData.leftHanded);
          if (mirrored) touch.releaseAll();
          if (!relabel) return;
          hud.relabel();
          cover.relabel();
          touch.build();
          keys.build();
          tutorial.relabel();
          render(true);
          modals.refresh();
          party.ui?.relabel();
        }),
      );

      listen(window, 'shikhar:back', (event) => {
        if (onBack()) event.preventDefault();
      });
      listen(window, 'keydown', (event) => {
        const key = event as KeyboardEvent;
        if ((key.code === 'ArrowLeft' || key.code === 'ArrowRight') && ctx.flow.state === 'camp' && !modals.open) {
          if (camp.slide(key.code === 'ArrowLeft' ? -1 : 1)) event.preventDefault();
          return;
        }
        if (key.code !== 'Escape' || key.repeat || ctx.flow.state === 'run') return;
        // The same key is queued as "pause" for the flow; take it so it cannot act twice.
        ctx.input.consume('pause');
        onBack();
      });
      // Seen first, so that the control a finger or the mouse lands on is already the right one.
      const lastUsed = { capture: true, passive: true };
      const pointed = (event: Event) => usesKeys((event as PointerEvent).pointerType === 'mouse');
      listen(window, 'pointerdown', pointed, lastUsed);
      listen(window, 'pointermove', pointed, lastUsed);
      // A phone's back button can arrive as Escape or as a key without a name.
      listen(window, 'keydown', (event) => {
        const { code } = event as KeyboardEvent;
        if (code && code !== 'Escape') usesKeys(true);
      }, lastUsed);
      // Another day may have begun while the game was away.
      listen(document, 'visibilitychange', () => {
        if (!document.hidden && ctx.flow.state === 'camp') camp.refresh();
      });
      // Audio may only start from a gesture: take the very first one.
      const unlock = () => ctx.audio.unlock();
      window.addEventListener('pointerdown', unlock, { once: true, capture: true });
      for (const type of ['contextmenu', 'selectstart', 'dblclick', 'dragstart', 'gesturestart']) {
        listen(root, type, (event) => event.preventDefault());
      }

      shownState = ctx.flow.state;
      pickTip();
      render();
      party.start();
    },
    update(dt) {
      const state = ctx.flow.state;
      if (state !== shownState) onState({ from: shownState ?? 'boot', to: state });
      readout.update(dt);
      party.update(dt);
      // Nobody can play an upright phone, so the run waits until it is turned.
      if (cover.shown && state === 'run') {
        ctx.flow.pause();
        return;
      }
      if (state === 'run') {
        hud.update(dt);
        if (kit.keyboard) keys.update();
        else touch.update();
        tutorial.update(dt);
      } else if (state === 'camp') kit.drawNextFace();
      else if (state === 'runOver') runOver.update();
    },
    dispose() {
      unsubscribe.forEach((off) => off());
      unsubscribe.length = 0;
      for (const [target, type, fn, options] of listeners) target.removeEventListener(type, fn, options);
      listeners.length = 0;
      toasts.forEach(dropToast);
      modals.clear();
      hud.dispose();
      cover.dispose();
      root.replaceChildren();
    },
  };
  return api;
}
