/**
 * Touch controls. A full-screen surface takes the joystick (one half) and the
 * look drag (other half); the buttons sit above it, so a touch that starts on
 * a button can never become a drag. Every pointer is tracked by its id.
 *
 * The handlers are passive and only record what the fingers did (`touch-action: none` keeps
 * the browser from scrolling or zooming). What shows on screen is drawn once a frame, in
 * `update`, however many moves a 120 Hz screen sends.
 */
import type { InputAction } from '../core/types';
import { classToggler, h, iconEl, textSetter } from './dom';
import { icon, type IconName } from './icons';
import type { Kit } from './kit';
import { JOYSTICK_RADIUS, joystickVector } from './logic';

/**
 * How far above the stick's middle the thumb must be to arm the walk lock (the lock's own middle is at 118).
 * Well past the stick's rim at 60, so a hard push ahead that is simply let go does not lock.
 */
const LOCK_REACH = 100;

export type ControlId = InputAction | 'sprint';

function capture(element: HTMLElement, pointerId: number): void {
  try {
    element.setPointerCapture(pointerId);
  } catch {
    /* synthetic events have no active pointer */
  }
}

export class TouchControls {
  readonly element = h('div', 'sk-touch');
  private surface = h('div', 'sk-surface');
  private base = h('div', 'sk-stick');
  private knob = h('div', 'sk-knob');
  private compass = h('i', 'sk-stick-dir');
  /** Slide the thumb up onto it and let go: the hero keeps walking. */
  private lock = h('i', 'sk-stick-lock');
  private lockFwd: (on: boolean) => void;
  private lockArmed: (on: boolean) => void;
  private lockHeld: (on: boolean) => void;
  private armed = false;
  private lockShown = false;
  private lockTold = false;
  private actions = h('div', 'sk-actpad');
  private tools = h('div', 'sk-tools');
  private movePointer: number | null = null;
  private originX = 0;
  private originY = 0;
  private knobX = 0;
  private knobY = 0;
  /** The thumb has moved since the knob was last drawn. */
  private knobMoved = false;
  private pushed: (on: boolean) => void;
  private half = 0;
  private looks = new Map<number, { x: number; y: number }>();
  private held = new Map<number, HTMLElement>();
  private sprintPointer: number | null = null;
  private sprintOn = false;
  private buttons = new Map<ControlId, HTMLElement>();
  private toolViews: { id: 'flare' | 'tea' | 'lantern'; text: HTMLElement; shown: number; empty: (on: boolean) => void }[] = [];
  private lanternLit: (on: boolean) => void = () => {};
  private interactShown: string | null = null;
  private interactText: (value: string) => void = () => {};
  private ring: SVGCircleElement | null = null;
  private ringShown = -1;
  private tired: (on: boolean) => void = () => {};

  onPress: (id: ControlId) => void = () => {};
  onLook: (pixels: number) => void = () => {};

  constructor(private kit: Kit) {
    this.compass.innerHTML = '<svg viewBox="0 0 128 128" aria-hidden="true"><path d="M117.700 33a62 62 0 0 1 0 62"/></svg>';
    this.lock.innerHTML = icon('lock');
    this.base.append(this.compass, this.knob, this.lock);
    this.lockFwd = classToggler(this.base, 'is-fwd');
    this.lockArmed = classToggler(this.base, 'is-armed');
    this.lockHeld = classToggler(this.base, 'is-locked');
    const measure = () => (this.half = window.innerWidth / 2);
    window.addEventListener('resize', measure);
    measure();
    this.base.setAttribute('aria-hidden', 'true');
    this.element.append(this.surface, this.base, this.actions, this.tools);
    this.surface.dataset.action = 'touch-surface';
    this.pushed = classToggler(this.base, 'is-pushed');
    this.surface.addEventListener('pointerdown', (e) => this.down(e), { passive: true });
    this.surface.addEventListener('pointermove', (e) => this.move(e), { passive: true });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      this.surface.addEventListener(type, (e) => this.up(e), { passive: true });
    }
    this.build();
  }

  /** (Re)creates the buttons; called again when the language changes. */
  build(): void {
    this.releaseAll();
    this.buttons.clear();
    this.toolViews = [];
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
      this.toolViews.push({ id, text: badge, shown: -1, empty: classToggler(button, 'is-empty') });
      if (id === 'lantern') {
        const lit = classToggler(button, 'is-lit');
        const name = this.kit.t('ui.act.lantern');
        let was: boolean | null = null;
        this.lanternLit = (on) => {
          if (on === was) return;
          was = on;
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
    this.ring = ring.querySelector<SVGCircleElement>('.fill');
    this.ringShown = -1;
    this.tired = classToggler(sprint, 'is-tired');
    const interactLabel = h('span', 'sk-pad-label');
    this.buttons.get('interact')!.append(interactLabel);
    this.interactText = textSetter(interactLabel);
    this.interactShown = null;
  }

  private button(id: ControlId, iconName: IconName, className: string): HTMLElement {
    const label = this.kit.t(`ui.act.${id}`);
    // Interact carries its own, longer label.
    const button = h('button', `sk-pad ${className}`, iconEl(iconName), id === 'interact' || id === 'attack' ? null : h('small', '', label));
    button.type = 'button';
    button.dataset.action = id;
    button.setAttribute('aria-label', label);
    button.addEventListener('pointerdown', (e) => {
      if (this.kit.keyboard) return;
      // A finger is captured by the browser already; a mouse has to be asked for.
      if (e.pointerType === 'mouse') capture(button, e.pointerId);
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
    }, { passive: true });
    const release = (e: PointerEvent) => {
      if (this.held.get(e.pointerId) !== button) return;
      this.held.delete(e.pointerId);
      button.classList.remove('is-down');
      if (e.pointerId === this.sprintPointer) {
        this.sprintPointer = null;
        this.setSprint(false);
      }
    };
    button.addEventListener('pointerup', release, { passive: true });
    button.addEventListener('pointercancel', release, { passive: true });
    button.addEventListener('lostpointercapture', release, { passive: true });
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
    // The press that brought the mouse back: these controls have just gone.
    if (this.kit.keyboard) return;
    if (e.pointerType === 'mouse') capture(this.surface, e.pointerId);
    const leftHalf = e.clientX < this.half;
    // A mouse always looks around (walking is on the keys); a finger picks by half.
    const isMove = e.pointerType !== 'mouse' && leftHalf !== this.kit.ctx.save.data.settings.leftHanded;
    if (isMove) {
      if (this.movePointer !== null) return;
      // A thumb back on the stick takes the walking over again.
      this.kit.ctx.input.setWalkLock(false);
      this.movePointer = e.pointerId;
      this.originX = e.clientX;
      this.originY = e.clientY;
      this.knobX = this.knobY = 0;
      this.knobMoved = true;
      this.base.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
      this.base.classList.add('is-on');
      this.kit.ctx.input.setMove(0, 0);
    } else {
      this.looks.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
  }

  private move(e: PointerEvent): void {
    if (e.pointerId === this.movePointer) {
      const dx = e.clientX - this.originX;
      const dy = e.clientY - this.originY;
      const v = joystickVector(dx, dy);
      // The lock shows once the stick points ahead, and arms when the thumb is on it.
      this.lockFwd(dy < -30 && Math.abs(dx) < -dy);
      this.armed = dy < -LOCK_REACH && Math.abs(dx) < 42;
      this.lockArmed(this.armed);
      this.knobX = v.knobX;
      this.knobY = v.knobY;
      this.knobMoved = true;
      this.kit.ctx.input.setMove(v.x, v.y);
      return;
    }
    const last = this.looks.get(e.pointerId);
    if (!last) return;
    // Positions, not steps: moves the browser merged into this one are already in the distance.
    const dx = e.clientX - last.x;
    const dy = e.clientY - last.y;
    last.x = e.clientX;
    last.y = e.clientY;
    this.kit.ctx.input.addLook(dx, dy);
    this.onLook(Math.abs(dx) + Math.abs(dy));
  }

  private up(e: PointerEvent): void {
    if (e.pointerId === this.movePointer) {
      const lock = this.armed;
      this.movePointer = null;
      this.rest();
      this.pushed(false);
      this.kit.ctx.input.setMove(0, 0);
      if (lock) {
        this.kit.ctx.input.setWalkLock(true);
        this.kit.haptic(18);
        // Said once a run: after that the lit lock on the stick says it.
        if (!this.lockTold) {
          this.lockTold = true;
          this.kit.ctx.events.emit('ui:toast', { key: 'ui.walkLock.on' });
        }
      }
    }
    this.looks.delete(e.pointerId);
  }

  releaseAll(): void {
    this.movePointer = null;
    this.sprintPointer = null;
    this.looks.clear();
    for (const button of this.held.values()) button.classList.remove('is-down');
    this.held.clear();
    this.rest();
    this.pushed(false);
    this.kit.ctx.input.setMove(0, 0);
    this.setSprint(false);
  }

  /** Between touches the stick waits, faintly, where the thumb usually lands. */
  private rest(): void {
    this.base.classList.remove('is-on');
    this.base.style.transform = '';
    this.knobX = this.knobY = 0;
    this.knobMoved = true;
    this.armed = false;
    this.lockFwd(false);
    this.lockArmed(false);
  }

  /** Coach mark ring on one control (or none). */
  highlight(id: ControlId | null): void {
    for (const [key, button] of this.buttons) button.classList.toggle('is-hint', key === id);
  }

  private drawKnob(): void {
    this.knobMoved = false;
    const { knobX: x, knobY: y } = this;
    this.knob.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    const far = x * x + y * y > 26 * 26;
    this.pushed(far);
    if (far) this.compass.style.transform = `rotate(${Math.atan2(y, x).toFixed(2)}rad)`;
  }

  update(): void {
    const run = this.kit.ctx.gameplay.run;
    if (!run) return;
    // The lock can also be set or dropped by a key, so the stick follows the input, not its own memory.
    const locked = this.kit.ctx.input.walkLock;
    if (locked !== this.lockShown) {
      this.lockShown = locked;
      this.lockHeld(locked);
      if (this.movePointer === null) {
        this.knobY = locked ? -JOYSTICK_RADIUS : 0;
        this.knobMoved = true;
      }
    }
    if (this.knobMoved) this.drawKnob();
    for (const view of this.toolViews) {
      const count = Math.max(0, Math.ceil(run.tools?.[view.id] ?? 0));
      if (count !== view.shown) {
        view.shown = count;
        view.text.textContent = String(count);
      }
      view.empty(count === 0 && !(view.id === 'lantern' && run.lanternOn));
    }
    this.lanternLit(run.lanternOn);
    const v = this.kit.ctx.vitals;
    const left = v.maxStamina > 0 ? Math.max(0, Math.min(1, v.stamina / v.maxStamina)) : 0;
    const spent = Math.round((1 - left) * 40);
    if (spent !== this.ringShown) {
      this.ringShown = spent;
      if (this.ring) this.ring.style.strokeDashoffset = String(spent * 2.5);
    }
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
