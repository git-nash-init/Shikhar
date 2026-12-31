/** Title, loading, pause and the small confirm before abandoning. */
import { h, iconEl } from './dom';
import { dialog, type Kit, type Modals } from './kit';
import type { SettingsUi } from './settings';

declare const __APP_VERSION__: string;
export const VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';

export function titleScreen(kit: Kit, settings: SettingsUi): HTMLElement {
  return h(
    'div',
    'sk-screen sk-title',
    h(
      'div',
      'sk-title-block',
      h('h1', 'sk-logo', 'SHIKHAR'),
      h('div', 'sk-logo-hi', 'शिखर'),
      kit.flags(),
      h('p', 'sk-tagline', kit.t('ui.title.tagline')),
      kit.button({
        action: 'begin',
        label: kit.t('ui.title.begin'),
        className: 'sk-primary sk-big',
        onTap: () => {
          kit.ctx.audio.unlock();
          void kit.ctx.flow.toCamp();
        },
      }),
    ),
    kit.button({
      action: 'settings',
      icon: 'gear',
      aria: kit.t('ui.settings'),
      className: 'sk-icon-btn sk-corner',
      onTap: () => settings.openSettings(),
    }),
    h('div', 'sk-version', kit.t('ui.version', { v: VERSION })),
  );
}

export function loadingScreen(kit: Kit, tipKey: string | null): HTMLElement {
  return h(
    'div',
    'sk-screen sk-loading',
    h('div', 'sk-logo', 'SHIKHAR'),
    kit.flags(),
    h('div', 'sk-shimmer', h('i')),
    h('p', 'sk-sub', kit.t('ui.loading')),
    tipKey ? h('p', 'sk-tip', h('b', '', kit.t('ui.tip')), h('span', '', kit.t(tipKey))) : null,
  );
}

export function pauseScreen(kit: Kit, modals: Modals, settings: SettingsUi): HTMLElement {
  const flow = kit.ctx.flow;
  const confirm = () =>
    modals.push(() =>
      dialog(
        kit,
        kit.t('ui.pause.abandonTitle'),
        'sk-confirm',
        () => modals.pop(),
        h('p', '', kit.t('ui.pause.abandonBody')),
        h(
          'div',
          'sk-actions',
          kit.button({ action: 'abandon-cancel', label: kit.t('ui.cancel'), sound: 'uiBack', onTap: () => modals.pop() }),
          kit.button({
            action: 'abandon-confirm',
            label: kit.t('ui.pause.abandonYes'),
            className: 'sk-primary',
            onTap: () => {
              modals.clear();
              void flow.abandonRun();
            },
          }),
        ),
      ),
    );
  return h(
    'div',
    'sk-screen sk-dim sk-center',
    h(
      'section',
      'sk-panel sk-pause',
      h('div', 'sk-heading', h('h2', '', kit.t('ui.pause.title')), kit.flags()),
      kit.button({ action: 'resume', label: kit.t('ui.pause.resume'), className: 'sk-primary sk-big', onTap: () => flow.resume() }),
      h(
        'div',
        'sk-actions',
        kit.button({ action: 'settings', icon: 'gear', label: kit.t('ui.settings'), onTap: () => settings.openSettings() }),
        kit.button({ action: 'abandon', label: kit.t('ui.pause.abandon'), onTap: confirm }),
      ),
      h('p', 'sk-help', iconEl('hand'), h('span', '', kit.t('ui.pause.controls'))),
    ),
  );
}
