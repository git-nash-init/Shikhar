import type { InputAction } from './types';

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
  /** False while menus are open; movement reads as zero. */
  enabled = true;

  private pressed = new Set<InputAction>();
  private keys = new Set<string>();
  private touchMoveX = 0;
  private touchMoveY = 0;
  private touchSprint = false;

  /** Touch joystick writes here (values -1..1). */
  setMove(x: number, y: number): void {
    this.touchMoveX = x;
    this.touchMoveY = y;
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
    this.lookDX = 0;
    this.lookDY = 0;
    this.refreshMove();
  }

  /** Wires keyboard and mouse. Call once. */
  attachDesktop(target: HTMLElement): void {
    const keyActions: Record<string, InputAction> = {
      Space: 'jump',
      KeyJ: 'attack',
      KeyK: 'dodge',
      KeyE: 'interact',
      Digit1: 'flare',
      Digit2: 'tea',
      Digit3: 'lantern',
      Escape: 'pause',
    };
    window.addEventListener('keydown', (event) => {
      if (event.repeat) return;
      this.keys.add(event.code);
      const action = keyActions[event.code];
      if (action) this.press(action);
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
    let dragging = false;
    target.addEventListener('mousedown', (event) => {
      if (event.button === 0) dragging = true;
    });
    window.addEventListener('mouseup', () => {
      dragging = false;
    });
    window.addEventListener('mousemove', (event) => {
      if (dragging) this.addLook(event.movementX, event.movementY);
    });
  }

  private refreshMove(): void {
    const k = this.keys;
    let x = this.touchMoveX;
    let y = this.touchMoveY;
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
