/**
 * World to map and back. Pure numbers, nothing allocated per call.
 *
 * Seen by someone walking up the valley (+Z ahead, Y up), +X is on the LEFT.
 * Small map: ahead is up, so right on the map is -X. Large map: the same picture
 * turned a quarter clockwise, so ahead is right and +X is up. Neither is mirrored.
 */

/** The picture of a run covers this much to each side of x = 0: the corridor, its bends and the foot of the walls. */
export const HALF_WIDTH = 110;
export const BEFORE_START = 92;
export const BEYOND_END = 92;

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/** The painted picture: ahead is up. */
export interface PictureFrame {
  /** Pixels per metre. */
  scale: number;
  zTop: number;
  zBottom: number;
  width: number;
  height: number;
}

export function pictureFrame(length: number, scale: number): PictureFrame {
  const zTop = length + BEYOND_END;
  const zBottom = -BEFORE_START;
  return { scale, zTop, zBottom, width: Math.round(HALF_WIDTH * 2 * scale), height: Math.round((zTop - zBottom) * scale) };
}

export const pictureX = (f: PictureFrame, x: number) => (HALF_WIDTH - x) * f.scale;
export const pictureY = (f: PictureFrame, z: number) => (f.zTop - z) * f.scale;

/** Share of the small map's height that lies ahead of the hero. */
export const AHEAD = 0.57;

/**
 * The small map: a window that slides along the valley with the hero. Sideways it stops at the
 * picture's edge, so the corridor stays put and the hero's arrow moves within it.
 */
export class SmallView {
  w = 150;
  h = 110;
  /** CSS pixels per metre. */
  scale = 1;
  /** The point of the world at (w / 2, baseY). */
  x = 0;
  z = 0;
  baseY = 68;

  resize(w: number, h: number): void {
    this.w = w;
    this.h = h;
    this.scale = h / metresTall(h);
    this.baseY = Math.round(h * AHEAD);
  }

  follow(x: number, z: number): void {
    const room = Math.max(0, HALF_WIDTH - this.w / 2 / this.scale);
    this.x = clamp(x, -room, room);
    this.z = z;
  }

  toX(x: number): number {
    return this.w / 2 - (x - this.x) * this.scale;
  }

  toY(z: number): number {
    return this.baseY - (z - this.z) * this.scale;
  }

  worldX(px: number): number {
    return this.x - (px - this.w / 2) / this.scale;
  }

  worldZ(py: number): number {
    return this.z - (py - this.baseY) / this.scale;
  }
}

/** A bigger window shows a little more ground, and everything on it larger. */
export function metresTall(h: number): number {
  return 125 + 35 * clamp((h - 110) / 100, 0, 1);
}

/** Size of the small map in CSS pixels for a window. */
export function smallSize(vw: number, vh: number): { w: number; h: number } {
  const h = Math.round(clamp(Math.min(vw, vh) * 0.282, 84, 210));
  return { w: Math.round(h * 1.364), h };
}

/** Turn of an "ahead is up" arrow, clockwise. */
export const smallTurn = (facing: number) => -facing;

const MAX_SCALE = 3.4;
const PAD = 26;

/** The large map: the whole route lies from left to right, stretched sideways to fill the strip. */
export class StripView {
  w = 800;
  h = 180;
  /** CSS pixels per metre along the route. */
  scale = 0.5;
  /** Extra stretch across the route. */
  stretch = 1.6;
  fitScale = 0.5;
  ox = 0;
  oy = 90;
  length = 1200;

  setup(w: number, h: number, length: number): void {
    const keep = this.w === w && this.h === h && this.length === length;
    if (keep && this.fitScale > 0 && this.ready) return;
    this.w = w;
    this.h = h;
    this.length = length;
    this.fitScale = Math.max(0.05, (w - PAD * 2) / Math.max(1, length));
    this.stretch = clamp(h / (HALF_WIDTH * 2 * this.fitScale), 1, 2.6);
    this.ready = true;
    this.fit();
  }

  private ready = false;

  get zoom(): number {
    return this.scale / this.fitScale;
  }

  get maxZoom(): number {
    return Math.max(1, MAX_SCALE / this.fitScale);
  }

  /** The whole route. */
  fit(): void {
    this.scale = this.fitScale;
    this.ox = PAD;
    this.oy = this.h / 2;
    this.limit();
  }

  toX(z: number): number {
    return this.ox + z * this.scale;
  }

  toY(x: number): number {
    return this.oy - x * this.scale * this.stretch;
  }

  worldZ(px: number): number {
    return (px - this.ox) / this.scale;
  }

  worldX(py: number): number {
    return (this.oy - py) / (this.scale * this.stretch);
  }

  pan(dx: number, dy: number): void {
    this.ox += dx;
    this.oy += dy;
    this.limit();
  }

  /** Zooms by a factor and keeps the ground under the given point where it is. */
  zoomAt(px: number, py: number, factor: number): void {
    const z = this.worldZ(px);
    const x = this.worldX(py);
    this.scale = clamp(this.scale * factor, this.fitScale, Math.max(this.fitScale, MAX_SCALE));
    this.ox = px - z * this.scale;
    this.oy = py + x * this.scale * this.stretch;
    this.limit();
  }

  /** Close enough to see the ground around this point. */
  centre(x: number, z: number, zoom = Math.min(3, this.maxZoom)): void {
    this.scale = clamp(this.fitScale * Math.max(zoom, this.zoom), this.fitScale, Math.max(this.fitScale, MAX_SCALE));
    this.ox = this.w / 2 - z * this.scale;
    this.oy = this.h / 2 + x * this.scale * this.stretch;
    this.limit();
  }

  /** The route can never be dragged out of sight. */
  private limit(): void {
    const span = this.length * this.scale;
    this.ox = clamp(this.ox, Math.min(PAD, this.w - PAD - span), PAD);
    const half = HALF_WIDTH * this.scale * this.stretch;
    if (half * 2 <= this.h) this.oy = this.h / 2;
    else this.oy = clamp(this.oy, this.h - half, half);
  }

  /** Turn of an "ahead is up" arrow, clockwise. */
  turn(facing: number): number {
    return Math.atan2(Math.cos(facing), Math.sin(facing) * this.stretch);
  }
}

export interface EdgePoint {
  x: number;
  y: number;
  /** True when the point lay outside and was brought to the edge. */
  off: boolean;
  /** Clockwise from up, from the hero towards the point. */
  angle: number;
}

/**
 * Brings a point into the window: along the line from the hero, up to `inset` from the rim.
 * Points inside stay where they are.
 */
export function toEdge(fromX: number, fromY: number, x: number, y: number, w: number, h: number, inset: number, bottomInset: number, out: EdgePoint): EdgePoint {
  const dx = x - fromX;
  const dy = y - fromY;
  out.angle = Math.atan2(dx, -dy);
  out.x = x;
  out.y = y;
  out.off = x < inset || x > w - inset || y < inset || y > h - bottomInset;
  if (!out.off) return out;
  let t = 1;
  if (dx > 0) t = Math.min(t, (w - inset - fromX) / dx);
  else if (dx < 0) t = Math.min(t, (inset - fromX) / dx);
  if (dy > 0) t = Math.min(t, (h - bottomInset - fromY) / dy);
  else if (dy < 0) t = Math.min(t, (inset - fromY) / dy);
  t = Math.max(0, t);
  out.x = fromX + dx * t;
  out.y = fromY + dy * t;
  return out;
}
