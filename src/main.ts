import './style.css';
import { EventBus } from './core/events';
import { InputState } from './core/input';
import { SaveStore } from './core/save';
import { I18n } from './core/i18n';
import { parseDebugOptions } from './core/debug';
import { detectTier } from './core/quality';
import { Flow } from './core/flow';
import { Feel } from './core/feel';
import { Perf } from './core/perf';
import { startAutoFullscreen } from './core/fullscreen';
import { Capacitor } from '@capacitor/core';
import { OWNER_PREVIEW, applyOwnerPreview } from './core/ownerPreview';
import { startScrollReporter } from './core/scrollReporter';
import { REALISM_LAYERS, type GameContext, type GameEvents, type Module } from './core/types';
import { createRender } from './render';
import { createWorld } from './world';
import { createPlayer } from './player';
import { createGameplay } from './gameplay';
import { createCreatures } from './creatures';
import { createUi } from './ui';
import { createMap } from './map';
import { connectProgress } from './meta/connect';
import { createAudio } from './audio';
import { createMonetization } from './monetization';
import { createContent } from './content';
import type { CoopSession } from './coop';

async function boot(): Promise<void> {
  startScrollReporter();
  startAutoFullscreen({ native: Capacitor.isNativePlatform() });

  const canvas = document.getElementById('game') as HTMLCanvasElement;
  const uiRoot = document.getElementById('ui') as HTMLElement;
  const debug = parseDebugOptions(location.search);

  let storage: Storage | null = null;
  try {
    storage = window.localStorage;
  } catch {
    storage = null;
  }

  const save = new SaveStore(storage);
  if (OWNER_PREVIEW) applyOwnerPreview(save);
  const i18n = new I18n();
  i18n.language = save.data.settings.language;
  const input = new InputState();
  input.attachDesktop(canvas);

  const feel = new Feel();
  feel.reduced = save.data.settings.reduceMotion;
  const perf = new Perf();
  const ctx = {
    feel,
    perf,
    events: new EventBus<GameEvents>(),
    input,
    save,
    i18n,
    debug,
    clock: { now: 0, frame: 0 },
    vitals: { health: 100, maxHealth: 100, warmth: 100, maxWarmth: 100, stamina: 100, maxStamina: 100 },
    net: null,
    coop: null,
  } as unknown as GameContext;

  ctx.progress = connectProgress(ctx);
  if (OWNER_PREVIEW) ctx.progress.unlockWardrobe();
  // Factories only store the context. Modules talk to each other from init() onwards.
  ctx.content = createContent(ctx);
  ctx.render = createRender(ctx, canvas);
  ctx.world = createWorld(ctx);
  ctx.player = createPlayer(ctx);
  ctx.gameplay = createGameplay(ctx);
  ctx.creatures = createCreatures(ctx);
  ctx.audio = createAudio(ctx);
  ctx.monetization = createMonetization(ctx);
  // Created before the interface so that Back and Esc reach an open map first.
  const map = createMap(ctx);
  ctx.map = map;
  ctx.ui = createUi(ctx, uiRoot);
  const flow = new Flow(ctx);
  ctx.flow = flow;

  // Playing together is loaded when it is first asked for. Alone, not a byte of it is fetched.
  let session: CoopSession | null = null;
  let opening: Promise<CoopSession> | null = null;
  const openCoop = (dev: boolean) => (opening ??= import('./coop').then(
    ({ createCoopSession }) => (session = createCoopSession(ctx, { storage, dev, teammates: (list) => map.setTeammates(list) })),
    (error) => {
      // No connection just now: the next attempt may succeed.
      opening = null;
      throw error;
    },
  ));
  ctx.openNet = () => openCoop(false).then((s) => s.net);

  const modules: Module[] = [
    ctx.content,
    ctx.render,
    ctx.world,
    ctx.player,
    ctx.gameplay,
    ctx.creatures,
    ctx.audio,
    ctx.monetization,
    ctx.ui,
  ];
  // Sound and the store are extras: a failure there must not stop the game from starting.
  const optional = new Set<Module>([ctx.audio, ctx.monetization]);
  for (const module of modules) {
    try {
      await module.init?.();
    } catch (error) {
      if (!optional.has(module)) throw error;
      console.error('[boot] an optional module failed to start', error);
    }
  }

  map.mount(uiRoot);

  const settings = save.data.settings;
  ctx.render.setQuality(debug.quality ?? (settings.quality === 'auto' ? detectTier() : settings.quality));
  ctx.render.setAutoQuality?.(!debug.quality && settings.quality === 'auto');
  if (debug.layers) {
    for (const layer of REALISM_LAYERS) ctx.render.setLayerEnabled(layer, debug.layers.includes(layer));
  }

  const resize = () => ctx.render.resize(window.innerWidth, window.innerHeight);
  window.addEventListener('resize', resize);
  resize();

  ctx.events.on('settings:changed', () => {
    i18n.language = save.data.settings.language;
    feel.reduced = save.data.settings.reduceMotion;
    const quality = save.data.settings.quality;
    if (!debug.quality) {
      if (quality !== 'auto') ctx.render.setQuality(quality);
      ctx.render.setAutoQuality?.(quality === 'auto');
    }
    ctx.audio.applySettings();
    save.commit();
  });

  if (debug.enabled) (window as unknown as { __shikhar: GameContext }).__shikhar = ctx;

  await ctx.world.buildCamp();
  if (debug.coop) {
    await flow.toMenu();
    void openCoop(true).then((s) => s.meet(debug.coop!, debug.autostart ?? 'route1', debug.seed ?? 0))
      .catch((error: unknown) => console.error('[coop] could not meet', error));
  } else if (debug.autostart) await flow.startRun(debug.autostart);
  else if (debug.scene === 'camp') {
    await flow.toMenu();
    await flow.toCamp();
  } else await flow.toMenu();

  // One part failing must not freeze the picture: skip it for the frame, report it once.
  const reported = new Set<string>();
  const step = (name: string, fn: () => void) => {
    const started = performance.now();
    try {
      fn();
    } catch (error) {
      if (reported.has(name)) return;
      reported.add(name);
      console.error(`[loop] ${name} failed`, error);
    } finally {
      perf.add(name, performance.now() - started);
    }
  };

  let last = performance.now();
  let lastFrame = last;
  let playSecondsPending = 0;
  const frame = (now: number) => {
    requestAnimationFrame(frame);
    const interval = 1000 / (save.data.settings.fpsCap >= 60 ? 60 : 30);
    const sinceTick = now - last;
    // Skip this callback when the cap has not elapsed yet (60 Hz displays capped to 30).
    if (sinceTick < interval - 2) return;
    // Carry the remainder so displays that are not a multiple of the cap (90 Hz) still average it.
    last = now - Math.min(Math.max(sinceTick - interval, 0), interval);
    const dt = Math.min((now - lastFrame) / 1000, 0.05);
    lastFrame = now;
    perf.beginFrame(now);

    // Before anything else, in every state, and always in real time.
    if (session) step('coop', () => session?.update(dt));
    const before = flow.state;
    step('flow', () => flow.update(before === 'run' || ctx.coop ? dt : 0));
    const state = flow.state;
    // A shared run does not wait for anyone's menu, and nobody may bend its time.
    const shared = ctx.coop !== null;
    feel.shared = shared;
    const simulating = state === 'run' || state === 'runOver' || (shared && state === 'paused');
    const idleScene = state === 'menu' || state === 'camp';
    // Hit-stop and slow motion act on play time only; they end with the run.
    if (state !== 'run') feel.reset();
    const playDt = simulating ? feel.step(dt) : dt;
    if (simulating) {
      ctx.clock.now += playDt;
      step('gameplay', () => ctx.gameplay.update?.(playDt));
      if (state === 'run' || (shared && state === 'paused')) step('progress', () => ctx.progress?.update(playDt));
      step('creatures', () => ctx.creatures.update?.(playDt));
      step('player', () => ctx.player.update?.(playDt));
      step('world', () => ctx.world.update(playDt, ctx.player.position));
      if (state === 'run') {
        playSecondsPending += dt;
        if (playSecondsPending >= 10) {
          save.data.stats.playSeconds += playSecondsPending;
          playSecondsPending = 0;
          save.commit();
        }
      }
    } else if (idleScene) {
      ctx.clock.now += dt;
      step('player', () => ctx.player.update?.(dt));
      step('world', () => ctx.world.update(dt));
    }
    ctx.clock.frame++;
    step('audio', () => ctx.audio.update?.(dt));
    step('ui', () => ctx.ui.update?.(dt));
    step('map', () => map.update(dt));
    step('monetization', () => ctx.monetization.update?.(dt));
    step('render', () => ctx.render.render((state === 'paused' && !shared) || state === 'boot' ? 0 : playDt));
  };
  requestAnimationFrame(frame);

  document.getElementById('boot-splash')?.remove();
}

boot().catch((error) => {
  console.error('[boot] failed', error);
  const splash = document.getElementById('boot-splash');
  if (splash) splash.textContent = 'Could not start the game. Please restart the app.';
});
