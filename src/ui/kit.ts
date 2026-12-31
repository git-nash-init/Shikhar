/** Shared helpers every screen uses: text, sound, buttons, modal panels. */
import type { GameContext, SfxId } from '../core/types';
import { h, iconEl, type Child } from './dom';
import type { IconName } from './icons';
import { formatNumber, prettifyId } from './logic';

export interface UiPrefs {
  sprintToggle: boolean;
}

export interface ButtonOptions {
  action: string;
  label?: string;
  icon?: IconName;
  /** Accessible name when there is no visible label. */
  aria?: string;
  className?: string;
  sound?: SfxId | null;
  disabled?: boolean;
  onTap: () => void;
}

export class Kit {
  constructor(readonly ctx: GameContext) {}

  t(key: string, params?: Record<string, string | number>): string {
    return this.ctx.i18n.t(key, params);
  }

  /** Text owned by another module: never show a raw key on screen. */
  name(key: string, fallbackId?: string): string {
    if (this.ctx.i18n.has(key)) return this.ctx.i18n.t(key);
    return fallbackId === undefined ? '' : prettifyId(fallbackId);
  }

  num(value: number): string {
    return formatNumber(value);
  }

  prefs(): UiPrefs {
    return this.ctx.save.module<UiPrefs>('ui', { sprintToggle: false });
  }

  play(id: SfxId): void {
    this.ctx.audio.play(id);
  }

  haptic(ms = 10): void {
    if (!this.ctx.save.data.settings.haptics) return;
    const nav = navigator as Navigator & { userActivation?: { hasBeenActive: boolean } };
    if (nav.userActivation && !nav.userActivation.hasBeenActive) return;
    nav.vibrate?.(ms);
  }

  button(options: ButtonOptions): HTMLButtonElement {
    const button = h('button', `sk-btn ${options.className ?? ''}`);
    button.type = 'button';
    button.dataset.action = options.action;
    if (options.icon) button.append(iconEl(options.icon));
    if (options.label) button.append(h('span', 'sk-btn-label', options.label));
    if (options.aria) button.setAttribute('aria-label', options.aria);
    button.disabled = options.disabled === true;
    button.addEventListener('click', (event) => {
      // A mouse click must not leave focus behind, or Space (jump) would press it again.
      if (event.detail > 0) button.blur();
      const sound = options.sound === undefined ? 'uiTap' : options.sound;
      if (sound) this.play(sound);
      this.haptic();
      options.onTap();
    });
    return button;
  }

  stonesChip(value: number): HTMLElement {
    const chip = h('div', 'sk-chip sk-stones', iconEl('stone'), h('b', '', this.num(value)));
    chip.setAttribute('aria-label', `${this.t('ui.stones')}: ${value}`);
    return chip;
  }

  flags(): HTMLElement {
    const flags = h('div', 'sk-flags', h('i'), h('i'), h('i'), h('i'), h('i'));
    flags.setAttribute('aria-hidden', 'true');
    return flags;
  }
}

interface Modal {
  layer: HTMLElement;
  build: () => Child;
  onClose?: () => void;
}

/** A stack of panels drawn over the current screen. */
export class Modals {
  private stack: Modal[] = [];

  constructor(
    private host: HTMLElement,
    private changed: () => void,
  ) {}

  get open(): boolean {
    return this.stack.length > 0;
  }

  push(build: () => Child, onClose?: () => void): void {
    const layer = h('div', 'sk-modal');
    const content = build();
    if (content) layer.append(content);
    this.host.append(layer);
    this.stack.push({ layer, build, onClose });
    this.changed();
  }

  pop(): void {
    const modal = this.stack.pop();
    if (!modal) return;
    modal.layer.remove();
    modal.onClose?.();
    this.changed();
  }

  clear(): void {
    while (this.stack.length) this.pop();
  }

  /** Rebuilds every panel (language or state inside it changed), keeping scroll. */
  refresh(): void {
    for (const modal of this.stack) {
      const scroll = modal.layer.querySelector('.sk-scroll')?.scrollTop ?? 0;
      const content = modal.build();
      modal.layer.replaceChildren();
      if (content) modal.layer.append(content);
      const next = modal.layer.querySelector('.sk-scroll');
      if (next) next.scrollTop = scroll;
      modal.layer.classList.add('is-still');
    }
  }
}

/** A titled panel with a close button, for use inside Modals. */
export function dialog(kit: Kit, title: string, className: string, onClose: () => void, ...body: Child[]): HTMLElement {
  const head = h(
    'header',
    'sk-dialog-head',
    h('div', 'sk-heading', h('h2', '', title), kit.flags()),
    kit.button({ action: 'close', icon: 'close', aria: kit.t('ui.close'), className: 'sk-icon-btn', sound: 'uiBack', onTap: onClose }),
  );
  const panel = h('section', `sk-panel sk-dialog ${className}`, head, ...body);
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-label', title);
  return panel;
}
