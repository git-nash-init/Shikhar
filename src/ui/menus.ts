/** Title, loading, pause and the small confirm before abandoning. */
import type { BiomeId, RouteId } from '../core/types';
import { getRouteDef } from '../core/constants';
import { vista, wordmark } from './art';
import { h, iconEl } from './dom';
import { dialog, type Kit, type Modals } from './kit';
import { goalBar } from './metaParts';
import { formatTime } from './logic';
import { fullscreenButton } from './screenmode';
import { keyLine, type KeyId } from './keys';
import type { PartyGate } from './party/gate';
import type { SettingsUi } from './settings';


declare const __APP_VERSION__: string;
export const VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';

export function titleScreen(kit: Kit, settings: SettingsUi, party: PartyGate): HTMLElement {
  return h(
    'div',
    'sk-screen sk-title',
    h(
      'div',
      'sk-lockup',
      wordmark(),
      h('div', 'sk-lockup-sub', h('b', 'sk-logo-hi', 'शिखर'), h('i', 'sk-lockup-bar'), h('span', 'sk-tagline', kit.t('ui.title.tagline'))),
    ),
    kit.button({
      action: 'settings',
      icon: 'gear',
      aria: kit.t('ui.settings'),
      className: 'sk-round sk-corner',
      sound: 'uiOpen',
      onTap: () => settings.openSettings(),
    }),
    fullscreenButton(kit),
    kit.button({
      action: 'begin',
      label: kit.t('ui.title.begin'),
      icon: 'summit',
      className: 'sk-primary sk-hero sk-begin',
      onTap: () => {
        kit.ctx.audio.unlock();
        void kit.ctx.flow.toCamp();
      },
    }),
    party.entry('title'),
    h('div', 'sk-version', kit.t('ui.title.version', { v: VERSION })),
  );
}

/** The biomes of a route as a line of stops. */
const PAUSE_KEYS: readonly KeyId[] = ['move', 'walkLock', 'look', 'sprint', 'jump', 'attack', 'dodge', 'interact', 'flare', 'tea', 'lantern'];

export function journey(kit: Kit, biomes: readonly BiomeId[], reached = -1): HTMLElement {
  const row = h('ol', 'sk-journey');
  biomes.forEach((biome, i) => {
    row.append(
      h('li', `is-${biome}${i <= reached ? ' is-reached' : ''}`, iconEl(biome), h('span', '', kit.t(`ui.biome.${biome}`))),
    );
  });
  return row;
}

export function loadingScreen(kit: Kit, tipKey: string | null): HTMLElement {
  const route: RouteId | null = kit.loadingRoute;
  // The world is built on the main thread, so everything here moves by transform only.
  const progress = h('div', 'sk-climb');
  const line =
    '<svg viewBox="0 0 320 34" preserveAspectRatio="none" aria-hidden="true"><path d="M0 31H40L66 17l9 7 30-20 24 21 12-7 22 13H200l18-10 10 6 26-17 22 19 10-5 12 5H320"/></svg>';
  progress.innerHTML = `${line}<i>${line}</i>`;
  return h(
    'div',
    'sk-screen sk-loading',
    h('div', 'sk-loading-art', vista(route ?? 'camp')),
    h(
      'div',
      'sk-loading-main',
      h('small', 'sk-kicker', kit.t('ui.loading')),
      h('h1', '', route ? kit.name(`route.${route}.name`, route) : kit.t('ui.camp.title')),
      route ? journey(kit, getRouteDef(route).biomes) : null,
      progress,
    ),
    tipKey ? h('p', 'sk-tip', iconEl('bulb'), h('span', '', h('b', 'sk-sr', kit.t('ui.tip')), kit.t(tipKey))) : null,
  );
}

export function pauseScreen(kit: Kit, modals: Modals, settings: SettingsUi): HTMLElement {
  const flow = kit.ctx.flow;
  const shared = kit.party?.pauseNotes();
  const confirm = () =>
    modals.push(() =>
      dialog(
        kit,
        kit.t('ui.pause.abandonTitle'),
        'sk-confirm',
        () => modals.pop(),
        h('p', '', shared?.leave ?? kit.t('ui.pause.abandonBody')),
        h(
          'div',
          'sk-actions',
          kit.button({ action: 'abandon-cancel', label: kit.t('ui.cancel'), sound: 'uiBack', onTap: () => modals.pop() }),
          kit.button({
            action: 'abandon-confirm',
            label: kit.t('ui.pause.abandonYes'),
            icon: 'tent',
            className: 'sk-primary',
            onTap: () => {
              modals.clear();
              kit.loadingRoute = null;
              void flow.abandonRun();
            },
          }),
        ),
      ),
    );
  const run = kit.ctx.gameplay.run;
  const { progress } = kit.ctx;
  // The three of today with this climb counted in: what is nearly done is a reason to go on.
  const missions = progress && run && kit.ctx.save.data.tutorialDone ? progress.camp(progress.today()).missions.slice(0, 3) : [];
  const goals = missions.length === 0 ? null : h('div', 'sk-pause-goals', ...missions.map((m, i) => {
    const at = m.done ? m.target : Math.min(m.target, progress!.missionNow(i));
    return h('p', at >= m.target ? 'is-done' : '', h('span', '', h('span', '', kit.line(m.text)), h('b', 'sk-num', kit.t('meta.progress', { n: kit.num(at), target: kit.num(m.target) }))), goalBar(at / m.target));
  }));
  let soFar: HTMLElement | null = null;
  if (run) {
    const fact = (icon: Parameters<typeof iconEl>[0], label: string, value: string) =>
      h('div', 'sk-fact', iconEl(icon), h('span', '', h('small', '', label), h('b', 'sk-num', value)));
    soFar = h(
      'section',
      `sk-glass sk-sofar${goals ? ' has-goals' : ''}`,
      h('div', 'sk-sofar-art', vista(run.plan.routeId), h('div', '', h('small', 'sk-kicker', kit.t('ui.pause.soFar')), h('h2', '', kit.name(`route.${run.plan.routeId}.name`, run.plan.routeId)))),
      journey(kit, run.plan.stages.map((stage) => stage.biome), run.stageIndex),
      h(
        'div',
        'sk-facts',
        fact('stone', kit.t('ui.stones'), kit.num(run.stones)),
        fact('claw', kit.t('ui.result.kills'), kit.num(run.kills)),
        fact('clock', kit.t('ui.result.time'), formatTime(run.elapsed)),
        fact('trail', kit.t('ui.result.distance'), kit.t('ui.metres', { n: kit.num(run.distance) })),
      ),
      goals,
    );
  }
  return h(
    'div',
    'sk-screen sk-dim sk-center sk-paused',
    h(
      'section',
      'sk-glass sk-pause',
      kit.heading('h2', kit.t('ui.pause.title')),
      kit.button({ action: 'resume', label: kit.t('ui.pause.resume'), icon: 'play', className: 'sk-primary sk-hero', onTap: () => flow.resume() }),
      h(
        'div',
        'sk-actions',
        kit.button({ action: 'settings', icon: 'gear', label: kit.t('ui.settings'), onTap: () => settings.openSettings() }),
        kit.button({ action: 'abandon', icon: 'tent', label: kit.t('ui.pause.abandonYes'), aria: kit.t('ui.pause.abandon'), onTap: confirm }),
      ),
      shared ? h('p', 'sk-help', iconEl('friends'), h('span', '', shared.note)) : null,
      kit.keyboard ? h('div', 'sk-key-list', ...PAUSE_KEYS.map((id) => keyLine(kit, id))) : shared ? null : h('p', 'sk-help', iconEl('hand'), h('span', '', kit.t('ui.pause.controls'))),
    ),
    soFar,
  );
}
