/** Shared helpers every screen uses: text, sound, buttons, modal panels. */
import type { CharacterId, ExpressionId, GameContext, NpcId, RouteId, SfxId } from '../core/types';
import { drawnFace, ridge } from './art';
import { h, iconEl, type Child } from './dom';
import type { IconName } from './icons';
import { formatNumber, prettifyId } from './logic';
import { sayLine, type CampView, type Line } from '../meta';
import type { PartyUi } from './party';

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

interface FaceJob {
  id: CharacterId | NpcId;
  size: number;
  expression?: ExpressionId;
  /** Where the picture goes; none when it is only being made ahead of time. */
  frame: HTMLElement | null;
}

export class Kit {
  /** The last thing used was a mouse or a keyboard, not a finger. */
  keyboard = false;
  private known = new Set<string>();
  private jobs: FaceJob[] = [];
  private jobWait = 0;
  private lastTick = 0;
  /** Route whose vista the loading screen shows; null means the way back to camp. */
  loadingRoute: RouteId | null = null;
  /** The screens of playing together, once they have been loaded. */
  party: PartyUi | null = null;

  constructor(readonly ctx: GameContext) {}

  /** True when motion should be cut down to plain fades. */
  get calm(): boolean {
    return this.ctx.save.data.settings.reduceMotion === true;
  }

  t(key: string, params?: Record<string, string | number>): string {
    return this.ctx.i18n.t(key, params);
  }

  /** Text owned by another module: never show a raw key on screen. */
  name(key: string, fallbackId?: string): string {
    if (this.ctx.i18n.has(key)) return this.ctx.i18n.t(key);
    return fallbackId === undefined ? '' : prettifyId(fallbackId);
  }

  /** What the camp shows of the meta layer, for today. Builds lists and saves: once per redraw at most. */
  campView(): CampView | null {
    const { progress } = this.ctx;
    return progress ? progress.camp(progress.today()) : null;
  }

  /** Under this name a picture is known: it changes with what the climbers wear. */
  private faceKey(id: CharacterId | NpcId, size: number, expression = ''): string {
    const worn = this.ctx.progress?.equipped;
    return `${id}|${size}|${expression}|${worn ? `${worn.jacket ?? ''}/${worn.pack ?? ''}/${worn.hat ?? ''}` : ''}`;
  }

  /** A sentence the meta layer put together. */
  line(line: Line): string {
    return sayLine(line, (key, params) => this.t(key, params), (n) => this.num(n));
  }

  num(value: number): string {
    return formatNumber(value);
  }

  prefs(): UiPrefs {
    return this.ctx.save.module<UiPrefs>('ui', { sprintToggle: false });
  }

  play(id: SfxId, volume = 1, pitch = 1): void {
    this.ctx.audio.play(id, volume === 1 && pitch === 1 ? undefined : { volume, pitch });
  }

  /** The small click of a counter, a slider step or a card going by. Never a buzz. */
  tick(volume = 1): void {
    const now = performance.now();
    if (now - this.lastTick < 55) return;
    this.lastTick = now;
    this.play('uiTick', volume);
  }

  haptic(ms: number | number[] = 10): void {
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
    const chip = h('div', 'sk-chip sk-stones', iconEl('stone'), h('b', 'sk-num', this.num(value)));
    chip.setAttribute('aria-label', `${this.t('ui.stones')}: ${value}`);
    return chip;
  }

  /** The five prayer-flag colours, kept for moments that earn them. */
  flags(): HTMLElement {
    const flags = h('div', 'sk-flags', h('i'), h('i'), h('i'), h('i'), h('i'));
    flags.setAttribute('aria-hidden', 'true');
    return flags;
  }

  heading(level: 'h1' | 'h2', text: string): HTMLElement {
    return h('div', 'sk-heading', h(level, '', text), ridge());
  }

  /** Picture of a climber or camp character: the real figure when it can be had, else drawn. */
  portraitUrl(id: CharacterId | NpcId, size = 160, expression?: ExpressionId): string | null {
    try {
      return this.ctx.player.getPortrait?.(id, { size, expression }) ?? null;
    } catch (error) {
      console.warn('[ui] portrait failed', error);
      return null;
    }
  }

  /**
   * A framed picture. One that has not been made yet costs a moment (a whole figure is built
   * for it), so at camp it is queued and drawn one per frame instead of holding up the screen.
   */
  portrait(id: CharacterId | NpcId, className = '', size = 160): HTMLElement {
    const frame = h('span', `sk-portrait ${className}`);
    const state = this.ctx.flow.state;
    if ((state === 'camp' || state === 'menu') && !this.known.has(this.faceKey(id, size))) this.jobs.push({ id, size, frame });
    else this.fillFrame(frame, id, this.portraitUrl(id, size));
    return frame;
  }

  private fillFrame(frame: HTMLElement, id: CharacterId | NpcId, url: string | null): void {
    if (!url) {
      frame.innerHTML = drawnFace(id);
      return;
    }
    const img = h('img');
    img.src = url;
    img.alt = '';
    img.draggable = false;
    frame.replaceChildren(img);
  }

  /** Asks for a picture that will be wanted later (the run cannot make its own). */
  prepareFace(id: CharacterId, size: number, expression?: ExpressionId): void {
    if (!this.known.has(this.faceKey(id, size, expression))) this.jobs.push({ id, size, expression, frame: null });
  }

  /** Makes at most one waiting picture. Called once a frame at camp. */
  drawNextFace(): void {
    if (this.jobs.length === 0 || this.jobWait-- > 0) return;
    // What is on screen comes first; what is only being prepared waits for quiet frames.
    let at = this.jobs.findIndex((job) => job.frame?.isConnected);
    if (at < 0) {
      this.jobs = this.jobs.filter((job) => job.frame === null);
      at = 0;
      if (this.jobs.length === 0) return;
      this.jobWait = 12;
    }
    const [job] = this.jobs.splice(at, 1);
    const url = this.portraitUrl(job.id, job.size, job.expression);
    if (url) this.known.add(this.faceKey(job.id, job.size, job.expression));
    if (job.frame) this.fillFrame(job.frame, job.id, url);
  }

  /** Runs a number up to its value. Ends exactly on `to`, and at once when motion is reduced. */
  countUp(element: HTMLElement, from: number, to: number, format: (n: number) => string, ms = 700, delay = 0): void {
    if (this.calm || from === to) {
      element.textContent = format(to);
      return;
    }
    let shown = format(from);
    element.textContent = shown;
    const start = performance.now() + delay;
    const step = (now: number) => {
      if (!element.isConnected && now > start + 100) return;
      const k = Math.max(0, Math.min(1, (now - start) / ms));
      const text = format(k === 1 ? to : from + (to - from) * (1 - Math.pow(1 - k, 3)));
      if (text !== shown) {
        shown = text;
        element.textContent = text;
        this.tick(0.4);
      }
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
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
    /** Heard when a panel is closed by tapping beside it. */
    private closed?: () => void,
  ) {}

  get open(): boolean {
    return this.stack.length > 0;
  }

  /** Only the top panel is drawn; glass over glass would be hard to read and cost twice. */
  private stackUp(): void {
    this.stack.forEach((modal, i) => modal.layer.classList.toggle('is-under', i < this.stack.length - 1));
    this.changed();
  }

  /** `light` panels also close with a tap beside them. */
  push(build: () => Child, onClose?: () => void, light = false): void {
    const layer = h('div', 'sk-modal');
    if (light) {
      layer.addEventListener('click', (e) => {
        if (e.target !== layer) return;
        this.closed?.();
        this.pop();
      });
    }
    const content = build();
    if (content) layer.append(content);
    this.host.append(layer);
    this.stack.push({ layer, build, onClose });
    this.stackUp();
  }

  pop(): void {
    const modal = this.stack.pop();
    if (!modal) return;
    modal.layer.remove();
    modal.onClose?.();
    this.stackUp();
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
    kit.heading('h2', title),
    kit.button({ action: 'close', icon: 'close', aria: kit.t('ui.close'), className: 'sk-round', sound: 'uiClose', onTap: onClose }),
  );
  const panel = h('section', `sk-glass sk-dialog ${className}`, head, ...body);
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-label', title);
  return panel;
}
