import type { InputAction } from './types';

/** A captured mouse moves further than a thumb: 1000 px turn about 135 degrees at sensitivity 1. */
const MOUSE_GAIN = 0.45;
const clampStep = (v: number): number => Math.max(-250, Math.min(250, v));

/**
 * One shared input state. The UI's touch controls write into it; the hero,
 * gameplay and flow read from it. Keyboard and mouse are wired here so the
 * game is playable on desktop and from automated tests.
 *
 * Ownership of actions: the hero consumes jump, attack and dodge; gameplay
 * consumes interact, flare, tea and lantern; the flow consumes pause.
 */
export class InputState {
  /** Strafe, -1 (left) .. 1 (right). */
  moveX = 0;
  /** Forward, -1 (back) .. 1 (forward). */
  moveY = 0;
  /** Camera look deltas in CSS pixels, accumulated until consumed. */
  lookDX = 0;
  lookDY = 0;
  sprint = false;
  /** Keep walking forward with no thumb on the stick; the view steers. Set by the stick's lock or the R key. */
  walkLock = false;
  /** Which half of the screen a look finger uses; follows the left-handed setting. */
  lookOnLeft = false;
  private on = true;
  /** False while menus are open; the mouse pointer is given back then. */
  get enabled(): boolean {
    return this.on;
  }

  set enabled(on: boolean) {
    if (on === this.on) return;
    this.on = on;
    if (!on) this.release();
    // Back from a menu by a click: carry on with the mouse if it was in use.
    else if (this.wanted) this.capture();
  }

  /** The page's mouse pointer is captured and turns the view directly. */
  mouseLook = false;
  /** The player uses the mouse to look, so take it again after a menu. */
  private wanted = false;
  private canCapture = false;
  private surface: HTMLElement | null = null;
  private lostAt = -1e9;

  private pressed = new Set<InputAction>();
  private keys = new Set<string>();
  private touchMoveX = 0;
  private touchMoveY = 0;
  private touchSprint = false;
  private lookPointers = new Set<number>();

  /** A finger rests on the looking half of the screen, moving or not. */
  get lookHeld(): boolean {
    return this.lookPointers.size > 0;
  }

  /** Touch joystick writes here (values -1..1). */
  setMove(x: number, y: number): void {
    this.touchMoveX = x;
    this.touchMoveY = y;
    this.refreshMove();
  }

  setWalkLock(on: boolean): void {
    if (on === this.walkLock) return;
    this.walkLock = on;
    this.refreshMove();
  }

  setSprint(on: boolean): void {
    this.touchSprint = on;
    this.refreshMove();
  }

  addLook(dx: number, dy: number): void {
    this.lookDX += dx;
    this.lookDY += dy;
  }

  /** Returns and clears the accumulated look delta. */
  consumeLook(out: { x: number; y: number }): { x: number; y: number } {
    out.x = this.lookDX;
    out.y = this.lookDY;
    this.lookDX = 0;
    this.lookDY = 0;
    return out;
  }

  /** Queues a one-shot action (button tap, key press). */
  press(action: InputAction): void {
    this.pressed.add(action);
  }

  /** True once per press. */
  consume(action: InputAction): boolean {
    if (!this.pressed.has(action)) return false;
    this.pressed.delete(action);
    return this.enabled || action === 'pause';
  }

  /** Drops every queued action and stops movement (state changes). */
  reset(): void {
    this.pressed.clear();
    this.keys.clear();
    this.touchMoveX = 0;
    this.touchMoveY = 0;
    this.touchSprint = false;
    this.walkLock = false;
    this.lookDX = 0;
    this.lookDY = 0;
    this.lookPointers.clear();
    this.refreshMove();
  }

  /** A finger went down at `x` on a screen `width` wide. Buttons on that half do not count. */
  touchDown(id: number, x: number, width: number, onButton: boolean): void {
    if (!onButton && x < width / 2 === this.lookOnLeft) this.lookPointers.add(id);
  }

  touchUp(id: number): void {
    this.lookPointers.delete(id);
  }

  /** Wires keyboard and mouse, and notes which fingers are down. Call once. */
  attachDesktop(target: HTMLElement): void {
    const keyActions: Record<string, InputAction> = {
      Space: 'jump',
      KeyJ: 'attack',
      KeyK: 'dodge',
      KeyQ: 'dodge',
      KeyE: 'interact',
      KeyF: 'flare',
      Digit1: 'flare',
      Digit2: 'tea',
      Digit3: 'lantern',
      Escape: 'pause',
    };
    window.addEventListener('keydown', (event) => {
      // The page must not scroll under the game.
      if (this.on && (event.code === 'Space' || event.code.startsWith('Arrow'))) event.preventDefault();
      if (event.repeat) return;
      this.keys.add(event.code);
      const action = keyActions[event.code];
      if (action) this.press(action);
      // R keeps the hero walking; R again, or stepping back, hands the walking back.
      if (event.code === 'KeyR' && this.on) this.walkLock = !this.walkLock;
      else if (event.code === 'KeyS' || event.code === 'ArrowDown') this.walkLock = false;
      this.refreshMove();
    });
    window.addEventListener('keyup', (event) => {
      this.keys.delete(event.code);
      this.refreshMove();
    });
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.refreshMove();
    });
    // Seen on the way down to the touch controls, which do the actual looking.
    const passive = { capture: true, passive: true };
    window.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'mouse') return;
      const at = event.target;
      this.touchDown(event.pointerId, event.clientX, window.innerWidth, at instanceof Element && at.closest('button') !== null);
    }, passive);
    const lifted = (event: PointerEvent) => this.touchUp(event.pointerId);
    window.addEventListener('pointerup', lifted, passive);
    window.addEventListener('pointercancel', lifted, passive);
    this.attachMouse(target);
  }

  /**
   * Mouse play. A click on the picture captures the pointer; from then on moving the
   * mouse turns the view, left strikes and right dodges. Esc gives the pointer back,
   * which pauses. Inside another page's frame the pointer is never taken: there,
   * dragging looks around and a plain click strikes.
   */
  private attachMouse(target: HTMLElement): void {
    this.surface = target;
    const mouseFirst = typeof window.matchMedia === 'function' && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    this.canCapture = mouseFirst && window.parent === window && typeof target.requestPointerLock === 'function';
    let downX = 0, downY = 0, downAt = -1e9;
    let dragging = false;
    const onPicture = (at: EventTarget | null) => !(at instanceof Element && at.closest('button, a, input, select, textarea, [role="dialog"]'));
    // With the pointer captured, every button counts, also while another is held.
    window.addEventListener('mousedown', (event) => {
      if (!this.on || !this.mouseLook) return;
      if (event.button === 0) this.press('attack');
      else if (event.button === 2) this.press('dodge');
    }, true);
    // Before that, pointer events: the touch controls cancel the mouse ones that would follow.
    window.addEventListener('pointerdown', (event) => {
      if (event.pointerType !== 'mouse' || !this.on || this.mouseLook || !onPicture(event.target)) return;
      // Inside a frame the keys go to the outer page until this one is focused.
      if (window.parent !== window) window.focus();
      if (event.button === 2) this.press('dodge');
      if (event.button !== 0) return;
      dragging = event.target === target;
      downX = event.clientX;
      downY = event.clientY;
      downAt = event.timeStamp;
    }, true);
    window.addEventListener('pointerup', (event) => {
      const pressed = downAt > 0;
      const click = event.timeStamp - downAt < 250 && Math.hypot(event.clientX - downX, event.clientY - downY) < 5;
      dragging = false;
      if (event.pointerType !== 'mouse' || event.button !== 0) return;
      downAt = -1e9;
      if (!pressed || !this.on || this.mouseLook) return;
      // On release, so the touch controls underneath see the end of this press.
      if (this.canCapture) {
        this.wanted = true;
        this.capture();
      } else if (click && mouseFirst) this.press('attack');
    }, true);
    window.addEventListener('mousemove', (event) => {
      // Browsers now and then report one huge jump right after the pointer is taken.
      if (this.mouseLook) this.addLook(clampStep(event.movementX) * MOUSE_GAIN, clampStep(event.movementY) * MOUSE_GAIN);
      else if (dragging) this.addLook(event.movementX, event.movementY);
    });
    window.addEventListener('contextmenu', (event) => {
      if (this.on && onPicture(event.target)) event.preventDefault();
    });
    document.addEventListener('pointerlockchange', () => {
      const had = this.mouseLook;
      this.mouseLook = document.pointerLockElement === target;
      if (this.mouseLook && !this.on) this.release();
      if (had && !this.mouseLook) {
        dragging = false;
        this.lostAt = performance.now();
        // Taken away by Esc or by leaving the window, not by a menu of ours.
        if (this.on) this.press('pause');
      }
    });
    // Some browsers also deliver the Esc that freed the pointer: one press, one pause.
    window.addEventListener('keydown', (event) => {
      if (event.code === 'Escape' && performance.now() - this.lostAt < 300) event.stopImmediatePropagation();
    }, true);
  }

  private capture(): void {
    if (!this.canCapture || this.mouseLook || !this.surface) return;
    try {
      // Refused without a click, or too soon after Esc: the next click takes it.
      const asked = this.surface.requestPointerLock() as Promise<void> | undefined;
      asked?.catch?.(() => {});
    } catch {
      /* same */
    }
  }

  private release(): void {
    if (this.mouseLook && typeof document !== 'undefined') document.exitPointerLock();
  }

  private refreshMove(): void {
    const k = this.keys;
    let x = this.touchMoveX;
    let y = this.touchMoveY;
    if (this.walkLock) y += 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) x -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) x += 1;
    if (k.has('KeyW') || k.has('ArrowUp')) y += 1;
    if (k.has('KeyS') || k.has('ArrowDown')) y -= 1;
    const length = Math.hypot(x, y);
    if (length > 1) {
      x /= length;
      y /= length;
    }
    this.moveX = x;
    this.moveY = y;
    this.sprint = this.touchSprint || k.has('ShiftLeft') || k.has('ShiftRight');
  }
}
