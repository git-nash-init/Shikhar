/** Web only: the full-screen button, and the "turn your phone" cover for tall screens. */
import { Capacitor } from '@capacitor/core';
import { enterFullscreen, exitFullscreen, fullscreenSupported, isFullscreen } from '../core/fullscreen';
import { h, iconEl } from './dom';
import type { Kit } from './kit';

/** The Android app is always full screen; a browser that cannot do it gets no button. */
export const fullscreenOffered = (): boolean => !Capacitor.isNativePlatform() && fullscreenSupported();

/**
 * Calls `onTap(wanted)`. The first tap anywhere already asks for full screen
 * (core/fullscreen.ts), so what the player wants is judged from how things stood when the
 * finger came down, or the button would undo what its own tap had just done.
 */
export function fullscreenIntent(button: HTMLElement): () => void {
  let was: boolean | null = null;
  button.addEventListener('pointerdown', () => (was = isFullscreen()), { passive: true });
  return () => {
    const leave = was ?? isFullscreen();
    was = null;
    void (leave ? exitFullscreen() : enterFullscreen());
  };
}

export function fullscreenButton(kit: Kit): HTMLElement | null {
  if (!fullscreenOffered()) return null;
  let toggle = () => {};
  const button = kit.button({ action: 'fullscreen', icon: 'expand', className: 'sk-round sk-corner is-second', onTap: () => toggle() });
  toggle = fullscreenIntent(button);
  const show = () => {
    const on = isFullscreen();
    button.setAttribute('aria-label', kit.t(on ? 'ui.fullscreen.exit' : 'ui.fullscreen.enter'));
    button.replaceChildren(iconEl(on ? 'shrink' : 'expand'));
  };
  show();
  watchFullscreen(button, show);
  return button;
}

/** Follows full screen for as long as `element` is in the page. */
export function watchFullscreen(element: HTMLElement, changed: () => void): void {
  const listener = () => {
    if (element.isConnected) changed();
    else document.removeEventListener('fullscreenchange', listener);
  };
  document.addEventListener('fullscreenchange', listener);
}

/** Covers a screen held upright. iPhones cannot be locked to landscape by a page. */
export class RotateCover {
  readonly element = h('div', 'sk-rotate');
  private query = typeof matchMedia === 'function' ? matchMedia('(orientation: portrait) and (pointer: coarse)') : null;
  shown = false;

  constructor(
    private kit: Kit,
    private changed: () => void,
  ) {
    this.query?.addEventListener('change', this.sync);
    this.shown = this.query?.matches === true;
    this.element.classList.toggle('is-on', this.shown);
    this.relabel();
  }

  relabel(): void {
    if (!this.shown) return;
    this.element.replaceChildren(iconEl('phone'), h('h2', '', this.kit.t('ui.rotate.title')), h('p', '', this.kit.t('ui.rotate.body')));
  }

  private sync = (): void => {
    this.shown = this.query?.matches === true;
    this.element.classList.toggle('is-on', this.shown);
    this.relabel();
    this.changed();
  };

  dispose(): void {
    this.query?.removeEventListener('change', this.sync);
  }
}
