/**
 * The whole route on one canvas, start on the left and pass on the right: used by the large
 * map during a run and by the preview at camp. Drag pans, pinch and wheel zoom.
 */
import { freeCanvas, pixelRatio, type Ctx2D } from './canvas';
import type { Live, RouteMap } from './live';
import { StripView, HALF_WIDTH } from './projection';
import { BIOME_COLOUR, isReached, nextCheckpoint } from './route';
import { FriendPictures, trailX } from './small';
import { Sprites, stamp, stampTurned, type Sprite } from './sprites';
import { MAX_TEAM } from './team';
import { HUNTING, STRIKING } from './threats';

export type Words = (key: string, params?: Record<string, string | number>) => string;

/** Names of landmarks appear from this zoom on. */
const NAMES_FROM = 1.9;

export class RouteStrip {
  readonly canvas = document.createElement('canvas');
  readonly view = new StripView();
  /** Something changed that the next `draw` must show even if nothing moves. */
  dirty = true;
  /** Called after a drag, pinch or wheel, for whoever draws on demand. */
  onMove: () => void = () => {};
  private g = this.canvas.getContext('2d', { alpha: false }) as Ctx2D;
  private ratio = 1;
  private sprites: Sprites | null = null;
  private friends: FriendPictures | null = null;
  private labels = new Map<string, Sprite>();
  private pointers = new Map<number, { x: number; y: number }>();
  private observer: ResizeObserver | null = null;
  private tagX = new Float32Array(MAX_TEAM);
  private tagLane = new Uint8Array(MAX_TEAM);
  private w = 0;
  private h = 0;
  private length = 0;

  constructor(private words: Words, private language: () => string) {
    const { canvas } = this;
    canvas.className = 'sk-map-strip';
    const passive = { passive: true };
    canvas.addEventListener('pointerdown', (e) => this.down(e), passive);
    canvas.addEventListener('pointermove', (e) => this.move(e), passive);
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) canvas.addEventListener(type, (e) => this.pointers.delete(e.pointerId), passive);
    // Not passive, and only on this canvas: inside the portfolio's frame the outer page would scroll with the wheel.
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.wheel(e.offsetX, e.offsetY, e.deltaY);
    }, { passive: false });
    if (typeof ResizeObserver !== 'undefined') {
      // Tells the size without asking the page for its layout.
      this.observer = new ResizeObserver((entries) => {
        const box = entries[entries.length - 1].contentRect;
        this.resize(Math.round(box.width), Math.round(box.height));
      });
      this.observer.observe(canvas);
    }
  }

  resize(w: number, h: number): void {
    if (w < 20 || h < 20) return;
    const ratio = pixelRatio();
    if (w === this.w && h === this.h && ratio === this.ratio && this.sprites) return;
    this.w = w;
    this.h = h;
    this.ratio = ratio;
    this.canvas.width = Math.round(w * ratio);
    this.canvas.height = Math.round(h * ratio);
    this.sprites = new Sprites(ratio, h > 260 ? 1.45 : 1);
    this.friends = new FriendPictures(this.sprites);
    this.labels.clear();
    if (this.length) this.view.setup(w, h, this.length);
    this.dirty = true;
    this.onMove();
  }

  /** The language or a font has changed. */
  relabel(): void {
    this.labels.clear();
    this.friends?.redraw();
    this.dirty = true;
    this.onMove();
  }

  setRoute(length: number): void {
    this.length = length;
    if (this.w) this.view.setup(this.w, this.h, length);
    this.dirty = true;
  }

  whole(): void {
    this.view.fit();
    this.changed();
  }

  centre(x: number, z: number): void {
    this.view.centre(x, z);
    this.changed();
  }

  wheel(x: number, y: number, delta: number): void {
    this.view.zoomAt(x, y, Math.exp(-Math.max(-160, Math.min(160, delta)) * 0.0022));
    this.changed();
  }

  private changed(): void {
    this.dirty = true;
    this.onMove();
  }

  private down(e: PointerEvent): void {
    if (this.pointers.size >= 2) return;
    this.pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      /* the pointer is already gone */
    }
  }

  private move(e: PointerEvent): void {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    const { offsetX: x, offsetY: y } = e;
    if (this.pointers.size === 1) this.view.pan(x - p.x, y - p.y);
    else {
      for (const [id, o] of this.pointers) {
        if (id === e.pointerId) continue;
        const before = Math.hypot(p.x - o.x, p.y - o.y);
        const after = Math.hypot(x - o.x, y - o.y);
        this.view.pan((x - p.x) / 2, (y - p.y) / 2);
        if (before > 8 && after > 8) this.view.zoomAt((x + o.x) / 2, (y + o.y) / 2, after / before);
      }
    }
    p.x = x;
    p.y = y;
    this.changed();
  }

  private label(text: string, colour?: string, bar?: string, size = 14): Sprite {
    const key = `${text}|${colour ?? ''}|${bar ?? ''}|${size}`;
    let sprite = this.labels.get(key);
    // Names of friends come and go; the rest is a fixed small set.
    if (this.labels.size > 90) this.labels.clear();
    if (!sprite) this.labels.set(key, (sprite = this.sprites!.label(text, { size, colour, bar })));
    return sprite;
  }

  draw(map: RouteMap, live: Live | null): void {
    const { g, view, sprites, ratio, w, h, words } = this;
    if (!sprites || !this.w) return;
    this.dirty = false;
    const { painted, checkpoints, landmarks, plan } = map;
    const goal = checkpoints[checkpoints.length - 1];
    const u = sprites.size;

    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.fillStyle = '#1a242d';
    g.fillRect(0, 0, w, h);
    // The painted picture has "ahead" up; a quarter turn lays it down. See projection.ts.
    const across = view.scale * view.stretch;
    g.setTransform(
      0, (across / painted.scale) * ratio,
      (-view.scale / painted.scale) * ratio, 0,
      view.toX(painted.zTop) * ratio, (view.oy - HALF_WIDTH * across) * ratio,
    );
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'medium';
    g.drawImage(painted.canvas, 0, 0);
    g.setTransform(ratio, 0, 0, ratio, 0, 0);

    // The trail, sharp at every zoom; what has been walked is gold.
    const walked = live ? (live.summit ? goal.z : Math.min(goal.z, live.walked)) : 0;
    this.trail(map, 0, goal.z, 'rgba(16, 12, 8, 0.8)', 7 * u);
    this.trail(map, 0, goal.z, '#fff3cf', 3.4 * u);
    if (walked > 2) this.trail(map, 0, walked, '#ff9d1f', 3.8 * u);

    // Stage by stage.
    const stageIndex = live?.stageIndex ?? -1;
    for (let i = 0; i < plan.stages.length; i++) {
      const stage = plan.stages[i];
      const x0 = view.toX(stage.zStart);
      const x1 = view.toX(stage.zEnd);
      if (x1 < 0 || x0 > w) continue;
      if (i > 0) {
        g.strokeStyle = 'rgba(11, 16, 22, 0.75)';
        g.lineWidth = 1.5;
        g.setLineDash([5, 4]);
        g.beginPath();
        g.moveTo(x0, 0);
        g.lineTo(x0, h);
        g.stroke();
        g.setLineDash([]);
      }
      const name = this.label(words(`biome.${stage.biome}.name`), '#fff8e8', BIOME_COLOUR[stage.biome], 16);
      // Kept in sight while any part of the stage is.
      const lo = Math.max(x0, 0) + name.w / 2 + 6;
      const hi = Math.min(x1, w) - name.w / 2 - 6;
      const mid = (Math.max(x0, 0) + Math.min(x1, w)) / 2;
      if (hi >= lo - 12) stamp(g, name, Math.max(lo, Math.min(hi, mid)), 6 + name.h / 2);
    }

    const named = view.zoom >= NAMES_FROM;
    for (const l of landmarks) {
      const x = view.toX(l.z);
      if (x < -60 || x > w + 60) continue;
      const y = view.toY(l.x);
      stamp(g, sprites.landmarks[l.kind], x, y);
      if (named) stamp(g, this.label(words(`map.${l.kind}`), '#e8e2d0', undefined, 12), x, y + 17 * u);
    }

    // The ground the yeti keeps, and the pass behind it.
    const bx = view.toX(map.boss.z);
    const by = view.toY(map.boss.x);
    g.strokeStyle = live?.bossGone ? 'rgba(196, 206, 214, 0.8)' : '#ff4a2b';
    g.fillStyle = live?.bossGone ? 'rgba(93, 106, 117, 0.25)' : 'rgba(255, 74, 43, 0.28)';
    g.lineWidth = 1.6;
    g.setLineDash([3, 3]);
    g.beginPath();
    g.ellipse(bx, by, Math.max(9, 26 * view.scale), Math.max(12, 26 * across), 0, 0, 6.284);
    g.fill();
    g.stroke();
    g.setLineDash([]);
    const bossY = by - Math.max(24 * u, 26 * across * 0.7);
    stamp(g, live?.bossGone ? sprites.bossGone : sprites.boss, bx - 8, Math.max(46 * u, bossY));
    if (named) stamp(g, this.label(words('map.keeper'), '#ffb8a6', undefined, 13), bx - 8, Math.max(46 * u, bossY) + 23 * u);

    if (live) for (const d of live.dangers.marks) {
      const x = view.toX(d.z);
      if (x < -60 || x > w + 60) continue;
      const y = view.toY(d.x);
      stamp(g, sprites.danger, x, y);
      if (d.setPiece || named) {
        const key = d.setPiece ? `map.piece.${d.kind}` : `hazard.${d.kind}.name`;
        const text = words(key);
        if (text !== key) stamp(g, this.label(text, '#ffd9a0', undefined, 12), x, y - 17 * u);
      }
    }

    // Start, checkpoints, destination.
    const base = view.toY(trailX(map, 0));
    stamp(g, sprites.camp, view.toX(0) - 4, base - 6);
    // At the start the hero's ring lies over the camp: the name steps below it.
    const ring = live !== null && Math.abs(view.toX(live.z) - view.toX(0)) < 40 * u ? view.toY(live.x) - base : -99;
    this.under(words('map.start'), view.toX(0), base + (Math.abs(ring) < 40 * u ? Math.max(18 * u, ring + 29 * u) : 18 * u), '#ffe2a3');
    const next = live ? nextCheckpoint(checkpoints, stageIndex) : -1;
    checkpoints.forEach((c, i) => {
      const x = view.toX(c.z);
      if (x < -80 || x > w + 80) return;
      const y = view.toY(c.x);
      const done = live !== null && isReached(i, stageIndex, live.summit);
      if (c.final) {
        stamp(g, sprites.goal, x + 6, y - 10);
        this.under(words('map.goal'), x, y + 20 * u, '#ffe2a3');
        return;
      }
      stamp(g, done ? sprites.flagDone : i === next ? sprites.flagNext : sprites.flag, x + 7 * u, y - 12 * u);
      this.under(words('map.checkpoint', { n: i + 1 }), x, y + 17 * u, done ? '#a5e4b7' : '#ffe2a3');
    });
    if (!live) return;

    if (live.lastFall !== null) {
      const x = view.toX(live.lastFall);
      const y = view.toY(trailX(map, live.lastFall)) + 12 * u;
      stamp(g, sprites.cairn, x, y);
      if (named) stamp(g, this.label(words('map.lastFall'), '#dccbff', undefined, 12), x, y + 19 * u);
    }

    const { marks, count } = live.threats;
    for (let i = 0; i < count; i++) {
      const t = marks[i];
      stamp(g, t.boss ? sprites.boss : t.level === STRIKING ? sprites.enemyStrike : t.level === HUNTING ? sprites.enemy : sprites.enemyKnown, view.toX(t.z), view.toY(t.x));
    }

    const hx = view.toX(live.z);
    const hy = view.toY(live.x);
    // Names stand in lanes along the bottom, each tied to its friend by a line, so that
    // friends walking side by side stay readable.
    const { team } = live;
    for (let i = 0; i < team.count; i++) {
      const mate = team.mates[i];
      const tag = this.tagOf(i, live);
      const x = view.toX(mate.z);
      const y = view.toY(mate.x);
      const hx1 = Math.max(tag.w / 2 + 3, Math.min(w - tag.w / 2 - 3, x));
      let lane = 0;
      for (let k = 0; k < i; k++) {
        if (this.tagLane[k] !== lane || Math.abs(this.tagX[k] - hx1) > (this.tagOf(k, live).w + tag.w) / 2 + 3) continue;
        lane++;
        k = -1;
      }
      this.tagLane[i] = lane;
      this.tagX[i] = hx1;
      const ty = h - 5 - tag.h / 2 - lane * (tag.h + 3);
      g.strokeStyle = mate.colour;
      g.lineWidth = 1.8;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(hx1, ty);
      g.stroke();
      stamp(g, tag, hx1, ty);
    }
    for (let i = 0; i < team.count; i++) stamp(g, this.friends!.get(live, i), view.toX(team.mates[i].z), view.toY(team.mates[i].x));

    // A ring finds the eye when the whole route is in view.
    g.strokeStyle = '#ffffff';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(hx, hy, (live.calm ? 15 : 14 + 2.5 * Math.sin(live.now * 4)) * u, 0, 6.284);
    g.stroke();
    stampTurned(g, live.down ? sprites.heroDown : sprites.hero, hx, hy, view.turn(live.facing), ratio);
  }

  private tagOf(i: number, live: Live): Sprite {
    const mate = live.team.mates[i];
    return this.label(mate.downed ? this.words('map.down', { name: mate.name }) : mate.name, mate.downed ? '#ffb09c' : '#ffffff', mate.colour, 14);
  }

  /** A caption below a mark, pushed back inside at the ends of the strip. */
  private under(text: string, x: number, y: number, colour: string): void {
    const tag = this.label(text, colour, undefined, 13);
    if (x < -tag.w || x > this.w + tag.w) return;
    const inside = x > 0 && x < this.w ? Math.max(tag.w / 2 + 3, Math.min(this.w - tag.w / 2 - 3, x)) : x;
    stamp(this.g, tag, inside, Math.min(this.h - tag.h / 2 - 2, y));
  }

  private trail(map: RouteMap, from: number, to: number, colour: string, width: number): void {
    const { g, view } = this;
    const { trail, trailStep } = map.painted;
    g.lineJoin = g.lineCap = 'round';
    g.strokeStyle = colour;
    g.lineWidth = width;
    g.beginPath();
    // A point every few pixels is enough.
    const step = Math.max(1, Math.round(5 / (view.scale * trailStep)));
    let started = false;
    for (let i = Math.floor(from / trailStep); i * trailStep < to && i < trail.length; i += step) {
      const x = view.toX(i * trailStep);
      const y = view.toY(trail[i]);
      if (started) g.lineTo(x, y);
      else g.moveTo(x, y);
      started = true;
    }
    g.lineTo(view.toX(to), view.toY(trailX(map, to)));
    g.stroke();
  }

  /** Makes sure the letters are there before they are drawn into pictures. */
  async loadFonts(): Promise<void> {
    if (!document.fonts?.load) return;
    const text = this.language() === 'hi' ? 'अआपड़ाव' : 'Abc';
    await Promise.all([document.fonts.load("700 14px 'Khand'", text), document.fonts.load("600 14px 'Mukta'", text)]).catch(() => []);
    this.relabel();
  }

  dispose(): void {
    this.observer?.disconnect();
    this.labels.clear();
    freeCanvas(this.canvas);
  }
}
