/** Pure UI logic: no DOM, no game modules. Everything here is unit tested. */
import type { GameState } from '../core/types';

/** Whether glass panels blur what is behind them. 'auto' never does on phones and tablets. */
export function blurWanted(setting: 'auto' | 'on' | 'off', handheld: boolean): boolean {
  return setting === 'auto' ? !handheld : setting === 'on';
}

/** How far a row follows a finger that pulls past its end: less and less, never beyond `limit`. */
export function rubberBand(pull: number, limit: number): number {
  if (!(limit > 0) || !Number.isFinite(pull)) return 0;
  return (pull * limit) / (Math.abs(pull) + limit);
}

/** The card a drag let go at `position` should come to rest on (px, px per ms). */
export function restingIndex(position: number, velocity: number, pitch: number, count: number): number {
  if (!(pitch > 0) || count < 1) return 0;
  // Where a native fling of this speed would roughly run out.
  const landing = position + velocity * 180;
  return Math.max(0, Math.min(count - 1, Math.round(landing / pitch)));
}

/** Pulls a slider value onto a nearby mark. */
export function snapTo(value: number, marks: readonly number[], reach: number): number {
  for (const mark of marks) if (Math.abs(value - mark) <= reach + 1e-9) return mark;
  return value;
}

export const JOYSTICK_RADIUS = 60;
export const JOYSTICK_DEAD_ZONE = 0.14;

export interface StickVector {
  /** Input values, -1..1; y positive = forward (up the screen). */
  x: number;
  y: number;
  /** Knob offset in CSS px, clamped to the radius. */
  knobX: number;
  knobY: number;
}

/** Turns a thumb offset (screen px, y down) into move input. */
export function joystickVector(dx: number, dy: number, radius = JOYSTICK_RADIUS, deadZone = JOYSTICK_DEAD_ZONE): StickVector {
  const length = Math.hypot(dx, dy);
  if (!(length > 0) || !(radius > 0)) return { x: 0, y: 0, knobX: 0, knobY: 0 };
  const ux = dx / length;
  const uy = dy / length;
  const reach = Math.min(length, radius);
  const amount = Math.max(0, (reach / radius - deadZone) / (1 - deadZone));
  return { x: ux * amount || 0, y: -uy * amount || 0, knobX: ux * reach, knobY: uy * reach };
}

export interface EdgeInsets {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface ArrowPlacement {
  onScreen: boolean;
  /** Screen position in CSS px: the point itself when on screen, else on the edge box. */
  x: number;
  y: number;
  /** Radians, 0 = pointing right, clockwise (CSS rotation). */
  angle: number;
}

/**
 * Places a marker for a point given in camera space (x right, y up, z towards
 * the viewer, so points in front have z < 0).
 */
export function projectThreat(
  cx: number,
  cy: number,
  cz: number,
  tanHalfFovY: number,
  aspect: number,
  width: number,
  height: number,
  insets: EdgeInsets,
  out: ArrowPlacement = { onScreen: false, x: 0, y: 0, angle: 0 },
): ArrowPlacement {
  const front = cz < -0.01;
  if (front) {
    const nx = cx / (-cz * tanHalfFovY * aspect);
    const ny = cy / (-cz * tanHalfFovY);
    if (Math.abs(nx) <= 1 && Math.abs(ny) <= 1) {
      out.onScreen = true;
      out.x = ((nx + 1) / 2) * width;
      out.y = ((1 - ny) / 2) * height;
      out.angle = 0;
      return out;
    }
  }
  let dx = cx;
  let dy = -cy;
  // Behind the camera: what is behind the hero reads as "down" on screen.
  if (!front) dy = Math.max(Math.abs(cz), Math.abs(dy));
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) dy = 1;
  const minX = insets.left;
  const maxX = width - insets.right;
  const minY = insets.top;
  const maxY = height - insets.bottom;
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;
  const halfW = (maxX - minX) / 2;
  const halfH = (maxY - minY) / 2;
  const scale = Math.min(halfW / Math.max(Math.abs(dx), 1e-6), halfH / Math.max(Math.abs(dy), 1e-6));
  out.onScreen = false;
  out.x = midX + dx * scale;
  out.y = midY + dy * scale;
  out.angle = Math.atan2(dy, dx);
  return out;
}

export function formatTime(seconds: number): string {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** Indian digit grouping (1,00,000); digits stay Latin in both languages. */
export function formatNumber(value: number): string {
  const n = Math.max(0, Math.floor(Number.isFinite(value) ? value : 0));
  const text = String(n);
  if (text.length <= 3) return text;
  const head = text.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${head},${text.slice(-3)}`;
}

export function percent(value: number, max: number): number {
  if (!(max > 0)) return 0;
  return Math.max(0, Math.min(100, Math.ceil((value / max) * 100)));
}

export function difficultyPips(difficulty: number): number {
  return Math.max(1, Math.min(5, Math.ceil(difficulty * 5)));
}

/** "route.route1.name" style keys that nobody registered become readable words. */
export function prettifyId(id: string): string {
  const words = id
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([a-zA-Z])(\d)/g, '$1 $2')
    .split(/[\s._-]+/)
    .filter(Boolean);
  return words.map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
}

export type BackAction = 'closePanel' | 'pause' | 'resume' | 'toMenu' | 'toCamp' | 'declineRevive' | 'swallow' | 'exit';

export interface BackContext {
  state: GameState;
  phase: 'none' | 'reviveOffer' | 'results';
  panelOpen: boolean;
  /** A rewarded ad or a flow transition is in flight. */
  busy: boolean;
}

/** What the Android back button (or Escape outside a run) does. 'exit' leaves the event unhandled. */
export function backAction({ state, phase, panelOpen, busy }: BackContext): BackAction {
  if (panelOpen) return 'closePanel';
  if (busy) return 'swallow';
  switch (state) {
    case 'run':
      return 'pause';
    case 'paused':
      return 'resume';
    case 'camp':
      return 'toMenu';
    case 'menu':
      return 'exit';
    case 'runOver':
      if (phase === 'reviveOffer') return 'declineRevive';
      return phase === 'results' ? 'toCamp' : 'swallow';
    default:
      return 'swallow';
  }
}

export const TUTORIAL_STEPS = ['move', 'look', 'sprint', 'jump', 'attack', 'dodge', 'tea', 'meters'] as const;
export type TutorialStep = (typeof TUTORIAL_STEPS)[number];

/** How much of each action has to be done before the coach mark moves on. */
export const TUTORIAL_GOALS: Record<TutorialStep, number> = {
  move: 1.0, // seconds of walking
  look: 140, // px dragged
  sprint: 0.6, // seconds of sprinting
  jump: 1,
  attack: 1,
  dodge: 1,
  tea: 1,
  meters: 1, // the "Got it" tap
};

export class TutorialProgress {
  index = 0;
  private amount = 0;

  get step(): TutorialStep | null {
    return TUTORIAL_STEPS[this.index] ?? null;
  }

  get done(): boolean {
    return this.index >= TUTORIAL_STEPS.length;
  }

  /** Records progress; only the current step counts. Returns true when it advanced. */
  record(step: TutorialStep, amount = 1): boolean {
    if (step !== this.step) return false;
    this.amount += amount;
    if (this.amount < TUTORIAL_GOALS[step]) return false;
    this.index++;
    this.amount = 0;
    return true;
  }

  skip(): void {
    this.index = TUTORIAL_STEPS.length;
  }
}

/**
 * CSS rotation for the hit glow, from camera-space x (right) and z (towards the
 * viewer) of the attacker relative to the hero: right = 0, ahead = up.
 */
export function hitAngle(attackerX: number, attackerZ: number, heroX: number, heroZ: number): number {
  return Math.atan2(attackerZ - heroZ, attackerX - heroX);
}

/** Damage that trickles in every second has its own tint and must not strobe the screen. */
export function flashesOnDamage(source: string, amount: number): boolean {
  return amount >= 1 && source !== 'cold' && source !== 'exhaustion';
}

/**
 * Whether a living creature gets a HUD marker. Off screen: anything alerted or
 * within the climber's sense radius. On screen the creature speaks for itself,
 * except a leopard still stalking, which is nearly impossible to see.
 */
export function wantsThreatMarker(kind: string, alerted: boolean, sensed: boolean, onScreen: boolean): boolean {
  if (!alerted && !sensed) return false;
  if (!onScreen) return true;
  return !alerted && kind === 'leopard';
}
