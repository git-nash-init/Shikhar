/**
 * Every mark is drawn once into its own little canvas and stamped from then on.
 * Meaning is in the shape first: arrow = me, round = friend, spiked = enemy,
 * flag = checkpoint, triangle with a bar = danger, tower = the pass.
 */
import { newCanvas, type Ctx2D } from './canvas';
import type { LandmarkKind } from './route';

export interface Sprite {
  canvas: HTMLCanvasElement;
  w: number;
  h: number;
}

const INK = '#0b1016';
const PAPER = '#fff8e8';
const RED = '#ff4a2b';
const GOLD = '#ffc93c';

export function stamp(g: Ctx2D, s: Sprite, x: number, y: number): void {
  g.drawImage(s.canvas, x - s.w / 2, y - s.h / 2, s.w, s.h);
}

/** Turned clockwise; `ratio` is the pixel ratio the context is set to. */
export function stampTurned(g: Ctx2D, s: Sprite, x: number, y: number, angle: number, ratio: number): void {
  const c = Math.cos(angle) * ratio;
  const n = Math.sin(angle) * ratio;
  g.setTransform(c, n, -n, c, x * ratio, y * ratio);
  g.drawImage(s.canvas, -s.w / 2, -s.h / 2, s.w, s.h);
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
}

export class Sprites {
  readonly hero: Sprite;
  readonly heroDown: Sprite;
  readonly enemy: Sprite;
  readonly enemyStrike: Sprite;
  readonly enemyKnown: Sprite;
  readonly boss: Sprite;
  readonly bossGone: Sprite;
  readonly enemyArrow: Sprite;
  readonly friendArrow: Sprite;
  readonly glow: Sprite;
  readonly flag: Sprite;
  readonly flagDone: Sprite;
  readonly flagNext: Sprite;
  readonly goal: Sprite;
  readonly goalArrow: Sprite;
  readonly camp: Sprite;
  readonly cairn: Sprite;
  readonly danger: Sprite;
  readonly landmarks: Record<LandmarkKind, Sprite>;

  /** `size` 1 suits a phone; the large map and desktop windows use a little more. */
  constructor(readonly ratio: number, readonly size = 1) {
    this.hero = this.make(24, 24, (g) => heroArrow(g, '#ffffff'));
    this.heroDown = this.make(24, 24, (g) => {
      heroArrow(g, '#8d99a3');
      cross(g, 12, 12, 5, '#ffffff');
    });
    this.enemy = this.make(19, 19, (g) => spikes(g, 9.5, 8.4, RED, PAPER));
    this.enemyStrike = this.make(25, 25, (g) => {
      spikes(g, 12.5, 11.4, PAPER, RED);
      spikes(g, 12.5, 7, RED, RED);
    });
    this.enemyKnown = this.make(17, 17, (g) => spikes(g, 8.5, 7, 'rgba(11, 16, 22, 0.75)', '#ffb09c'));
    this.boss = this.make(30, 30, (g) => horned(g, RED, PAPER));
    this.bossGone = this.make(30, 30, (g) => {
      g.globalAlpha = 0.75;
      horned(g, '#5d6a75', '#c4ced6');
    });
    this.enemyArrow = this.make(18, 18, (g) => chevron(g, RED));
    this.friendArrow = this.make(18, 18, (g) => {
      g.translate(9, 9);
      g.beginPath();
      g.moveTo(0, -7.5);
      g.lineTo(6, 4);
      g.lineTo(-6, 4);
      g.closePath();
      edge(g, PAPER, INK, 2);
    });
    this.glow = this.make(76, 76, (g) => {
      const light = g.createRadialGradient(38, 38, 4, 38, 38, 37);
      light.addColorStop(0, 'rgba(255, 60, 30, 0.95)');
      light.addColorStop(0.45, 'rgba(255, 60, 30, 0.5)');
      light.addColorStop(1, 'rgba(255, 60, 30, 0)');
      g.fillStyle = light;
      g.fillRect(0, 0, 76, 76);
    });
    this.flag = this.make(24, 28, (g) => banner(g, '#e8e2d0', false));
    this.flagNext = this.make(28, 32, (g) => {
      g.scale(28 / 24, 32 / 28);
      banner(g, GOLD, false);
    });
    this.flagDone = this.make(24, 28, (g) => banner(g, '#5fbf83', true));
    this.goal = this.make(32, 36, chorten);
    this.goalArrow = this.make(18, 18, (g) => chevron(g, GOLD));
    this.camp = this.make(28, 24, tent);
    this.cairn = this.make(24, 24, cairn);
    this.danger = this.make(19, 18, warning);
    this.landmarks = {
      bridge: this.make(22, 16, bridge),
      ford: this.make(20, 14, ford),
      ruin: this.make(20, 18, ruin),
      cave: this.make(20, 16, cave),
      fire: this.make(16, 20, fire),
      lake: this.make(18, 18, flake),
    };
  }

  private make(w: number, h: number, draw: (g: Ctx2D) => void): Sprite {
    return makeSprite(w, h, this.ratio, this.size, draw);
  }

  /** A friend: a disc with the first letter of the name; hollow and crossed when down. */
  friend(colour: string, initial: string, downed: boolean): Sprite {
    return this.make(downed ? 26 : 20, downed ? 26 : 20, (g) => {
      const c = downed ? 13 : 10;
      g.beginPath();
      g.arc(c, c, 8, 0, 6.284);
      edge(g, downed ? INK : colour, PAPER, 2.4);
      g.beginPath();
      g.arc(c, c, 9.3, 0, 6.284);
      g.lineWidth = 1;
      g.strokeStyle = INK;
      g.stroke();
      if (downed) {
        // A broken ring and a cross: readable without its colour.
        g.beginPath();
        for (let i = 0; i < 6; i++) {
          g.moveTo(c + Math.cos(i * 1.047) * 11.4, c + Math.sin(i * 1.047) * 11.4);
          g.arc(c, c, 11.4, i * 1.047, i * 1.047 + 0.6);
        }
        g.lineWidth = 2;
        g.strokeStyle = colour;
        g.stroke();
        cross(g, c, c, 4, colour);
        return;
      }
      g.font = "700 12px 'Khand', 'Noto Sans Devanagari', sans-serif";
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.lineJoin = 'round';
      g.lineWidth = 2.6;
      g.strokeStyle = 'rgba(11, 16, 22, 0.85)';
      g.strokeText(initial, c, c + 1);
      g.fillStyle = '#fff';
      g.fillText(initial, c, c + 1);
    });
  }

  /** Words on a dark lozenge, readable over snow and forest alike. */
  label(text: string, opts: { size?: number; colour?: string; bold?: boolean; bar?: string } = {}): Sprite {
    const size = opts.size ?? 13;
    const font = `${opts.bold === false ? 600 : 700} ${size}px ${opts.bold === false ? "'Mukta'" : "'Khand'"}, 'Noto Sans Devanagari', sans-serif`;
    const probe = newCanvas(1, 1).g;
    probe.font = font;
    const wide = Math.ceil(probe.measureText(text).width);
    const bar = opts.bar ? 13 : 0;
    const w = wide + 16 + bar;
    const h = Math.round(size * 1.5);
    return this.make(w, h, (g) => {
      g.beginPath();
      g.roundRect(0.5, 0.5, w - 1, h - 1, h / 2);
      g.fillStyle = 'rgba(9, 14, 20, 0.8)';
      g.fill();
      if (opts.bar) {
        g.beginPath();
        g.arc(12, h / 2, 4.4, 0, 6.284);
        g.fillStyle = opts.bar;
        g.fill();
      }
      g.font = font;
      g.textBaseline = 'middle';
      g.fillStyle = opts.colour ?? '#fff8e8';
      g.fillText(text, 8 + bar, h / 2 + size * 0.09);
    });
  }
}

export function makeSprite(w: number, h: number, ratio: number, size: number, draw: (g: Ctx2D) => void): Sprite {
  const { canvas, g } = newCanvas(Math.ceil(w * size * ratio), Math.ceil(h * size * ratio));
  g.scale(ratio * size, ratio * size);
  g.lineJoin = g.lineCap = 'round';
  draw(g);
  return { canvas, w: w * size, h: h * size };
}

function edge(g: Ctx2D, fill: string, line: string, width: number): void {
  g.lineWidth = width;
  g.strokeStyle = line;
  g.stroke();
  g.fillStyle = fill;
  g.fill();
}

function heroArrow(g: Ctx2D, fill: string): void {
  g.beginPath();
  g.moveTo(12, 2.5);
  g.lineTo(19.5, 20);
  g.lineTo(12, 16);
  g.lineTo(4.5, 20);
  g.closePath();
  edge(g, fill, INK, 4);
}

function cross(g: Ctx2D, x: number, y: number, r: number, colour: string): void {
  g.beginPath();
  g.moveTo(x - r, y - r);
  g.lineTo(x + r, y + r);
  g.moveTo(x + r, y - r);
  g.lineTo(x - r, y + r);
  g.lineWidth = 2.6;
  g.strokeStyle = colour;
  g.stroke();
}

function spikes(g: Ctx2D, c: number, r: number, fill: string, line: string): void {
  g.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const d = i % 2 ? r * 0.52 : r;
    if (i) g.lineTo(c + Math.sin(a) * d, c - Math.cos(a) * d);
    else g.moveTo(c, c - d);
  }
  g.closePath();
  g.lineWidth = 3.4;
  g.strokeStyle = INK;
  g.stroke();
  edge(g, fill, line, 1.5);
}

function chevron(g: Ctx2D, colour: string): void {
  g.translate(9, 9.5);
  g.beginPath();
  g.moveTo(0, -8);
  g.lineTo(7, 5);
  g.lineTo(0, 1.5);
  g.lineTo(-7, 5);
  g.closePath();
  edge(g, colour, INK, 3);
}

function horned(g: Ctx2D, fill: string, line: string): void {
  g.beginPath();
  g.moveTo(3, 4);
  g.quadraticCurveTo(4, 11, 8, 12);
  g.quadraticCurveTo(15, 6, 22, 12);
  g.quadraticCurveTo(26, 11, 27, 4);
  g.quadraticCurveTo(29.5, 13, 24, 17);
  g.quadraticCurveTo(23, 27, 15, 27.5);
  g.quadraticCurveTo(7, 27, 6, 17);
  g.quadraticCurveTo(0.5, 13, 3, 4);
  g.closePath();
  g.lineWidth = 4;
  g.strokeStyle = INK;
  g.stroke();
  edge(g, fill, line, 1.5);
  g.fillStyle = INK;
  g.beginPath();
  g.moveTo(9, 15);
  g.lineTo(13.5, 18);
  g.lineTo(9.5, 19);
  g.moveTo(21, 15);
  g.lineTo(16.5, 18);
  g.lineTo(20.5, 19);
  g.fill();
  g.fillRect(11, 22, 8, 2);
}

function banner(g: Ctx2D, colour: string, tick: boolean): void {
  g.beginPath();
  g.moveTo(7, 26);
  g.lineTo(7, 3);
  g.lineWidth = 5;
  g.strokeStyle = INK;
  g.stroke();
  g.beginPath();
  g.moveTo(7, 3);
  g.lineTo(21.5, 5);
  g.lineTo(18, 9.5);
  g.lineTo(21.5, 14.5);
  g.lineTo(7, 16);
  g.closePath();
  edge(g, colour, INK, 3);
  g.beginPath();
  g.moveTo(7, 26);
  g.lineTo(7, 3);
  g.lineWidth = 2;
  g.strokeStyle = PAPER;
  g.stroke();
  if (!tick) return;
  g.beginPath();
  g.moveTo(9.5, 9.5);
  g.lineTo(12, 12);
  g.lineTo(16.5, 7);
  g.lineWidth = 2.4;
  g.strokeStyle = INK;
  g.stroke();
}

function chorten(g: Ctx2D): void {
  g.beginPath();
  g.moveTo(16, 2);
  g.lineTo(19, 13);
  g.quadraticCurveTo(26, 15, 24, 23);
  g.lineTo(28, 24);
  g.lineTo(28, 33);
  g.lineTo(4, 33);
  g.lineTo(4, 24);
  g.lineTo(8, 23);
  g.quadraticCurveTo(6, 15, 13, 13);
  g.closePath();
  edge(g, PAPER, INK, 4);
  g.fillStyle = GOLD;
  g.beginPath();
  g.moveTo(16, 2);
  g.lineTo(19, 13);
  g.lineTo(13, 13);
  g.fill();
  g.fillRect(4, 24, 24, 2.4);
  g.fillStyle = RED;
  g.fillRect(13.5, 26.5, 5, 6.5);
}

function tent(g: Ctx2D): void {
  g.beginPath();
  g.moveTo(14, 3);
  g.lineTo(26, 21);
  g.lineTo(2, 21);
  g.closePath();
  edge(g, GOLD, INK, 4);
  g.fillStyle = INK;
  g.beginPath();
  g.moveTo(14, 9);
  g.lineTo(18.5, 21);
  g.lineTo(9.5, 21);
  g.fill();
}

function cairn(g: Ctx2D): void {
  for (const [y, w, h] of [[19, 9.5, 3.6], [12.5, 7, 3.2], [6.5, 4.5, 2.8]]) {
    g.beginPath();
    g.ellipse(12, y, w, h, 0, 0, 6.284);
    edge(g, '#cdb7f2', INK, 2.6);
  }
}

function warning(g: Ctx2D): void {
  g.beginPath();
  g.moveTo(9.5, 2);
  g.lineTo(17, 16);
  g.lineTo(2, 16);
  g.closePath();
  edge(g, '#ffb52e', INK, 3);
  g.fillStyle = INK;
  g.fillRect(8.5, 6.5, 2, 5);
  g.fillRect(8.5, 12.7, 2, 2);
}

function bridge(g: Ctx2D): void {
  for (const [colour, width] of [[INK, 5], ['#f0c48a', 2.2]] as const) {
    g.strokeStyle = colour;
    g.lineWidth = width;
    g.beginPath();
    g.moveTo(3, 3);
    g.lineTo(3, 13);
    g.moveTo(19, 3);
    g.lineTo(19, 13);
    g.moveTo(3, 4);
    g.quadraticCurveTo(11, 11, 19, 4);
    g.moveTo(3, 11);
    g.quadraticCurveTo(11, 15, 19, 11);
    g.stroke();
  }
}

function ford(g: Ctx2D): void {
  for (const [colour, width] of [[INK, 4.6], ['#bfe6ff', 2]] as const) {
    g.strokeStyle = colour;
    g.lineWidth = width;
    g.beginPath();
    for (const y of [4.5, 10]) {
      g.moveTo(3, y);
      g.quadraticCurveTo(6.5, y - 4, 10, y);
      g.quadraticCurveTo(13.5, y + 4, 17, y);
    }
    g.stroke();
  }
}

function ruin(g: Ctx2D): void {
  g.beginPath();
  g.rect(3, 5, 4, 10);
  g.rect(9, 9, 3, 6);
  g.rect(14, 3, 3.5, 12);
  g.rect(2, 14, 16, 2);
  edge(g, '#f0dcb4', INK, 3);
}

function cave(g: Ctx2D): void {
  g.beginPath();
  g.moveTo(2, 14);
  g.quadraticCurveTo(3, 2, 10, 2);
  g.quadraticCurveTo(17, 2, 18, 14);
  g.closePath();
  edge(g, '#b9b2aa', INK, 3);
  g.fillStyle = INK;
  g.beginPath();
  g.moveTo(6, 14);
  g.quadraticCurveTo(6.5, 6, 10, 6);
  g.quadraticCurveTo(13.5, 6, 14, 14);
  g.fill();
}

function fire(g: Ctx2D): void {
  g.beginPath();
  g.moveTo(8, 2);
  g.quadraticCurveTo(14, 8, 13, 13);
  g.quadraticCurveTo(12, 17.5, 8, 17.5);
  g.quadraticCurveTo(3, 17.5, 3, 12);
  g.quadraticCurveTo(3.5, 9, 5.5, 8);
  g.quadraticCurveTo(7.5, 7, 8, 2);
  g.closePath();
  edge(g, '#ff9d2e', INK, 3);
  g.fillStyle = '#fff0b0';
  g.beginPath();
  g.ellipse(8, 14, 2.2, 3, 0, 0, 6.284);
  g.fill();
}

function flake(g: Ctx2D): void {
  for (const [colour, width] of [[INK, 5], ['#eaf7ff', 2]] as const) {
    g.strokeStyle = colour;
    g.lineWidth = width;
    g.beginPath();
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI) / 3;
      g.moveTo(9 - Math.sin(a) * 6.5, 9 - Math.cos(a) * 6.5);
      g.lineTo(9 + Math.sin(a) * 6.5, 9 + Math.cos(a) * 6.5);
    }
    g.stroke();
  }
}
