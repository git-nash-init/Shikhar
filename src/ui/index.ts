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
import type { GameContext, GameState, UiApi } from '../core/types';
import { CampScreen } from './camp';
import { h, iconEl } from './dom';
import { Hud } from './hud';
import { Kit, Modals } from './kit';
import { backAction } from './logic';
import { loadingScreen, pauseScreen, titleScreen } from './menus';
import { RunOverUi } from './runover';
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
  /** Real blur only where the phone can pay for it; plain fades when motion is reduced. */
  const syncLook = () => {
    app.classList.toggle('is-frosted', ctx.render?.tier === 'low');
    app.classList.toggle('is-calm', kit.calm);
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
  const modals = new Modals(modalHost, syncModal);

  const toasts: { key: string; el: HTMLElement; timer: number }[] = [];
  const dropToast = (entry: (typeof toasts)[number]) => {
    clearTimeout(entry.timer);
    entry.el.remove();
    const i = toasts.indexOf(entry);
    if (i >= 0) toasts.splice(i, 1);
    app.classList.toggle('has-toast', toasts.length > 0);
  };
  const toast = (key: string, params?: Record<string, string | number>) => {
    // Never put a raw key on screen.
    if (!ctx.i18n.has(key)) return;
    const text = ctx.i18n.t(key, params);
    const same = toasts.find((entry) => entry.key === text);
    if (same) dropToast(same);
    const el = h('div', 'sk-toast', iconEl('bulb'), h('span', '', text));
    const entry = { key: text, el, timer: 0 };
    entry.timer = window.setTimeout(() => dropToast(entry), TOAST_MS);
    toasts.push(entry);
    toastHost.append(el);
    app.classList.add('has-toast');
    while (toasts.length > MAX_TOASTS) dropToast(toasts[0]);
  };

  const settings = new SettingsUi(kit, modals, toast);
  const camp = new CampScreen(kit, modals, settings);
  let hud: Hud;
  let touch: TouchControls;
  let tutorial: Tutorial;
  let runOver: RunOverUi;
  let loadingTip: string | null = null;
  let shownState: GameState | null = null;
  let backBusy = false;
  const unsubscribe: (() => void)[] = [];
  const listeners: [EventTarget, string, EventListener][] = [];
  const listen = (target: EventTarget, type: string, fn: EventListener) => {
    target.addEventListener(type, fn);
    listeners.push([target, type, fn]);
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
    if (state === 'menu') screen = titleScreen(kit, settings);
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
      app.append(hud.effects, touch.element, hud.element, tutorial.element, hud.over, screenHost, modalHost, toastHost);
      root.replaceChildren(app);

      const on = ctx.events.on.bind(ctx.events);
      unsubscribe.push(
        on('state:changed', onState),
        on('runOver:phase', ({ phase }) => {
          if (phase !== 'none') runOver.begin(phase);
          render();
        }),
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
          touch.build();
          tutorial.relabel();
          render(true);
          modals.refresh();
        }),
      );

      listen(window, 'shikhar:back', (event) => {
        if (onBack()) event.preventDefault();
      });
      listen(window, 'keydown', (event) => {
        const key = event as KeyboardEvent;
        if (key.code !== 'Escape' || key.repeat || ctx.flow.state === 'run') return;
        // The same key is queued as "pause" for the flow; take it so it cannot act twice.
        ctx.input.consume('pause');
        onBack();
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
    },
    update(dt) {
      const state = ctx.flow.state;
      if (state !== shownState) onState({ from: shownState ?? 'boot', to: state });
      if (state === 'run') {
        hud.update(dt);
        touch.update();
        tutorial.update(dt);
      } else if (state === 'runOver') runOver.update();
    },
    dispose() {
      unsubscribe.forEach((off) => off());
      unsubscribe.length = 0;
      for (const [target, type, fn] of listeners) target.removeEventListener(type, fn);
      listeners.length = 0;
      toasts.slice().forEach(dropToast);
      modals.clear();
      root.replaceChildren();
    },
  };
  return api;
}
