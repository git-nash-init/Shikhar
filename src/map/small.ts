/** The small map: one blit of the painted ground and a handful of stamps. Allocates nothing. */
import { pixelRatio, type Ctx2D } from './canvas';
import type { Live, RouteMap } from './live';
import { SmallView, pictureX, pictureY, smallTurn, toEdge, type EdgePoint } from './projection';
import { nextCheckpoint } from './route';
import { Sprites, stamp, stampTurned, type Sprite } from './sprites';
import { MAX_TEAM } from './team';
import { HUNTING, KNOWN, STRIKING } from './threats';

/** Marks keep this far from the rim; the line of text lies along the bottom. */
const INSET = 11;
const textStrip = (h: number) => (h > 150 ? 27 : 20);

export class FriendPictures {
  private looks = new Int32Array(MAX_TEAM).fill(-1);
  private up: (Sprite | null)[] = new Array(MAX_TEAM).fill(null);
  private down: (Sprite | null)[] = new Array(MAX_TEAM).fill(null);

  constructor(private sprites: Sprites) {}

  get(live: Live, i: number): Sprite {
    const mate = live.team.mates[i];
    if (this.looks[i] !== mate.look) {
      this.looks[i] = mate.look;
      this.up[i] = this.sprites.friend(mate.colour, mate.initial, false);
      this.down[i] = this.sprites.friend(mate.colour, mate.initial, true);
    }
    return (mate.downed ? this.down[i] : this.up[i])!;
  }

  redraw(): void {
    this.looks.fill(-1);
  }
}

export class SmallMap {
  readonly view = new SmallView();
  private g: Ctx2D;
  private ratio = 1;
  private sprites!: Sprites;
  friends!: FriendPictures;
  private edge: EdgePoint = { x: 0, y: 0, off: false, angle: 0 };

  constructor(readonly canvas: HTMLCanvasElement) {
    // Opaque: the browser need not blend it with the game picture.
    this.g = canvas.getContext('2d', { alpha: false }) as Ctx2D;
  }

  resize(w: number, h: number): void {
    const ratio = pixelRatio();
    if (this.sprites && this.view.w === w && this.view.h === h && this.ratio === ratio) return;
    this.ratio = ratio;
    this.canvas.width = Math.round(w * ratio);
    this.canvas.height = Math.round(h * ratio);
    this.view.resize(w, h);
    this.sprites = new Sprites(ratio, h > 150 ? 1.4 : h < 104 ? 0.92 : 1);
    this.friends = new FriendPictures(this.sprites);
  }

  draw(map: RouteMap, live: Live): void {
    const { g, view, sprites, ratio, edge } = this;
    const { w, h } = view;
    const strip = textStrip(h);
    const { painted } = map;
    view.follow(live.x, live.z);
    const k = painted.scale / view.scale;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.globalAlpha = 1;
    g.fillStyle = '#27323a';
    g.fillRect(0, 0, w, h);
    g.drawImage(painted.canvas, pictureX(painted, view.worldX(0)), pictureY(painted, view.worldZ(0)), w * k, h * k, 0, 0, w, h);

    const hx = view.toX(live.x);
    const hy = view.toY(live.z);

    const { landmarks, checkpoints } = map;
    for (let i = 0; i < landmarks.length; i++) {
      const y = view.toY(landmarks[i].z);
      if (y < -10) break;
      if (y > h + 10) continue;
      stamp(g, sprites.landmarks[landmarks[i].kind], view.toX(landmarks[i].x), y);
    }
    if (live.z < 80) stamp(g, sprites.camp, view.toX(painted.trail[0]), view.toY(-3));
    const dangers = live.dangers.marks;
    for (let i = 0; i < dangers.length; i++) {
      const y = view.toY(dangers[i].z);
      if (y > -10 && y < h + 10) stamp(g, sprites.danger, view.toX(dangers[i].x), y);
    }
    if (live.lastFall !== null) {
      const y = view.toY(live.lastFall);
      if (y > -10 && y < h + 10) stamp(g, sprites.cairn, view.toX(trailX(map, live.lastFall)) + 9, y);
    }

    // Checkpoints: the one just passed stays behind, the next one waits at the top until it is in sight.
    const next = nextCheckpoint(checkpoints, live.stageIndex);
    if (next > 0) {
      const y = view.toY(checkpoints[next - 1].z);
      if (y < h + 16) stamp(g, sprites.flagDone, view.toX(checkpoints[next - 1].x) + 7, y - 11);
    }
    const goal = checkpoints[next];
    const gx = view.toX(goal.x);
    const gy = view.toY(goal.z);
    if (gy >= 20) {
      if (goal.final) stamp(g, sprites.goal, gx, gy - 8);
      else stamp(g, sprites.flagNext, gx + 8, gy - 13);
    }

    // Where danger comes from: a light on the rim, before the creature itself is on the screen.
    const { marks, count } = live.threats;
    if (live.threats.worst >= HUNTING) {
      const beat = live.calm ? 0.8 : 0.62 + 0.38 * Math.sin(live.now * 7.5);
      for (let i = 0; i < count; i++) {
        const t = marks[i];
        if (t.level < HUNTING) continue;
        // Far outside the window, so the point found lies on the rim itself.
        const far = 400 / Math.max(1, t.distance);
        toEdge(hx, hy, hx - (t.x - live.x) * view.scale * far, hy - (t.z - live.z) * view.scale * far, w, h, 0, 0, edge);
        g.globalAlpha = t.level === STRIKING ? Math.min(1, beat + 0.25) : beat * 0.85;
        stamp(g, sprites.glow, edge.x, edge.y);
      }
      g.globalAlpha = 1;
    }

    const { team } = live;
    for (let i = 0; i < team.count; i++) {
      const mate = team.mates[i];
      toEdge(hx, hy, view.toX(mate.x), view.toY(mate.z), w, h, INSET + 9, strip + 14, edge);
      // The arrow leads: the disc stands just inside of it.
      const { x, y } = edge;
      const lead = 12 * sprites.size;
      if (edge.off) stampTurned(g, sprites.friendArrow, x + Math.sin(edge.angle) * lead, y - Math.cos(edge.angle) * lead, edge.angle, ratio);
      stamp(g, this.friends.get(live, i), x, y);
    }

    for (let i = 0; i < count; i++) {
      const t = marks[i];
      toEdge(hx, hy, view.toX(t.x), view.toY(t.z), w, h, INSET - 2, strip + 6, edge);
      if (edge.off) {
        if (t.level > KNOWN) stampTurned(g, sprites.enemyArrow, edge.x, edge.y, edge.angle, ratio);
        continue;
      }
      stamp(g, t.boss ? sprites.boss : t.level === STRIKING ? sprites.enemyStrike : t.level === HUNTING ? sprites.enemy : sprites.enemyKnown, edge.x, edge.y);
    }

    // The way on lies on the very rim, in a notch of its own, so that no friend walking ahead covers it.
    if (gy < 20) {
      toEdge(hx, hy, gx, gy, w, h, INSET - 1, strip + 6, edge);
      stampTurned(g, sprites.goalArrow, edge.x, edge.y, edge.angle, ratio);
    }

    stampTurned(g, live.down ? sprites.heroDown : sprites.hero, hx, hy, smallTurn(live.facing), ratio);
  }
}

/** The trail's x at z, from the painted table. */
export function trailX(map: RouteMap, z: number): number {
  const { trail, trailStep } = map.painted;
  const f = Math.max(0, Math.min(trail.length - 1.001, z / trailStep));
  const i = Math.floor(f);
  return trail[i] + (trail[i + 1] - trail[i]) * (f - i);
}
