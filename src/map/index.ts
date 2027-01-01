/**
 * The route map: a small one beside the hero during a run, a large one of the whole route,
 * and a preview of a route before setting out.
 *
 *   source.ts, painter.ts   the ground, painted once per run while loading
 *   projection.ts           world to map and back
 *   route.ts, threats.ts, dangers.ts, team.ts   what may be marked
 *   sprites.ts, small.ts, strip.ts   drawing
 */
import './map.css';
import type { GameContext, GameState, RunPlan } from '../core/types';
import { DangerBook } from './dangers';
import { freeCanvas } from './canvas';
import type { Live, RouteMap } from './live';
import { smallSize } from './projection';
import { paintGround, runSlice, type Painted } from './painter';
import { clockText, metresTo, nextCheckpoint, readRoute, shownMetres } from './route';
import { SmallMap } from './small';
import { previewSource, worldSource, type FeatureLike, type GroundSource } from './source';
import { registerMapStrings } from './strings';
import { RouteStrip } from './strip';
import { Team } from './team';
import { HUNTING, ThreatBook } from './threats';
import type { MapApi, MapPreview } from './types';

export type { MapApi, MapPreview, Teammate } from './types';

/** Longest stretch of painting between two frames of the loading screen, in milliseconds. */
const SLICE_MS = 20;
const TAP_MS = 350;
const TAP_PX = 12;

const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const CROSS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>';
const AIM = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="6.5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M12 1.500v6M12 16.500v6M1.5 12h6M16.5 12h6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
const WHOLE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12h18M7 7l-5 5 5 5M17 7l5 5-5 5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  element.append(...children);
  return element;
}

/**
 * A tap that also works while another finger holds the joystick: browsers send no 'click' for
 * a second finger. Keyboard activation still arrives as a click without a pointer.
 */
function onTap(target: HTMLElement, act: (byKey: boolean) => void): void {
  let id = -1;
  let x = 0;
  let y = 0;
  target.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    id = e.pointerId;
    x = e.clientX;
    y = e.clientY;
  }, { passive: true });
  target.addEventListener('pointerup', (e) => {
    if (e.pointerId !== id) return;
    id = -1;
    if (Math.hypot(e.clientX - x, e.clientY - y) < 24) act(false);
  }, { passive: true });
  target.addEventListener('pointercancel', () => (id = -1), { passive: true });
  // The browser would send a late click to whatever the tap has uncovered: the pause button lies
  // right under the X. This needs an active listener, on the button only.
  target.addEventListener('touchend', (e) => e.cancelable && e.preventDefault(), { passive: false });
  target.addEventListener('click', (e) => {
    if (e.detail === 0) act(true);
    // Focus left behind would let Space (jump) press it again.
    else target.blur();
  });
}

function button(className: string, icon: string, act: (byKey: boolean) => void): HTMLButtonElement {
  const b = el('button', className);
  b.type = 'button';
  b.innerHTML = icon;
  onTap(b, act);
  return b;
}

export function createMap(ctx: GameContext): MapApi {
  registerMapStrings(ctx.i18n);
  const t = (key: string, params?: Record<string, string | number>) => ctx.i18n.t(key, params);

  const threats = new ThreatBook();
  const dangers = new DangerBook();
  const team = new Team();
  const live: Live = {
    x: 0, z: 0, facing: 0, down: false, walked: 0, stageIndex: 0, summit: false, bossGone: false, lastFall: null, now: 0, calm: false,
    threats, dangers, team,
  };

  let map: RouteMap | null = null;
  let work: { plan: RunPlan; steps: Iterator<void>; out: { painted?: Painted }; route: ReturnType<typeof readRoute> } | null = null;
  let open = false;
  let wait = 0;
  let hiddenFor = 0;
  let shownState: GameState | null = null;
  const off: (() => void)[] = [];

  // ------------------------------------------------------------- elements

  const smallCanvas = el('canvas', 'sk-map-canvas');
  const distance = el('span', 'sk-map-distance');
  const small = el('button', 'sk-map-small', smallCanvas, distance);
  small.type = 'button';
  const smallMap = new SmallMap(smallCanvas);

  const strip = new RouteStrip(t, () => ctx.i18n.language);
  const title = el('h2', 'sk-map-title');
  const fact = (name: string) => {
    const label = el('small', '');
    const value = el('b', '');
    return { box: el('span', `sk-map-fact is-${name}`, label, value), label, value };
  };
  const walked = fact('walked');
  const left = fact('left');
  const time = fact('time');
  const bar = (name: string) => {
    const fill = el('i', '');
    return { box: el('span', `sk-map-bar is-${name}`, fill), fill, shown: -1 };
  };
  const health = bar('health');
  const warmth = bar('warmth');
  const closeButton = button('sk-map-round sk-map-close', CROSS, () => close());
  const centreButton = button('sk-map-round', AIM, () => strip.centre(live.x, live.z));
  const wholeButton = button('sk-map-round', WHOLE, () => strip.whole());
  const large = el('div', 'sk-map-large',
    el('div', 'sk-map-head', title, el('span', 'sk-map-bars', health.box, warmth.box), walked.box, left.box, time.box, wholeButton, centreButton, closeButton),
    el('div', 'sk-map-body', strip.canvas),
  );
  large.setAttribute('role', 'dialog');
  large.setAttribute('aria-modal', 'false');
  const root = el('div', 'sk-map', small, large);

  const shown = { metres: -1, walked: -1, left: -1, time: -1, danger: false, tucked: false };

  const relabel = () => {
    root.lang = ctx.i18n.language;
    small.setAttribute('aria-label', t('map.open'));
    large.setAttribute('aria-label', t('map.title'));
    closeButton.setAttribute('aria-label', t('map.close'));
    centreButton.setAttribute('aria-label', t('map.centre'));
    wholeButton.setAttribute('aria-label', t('map.whole'));
    walked.label.textContent = t('map.walked');
    left.label.textContent = t('map.left');
    time.label.textContent = t('map.time');
    health.box.setAttribute('aria-label', t('map.health'));
    warmth.box.setAttribute('aria-label', t('map.warmth'));
    const route = map ? `route.${map.plan.routeId}.name` : '';
    title.textContent = route && ctx.i18n.has(route) ? t(route) : t('map.title');
    shown.metres = shown.walked = shown.left = shown.time = -1;
    void strip.loadFonts().then(() => smallMap.friends?.redraw());
  };

  const resize = () => {
    const { w, h } = smallSize(window.innerWidth, window.innerHeight);
    root.style.setProperty('--map-w', `${w}px`);
    root.style.setProperty('--map-h', `${h}px`);
    smallMap.resize(w, h);
    wait = 0;
  };

  const applySettings = () => {
    live.calm = ctx.save.data.settings.reduceMotion === true;
    root.classList.toggle('is-calm', live.calm);
  };

  // ------------------------------------------------------------- the picture

  const dropPicture = () => {
    if (map) freeCanvas(map.painted.canvas);
    map = null;
    work = null;
  };

  const begin = (plan: RunPlan) => {
    dropPicture();
    const source = worldSource(ctx.world);
    const route = readRoute(plan, ctx.world.features, source.centreX);
    const out: { painted?: Painted } = {};
    work = { plan, steps: paintGround(plan, source, route.landmarks, out), out, route };
  };

  const finish = () => {
    if (!work?.out.painted) return;
    map = { ...work.route, painted: work.out.painted };
    work = null;
    strip.setRoute(map.plan.length);
    relabel();
    // One drawing behind the loading screen, so the pictures reach the graphics chip there.
    if (smallCanvas.width) readHero();
    if (smallCanvas.width) smallMap.draw(map, live);
  };

  const samePlan = (a: RunPlan | undefined, b: RunPlan) => a !== undefined && a === b;

  const ensure = (plan: RunPlan) => {
    if (samePlan(map?.plan, plan)) return;
    if (!samePlan(work?.plan, plan)) begin(plan);
    while (!runSlice(work!.steps, 1000));
    finish();
  };

  // ------------------------------------------------------------- per drawing

  const readHero = () => {
    const { player, gameplay } = ctx;
    const run = gameplay.run;
    live.x = player.position.x;
    live.z = player.position.z;
    live.facing = player.facing;
    if (!run) return;
    live.down = run.down;
    live.walked = run.distance;
    live.stageIndex = run.stageIndex;
  };

  const setBar = (b: ReturnType<typeof bar>, value: number, max: number) => {
    const p = Math.round((100 * Math.max(0, Math.min(max, value))) / Math.max(1, max));
    if (p === b.shown) return;
    b.shown = p;
    b.fill.style.transform = `scaleX(${p / 100})`;
    b.box.classList.toggle('is-low', p <= 30);
  };

  const writeSmall = () => {
    const goal = map!.checkpoints[nextCheckpoint(map!.checkpoints, live.stageIndex)];
    const metres = shownMetres(metresTo(goal.z, live.z));
    if (metres !== shown.metres) {
      shown.metres = metres;
      distance.textContent = t('map.metres', { n: metres });
    }
  };

  const writeLarge = () => {
    const goal = map!.checkpoints[map!.checkpoints.length - 1].z;
    const done = Math.min(Math.round(live.walked), Math.round(goal));
    if (done !== shown.walked) {
      shown.walked = done;
      walked.value.textContent = t('map.metres', { n: done });
    }
    const rest = live.summit ? 0 : metresTo(goal, live.z);
    if (rest !== shown.left) {
      shown.left = rest;
      left.value.textContent = t('map.metres', { n: rest });
    }
    const seconds = Math.floor(ctx.gameplay.run?.elapsed ?? 0);
    if (seconds !== shown.time) {
      shown.time = seconds;
      time.value.textContent = clockText(seconds);
    }
    const v = ctx.vitals;
    setBar(health, v.health, v.maxHealth);
    setBar(warmth, v.warmth, v.maxWarmth);
  };

  const setVisible = (on: boolean) => {
    root.classList.toggle('is-on', on);
    if (!on) close();
  };

  // ------------------------------------------------------------- open and close

  const openMap = (byKey = false) => {
    if (open || !map || ctx.flow.state !== 'run' || hiddenFor > 0) return;
    open = true;
    wait = 0;
    strip.view.fit();
    root.classList.add('is-open');
    ctx.audio.play('uiOpen');
    if (byKey) closeButton.focus({ preventScroll: true });
  };

  function close(): void {
    if (!open) return;
    open = false;
    wait = 0;
    root.classList.remove('is-open');
    pressed.id = -1;
    if (root.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    ctx.audio.play('uiClose');
  }

  onTap(small, (byKey) => openMap(byKey));

  /** A press outside the large map: a short tap closes it, a drag is the joystick or the view and does not. */
  const pressed = { id: -1, x: 0, y: 0, at: 0 };
  const listen = <K extends keyof WindowEventMap>(type: K, fn: (e: WindowEventMap[K]) => void, options?: AddEventListenerOptions) => {
    window.addEventListener(type, fn, options);
    off.push(() => window.removeEventListener(type, fn, options));
  };

  /**
   * Android's Back closes the map and nothing else. Listeners on the window run in the order they
   * were added, so this one is added by createMap, which belongs before the interface starts; if the map was
   * created later after all, the pause that the same press has just caused is taken back.
   */
  const back = (e: Event) => {
    if (!open) return;
    if (e.defaultPrevented && ctx.flow.state === 'paused') ctx.flow.resume();
    e.preventDefault();
    e.stopImmediatePropagation();
    close();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('shikhar:back', back);
    off.push(() => window.removeEventListener('shikhar:back', back));
  }

  const attach = () => {
    const seen = { capture: true, passive: true };
    listen('pointerdown', (e) => {
      if (!open || ctx.input.mouseLook || pressed.id !== -1) return;
      const at = e.target;
      // Strike, jump and the rest stay usable below the map without closing it.
      if (at instanceof Element && (large.contains(at) || at.closest('button'))) return;
      pressed.id = e.pointerId;
      pressed.x = e.clientX;
      pressed.y = e.clientY;
      pressed.at = e.timeStamp;
    }, seen);
    listen('pointerup', (e) => {
      if (e.pointerId !== pressed.id) return;
      pressed.id = -1;
      if (e.timeStamp - pressed.at < TAP_MS && Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) < TAP_PX) close();
    }, seen);
    listen('pointercancel', (e) => {
      if (e.pointerId === pressed.id) pressed.id = -1;
    }, seen);
    // With the mouse captured the wheel is the only way to look closer.
    listen('wheel', (e) => {
      if (open && ctx.input.mouseLook && map) strip.wheel(strip.view.toX(live.z), strip.view.toY(live.x), e.deltaY);
    }, { passive: true });
    listen('keydown', (e) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const at = e.target;
      if (at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement) return;
      if (e.code === 'KeyM') {
        if (open) close();
        else openMap();
      } else if (e.code === 'Escape' && open) {
        // The same key was queued as "pause" a moment ago: this press only closes the map.
        ctx.input.consume('pause');
        close();
      }
    });
    // Esc with the mouse captured never arrives as a key: the browser frees the mouse, which would pause.
    const freed = () => {
      if (!open || document.pointerLockElement) return;
      ctx.input.consume('pause');
      close();
    };
    document.addEventListener('pointerlockchange', freed);
    off.push(() => document.removeEventListener('pointerlockchange', freed));
    listen('resize', resize);

    const on = ctx.events.on.bind(ctx.events);
    off.push(
      on('run:started', ({ plan }) => {
        threats.reset();
        dangers.reset();
        live.summit = live.bossGone = live.down = false;
        live.stageIndex = live.walked = 0;
        hiddenFor = 0;
        try {
          ensure(plan);
        } catch (error) {
          // No map is better than no run.
          console.error('[map] could not paint the route', error);
          dropPicture();
        }
      }),
      on('run:summit', () => (live.summit = true)),
      on('checkpoint:reached', () => (wait = 0)),
      on('creature:alert', ({ kind, position }) => threats.noticed(ctx.creatures.list(), kind, position.x, position.z, live.now)),
      on('creature:attack', ({ kind, position }) => threats.strikes(ctx.creatures.list(), kind, position.x, position.z, live.now)),
      on('hazard:triggered', ({ kind, position }) => dangers.add(kind, false, position.x, position.z)),
      on('setPiece:started', ({ kind, position }) => {
        const at = position ?? ctx.player.position;
        dangers.add(kind, true, at.x, at.z);
      }),
      on('thrill:cinematic', ({ kind, seconds }) => {
        if (kind === 'bossDown') live.bossGone = true;
        hiddenFor = seconds;
        setVisible(false);
      }),
      on('player:damaged', ({ source, amount }) => {
        // A blow needs both eyes on the mountain. Cold bites once a second and does not.
        if (open && amount >= 1 && source !== 'cold' && source !== 'exhaustion') close();
      }),
      on('settings:changed', () => {
        applySettings();
        // The main loop applies the language after its listeners.
        queueMicrotask(relabel);
      }),
    );
  };

  // ------------------------------------------------------------- preview

  const preview = (routeId: RunPlan['routeId'], seed: number): MapPreview => {
    const plan = ctx.gameplay.createRunPlan(routeId, { seed });
    const picture = new RouteStrip(t, () => ctx.i18n.language);
    const whole = button('sk-map-round', WHOLE, () => picture.whole());
    whole.setAttribute('aria-label', t('map.whole'));
    const element = el('div', 'sk-map-preview', picture.canvas, el('div', 'sk-map-tools', whole));
    element.lang = ctx.i18n.language;
    element.setAttribute('role', 'group');
    element.setAttribute('aria-label', t('map.title'));
    let gone = false;
    let done: RouteMap | null = null;
    let asked = false;
    const redraw = () => {
      if (!done || asked || gone) return;
      asked = true;
      requestAnimationFrame(() => {
        asked = false;
        if (done && !gone) picture.draw(done, null);
      });
    };
    picture.onMove = redraw;
    const run = async (steps: Iterator<void>) => {
      while (!gone && !runSlice(steps, 10)) await nextTask();
    };
    const ready = (async () => {
      const found: { source?: GroundSource; features?: FeatureLike[] } = {};
      await run(previewSource(plan, found));
      if (gone || !found.source) return;
      const route = readRoute(plan, found.features ?? [], found.source.centreX);
      const out: { painted?: Painted } = {};
      await run(paintGround(plan, found.source, route.landmarks, out));
      if (gone || !out.painted) {
        if (out.painted) freeCanvas(out.painted.canvas);
        return;
      }
      done = { ...route, painted: out.painted };
      picture.setRoute(plan.length);
      await picture.loadFonts();
      element.classList.add('is-ready');
      redraw();
    })();
    return {
      element,
      ready,
      dispose() {
        gone = true;
        element.remove();
        picture.dispose();
        if (done) freeCanvas(done.painted.canvas);
        done = null;
      },
    };
  };

  // ------------------------------------------------------------- API

  const api: MapApi = {
    get isOpen() {
      return open;
    },
    mount(parent) {
      parent.append(root);
      applySettings();
      resize();
      attach();
      relabel();
      // Mounted in the middle of a run (development).
      const run = ctx.gameplay.run;
      if (run) ensure(run.plan);
    },
    async prepare(plan) {
      if (samePlan(map?.plan, plan)) return;
      begin(plan);
      const mine = work;
      while (work === mine && mine && !runSlice(mine.steps, SLICE_MS)) await nextTask();
      if (work === mine) finish();
    },
    update(dt) {
      const state = ctx.flow.state;
      const backAgain = hiddenFor > 0 && (hiddenFor -= dt) <= 0;
      if (backAgain) hiddenFor = 0;
      if (state !== shownState || backAgain) {
        shownState = state;
        setVisible(state === 'run' && map !== null && hiddenFor === 0);
        // The run is over for good: give the memory back.
        if (state === 'menu' || state === 'camp') dropPicture();
      }
      if (state !== 'run' || map === null || hiddenFor > 0) return;
      live.now += dt;
      wait -= dt;
      if (wait > 0) return;
      wait = ctx.render.tier === 'low' ? 0.1 : 0.07;
      readHero();
      threats.update(ctx.creatures.list(), live.x, live.z, live.now);
      const danger = threats.worst >= HUNTING;
      if (danger !== shown.danger) {
        shown.danger = danger;
        root.classList.toggle('is-danger', danger);
      }
      const tucked = ctx.gameplay.interactHint != null;
      if (tucked !== shown.tucked) {
        shown.tucked = tucked;
        root.classList.toggle('is-tucked', tucked);
      }
      if (open) {
        strip.draw(map, live);
        writeLarge();
      } else {
        smallMap.draw(map, live);
        writeSmall();
      }
    },
    setTeammates(list) {
      team.set(list);
    },
    setLastFall(z) {
      live.lastFall = z !== null && z > 0 ? z : null;
    },
    open: () => openMap(),
    close,
    preview,
    dispose() {
      for (const stop of off) stop();
      off.length = 0;
      root.remove();
      strip.dispose();
      dropPicture();
      freeCanvas(smallCanvas);
    },
  };
  return api;
}
