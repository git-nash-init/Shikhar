/**
 * Touch controls. A full-screen surface takes the joystick (one half) and the
 * look drag (other half); the buttons sit above it, so a touch that starts on
 * a button can never become a drag. Every pointer is tracked by its id.
 */
import type { InputAction } from '../core/types';
import { classToggler, h, iconEl, styleSetter, textSetter } from './dom';
import type { IconName } from './icons';
import type { Kit } from './kit';
import { joystickVector } from './logic';

export type ControlId = InputAction | 'sprint';

export class TouchControls {
  readonly element = h('div', 'sk-touch');
  private surface = h('div', 'sk-surface');
  private base = h('div', 'sk-stick');
  private knob = h('div', 'sk-knob');
  private actions = h('div', 'sk-actpad');
  private tools = h('div', 'sk-tools');
  private movePointer: number | null = null;
  private originX = 0;
  private originY = 0;
  private looks = new Map<number, { x: number; y: number }>();
  private held = new Map<number, HTMLElement>();
  private sprintPointer: number | null = null;
  private sprintOn = false;
  private buttons = new Map<ControlId, HTMLElement>();
  private counts = new Map<string, (value: string) => void>();
  private lanternLit: (on: boolean) => void = () => {};
  private interactShown: string | null = null;
  private interactText: (value: string) => void = () => {};
  private staminaRing: (value: string) => void = () => {};
  private tired: (on: boolean) => void = () => {};
  private empty = new Map<string, (on: boolean) => void>();

  onPress: (id: ControlId) => void = () => {};
  onLook: (pixels: number) => void = () => {};

  constructor(private kit: Kit) {
    this.base.append(h('i', 'sk-stick-dir'), this.knob);
    this.base.setAttribute('aria-hidden', 'true');
    this.element.append(this.surface, this.base, this.actions, this.tools);
    this.surface.dataset.action = 'touch-surface';
    this.surface.addEventListener('pointerdown', (e) => this.down(e));
    this.surface.addEventListener('pointermove', (e) => this.move(e));
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      this.surface.addEventListener(type, (e) => this.up(e));
    }
    // Stops double-tap zoom, long-press menus and scroll while playing.
    for (const type of ['touchstart', 'touchmove', 'touchend'] as const) {
      this.element.addEventListener(type, (e) => e.cancelable && e.preventDefault(), { passive: false });
    }
    this.build();
  }

  /** (Re)creates the buttons; called again when the language changes. */
  build(): void {
    this.releaseAll();
    this.buttons.clear();
    this.counts.clear();
    this.empty.clear();
    this.actions.replaceChildren(
      this.button('attack', 'axe', 'sk-attack'),
      this.button('dodge', 'roll', 'sk-dodge'),
      this.button('jump', 'jump', 'sk-jump'),
      this.button('sprint', 'sprint', 'sk-sprint'),
      this.button('interact', 'hand', 'sk-interact'),
    );
    this.tools.replaceChildren(this.button('flare', 'flare', 'sk-tool'), this.button('tea', 'tea', 'sk-tool'), this.button('lantern', 'lantern', 'sk-tool'));
    for (const id of ['flare', 'tea', 'lantern'] as const) {
      const button = this.buttons.get(id)!;
      const badge = h('b', 'sk-badge');
      button.append(badge);
      this.counts.set(id, textSetter(badge));
      this.empty.set(id, classToggler(button, 'is-empty'));
      if (id === 'lantern') {
        const lit = classToggler(button, 'is-lit');
        const name = this.kit.t('ui.act.lantern');
        this.lanternLit = (on) => {
          lit(on);
          button.setAttribute('aria-label', on ? `${name} (${this.kit.t('ui.lantern.lit')})` : name);
        };
      }
    }
    // Stamina belongs to sprinting, so it is drawn around that button too.
    const sprint = this.buttons.get('sprint')!;
    const ring = h('span', 'sk-ring');
    ring.innerHTML = '<svg viewBox="0 0 64 64" aria-hidden="true"><circle class="track" cx="32" cy="32" r="29.5"/><circle class="fill" pathLength="100" cx="32" cy="32" r="29.5"/></svg>';
    sprint.append(ring);
    this.staminaRing = styleSetter(ring.querySelector<SVGCircleElement>('.fill')!, 'stroke-dashoffset');
    this.tired = classToggler(sprint, 'is-tired');
    const interactLabel = h('span', 'sk-pad-label');
    this.buttons.get('interact')!.append(interactLabel);
    this.interactText = textSetter(interactLabel);
    this.interactShown = null;
  }

  private button(id: ControlId, iconName: IconName, className: string): HTMLElement {
    const label = this.kit.t(`ui.act.${id}`);
    const button = h('button', `sk-pad ${className}`, iconEl(iconName));
    button.type = 'button';
    button.dataset.action = id;
    button.setAttribute('aria-label', label);
    button.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      try {
        button.setPointerCapture(e.pointerId);
      } catch {
        /* synthetic events have no active pointer */
      }
      this.held.set(e.pointerId, button);
      button.classList.add('is-down');
      this.kit.haptic();
      if (id === 'sprint') {
        if (this.kit.prefs().sprintToggle) this.setSprint(!this.sprintOn);
        else {
          this.sprintPointer = e.pointerId;
          this.setSprint(true);
        }
      } else this.kit.ctx.input.press(id);
      this.onPress(id);
    });
    const release = (e: PointerEvent) => {
      if (this.held.get(e.pointerId) !== button) return;
      this.held.delete(e.pointerId);
      button.classList.remove('is-down');
      if (e.pointerId === this.sprintPointer) {
        this.sprintPointer = null;
        this.setSprint(false);
      }
    };
    button.addEventListener('pointerup', release);
    button.addEventListener('pointercancel', release);
    button.addEventListener('lostpointercapture', release);
    this.buttons.set(id, button);
    return button;
  }

  private setSprint(on: boolean): void {
    this.sprintOn = on;
    this.kit.ctx.input.setSprint(on);
    this.buttons.get('sprint')?.classList.toggle('is-on', on);
    this.buttons.get('sprint')?.setAttribute('aria-pressed', String(on));
  }

  private down(e: PointerEvent): void {
    e.preventDefault();
    try {
      this.surface.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic events have no active pointer */
    }
    const leftHalf = e.clientX < window.innerWidth / 2;
    // A mouse always looks around (walking is on the keys); a finger picks by half.
    const isMove = e.pointerType !== 'mouse' && leftHalf !== this.kit.ctx.save.data.settings.leftHanded;
    if (isMove) {
      if (this.movePointer !== null) return;
      this.movePointer = e.pointerId;
      this.originX = e.clientX;
      this.originY = e.clientY;
      this.base.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
      this.knob.style.transform = 'translate(0px, 0px)';
      this.base.classList.add('is-on');
      this.kit.ctx.input.setMove(0, 0);
    } else {
      this.looks.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
  }

  private move(e: PointerEvent): void {
    if (e.pointerId === this.movePointer) {
      const v = joystickVector(e.clientX - this.originX, e.clientY - this.originY);
      this.knob.style.transform = `translate(${v.knobX}px, ${v.knobY}px)`;
      this.base.style.setProperty('--dir', `${Math.atan2(v.knobY, v.knobX)}rad`);
      this.base.classList.toggle('is-pushed', Math.hypot(v.x, v.y) > 0.3);
      this.kit.ctx.input.setMove(v.x, v.y);
      return;
    }
    const last = this.looks.get(e.pointerId);
    if (!last) return;
    const dx = e.clientX - last.x;
    const dy = e.clientY - last.y;
    last.x = e.clientX;
    last.y = e.clientY;
    this.kit.ctx.input.addLook(dx, dy);
    this.onLook(Math.abs(dx) + Math.abs(dy));
  }

  private up(e: PointerEvent): void {
    if (e.pointerId === this.movePointer) {
      this.movePointer = null;
      this.base.classList.remove('is-on', 'is-pushed');
      this.kit.ctx.input.setMove(0, 0);
    }
    this.looks.delete(e.pointerId);
  }

  releaseAll(): void {
    this.movePointer = null;
    this.sprintPointer = null;
    this.looks.clear();
    for (const button of this.held.values()) button.classList.remove('is-down');
    this.held.clear();
    this.base.classList.remove('is-on', 'is-pushed');
    this.kit.ctx.input.setMove(0, 0);
    this.setSprint(false);
  }

  /** Coach mark ring on one control (or none). */
  highlight(id: ControlId | null): void {
    for (const [key, button] of this.buttons) button.classList.toggle('is-hint', key === id);
  }

  update(): void {
    const run = this.kit.ctx.gameplay.run;
    if (!run) return;
    for (const id of ['flare', 'tea', 'lantern'] as const) {
      const count = Math.max(0, Math.ceil(run.tools?.[id] ?? 0));
      this.counts.get(id)?.(String(count));
      this.empty.get(id)?.(count === 0 && !(id === 'lantern' && run.lanternOn));
    }
    this.lanternLit(run.lanternOn);
    const v = this.kit.ctx.vitals;
    const left = v.maxStamina > 0 ? Math.max(0, Math.min(1, v.stamina / v.maxStamina)) : 0;
    this.staminaRing(String(Math.round((1 - left) * 100)));
    this.tired(left < 0.25);
    // Only offered when gameplay says there is something to do here.
    const hint = (this.kit.ctx.gameplay as { interactHint?: string | null }).interactHint || null;
    if (hint !== this.interactShown) {
      this.interactShown = hint;
      const button = this.buttons.get('interact');
      button?.classList.toggle('is-available', hint !== null);
      const text = (hint && this.kit.name(hint)) || this.kit.t('ui.act.interact');
      button?.setAttribute('aria-label', text);
      this.interactText(text);
    }
  }
}
