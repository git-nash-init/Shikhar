/**
 * The performance readout: what the frame rate is and where a frame's time goes. Written to
 * be read from a screenshot. It changes its text once a second and costs nothing between.
 */
import { h } from './dom';
import type { Kit } from './kit';

/** Modules in the order they matter when something is slow, with a short name. */
const MODULES: [string, string][] = [
  ['render', 'render'],
  ['world', 'world'],
  ['player', 'player'],
  ['creatures', 'beasts'],
  ['gameplay', 'game'],
  ['audio', 'audio'],
  ['ui', 'ui'],
];
const one = (n: number | undefined) => (n ?? 0).toFixed(1);

export class Readout {
  readonly element = h('div', 'sk-perf');
  private head = h('b');
  private lines = [h('span'), h('span'), h('span'), h('span'), h('span'), h('span')];
  private wait = 0;
  private on = false;
  private chip: string | null = null;
  private asked = typeof location !== 'undefined' && new URLSearchParams(location.search).get('perf') === '1';

  constructor(private kit: Kit) {
    this.element.setAttribute('aria-hidden', 'true');
    this.element.append(this.head, ...this.lines);
  }

  sync(): void {
    const on = this.asked || this.kit.ctx.save.data.settings.showPerf;
    if (on === this.on) return;
    this.on = on;
    this.wait = 0;
    this.element.classList.toggle('is-on', on);
  }

  update(dt: number): void {
    if (!this.on || (this.wait -= dt) > 0) return;
    this.wait = 1;
    const { ctx } = this.kit;
    const s = ctx.perf.sample;
    const stats = ctx.render.getStats();
    const settings = ctx.save.data.settings;
    this.head.textContent = `${Math.round(s.fps)} fps`;
    this.head.className = s.fps >= settings.fpsCap * 0.92 ? 'is-good' : s.fps >= settings.fpsCap * 0.7 ? 'is-fair' : 'is-poor';
    const m = MODULES.map(([id, name]) => `${name} ${one(s.modules[id])}`);
    const text = [
      `frame ${one(s.frameMs)} ms   worst ${Math.round(s.worstMs)}   long ${s.longFrames}`,
      `script ${one(s.scriptMs)} ms of ${one(1000 / (settings.fpsCap >= 60 ? 60 : 30))}`,
      m.slice(0, 4).join('  '),
      m.slice(4).join('  '),
      `${stats.tier}${stats.auto ?? settings.quality === 'auto' ? ' (auto)' : ' (fixed)'}  ${this.size(stats)}  ${stats.drawCalls} calls  ${Math.round(stats.triangles / 1000)}k tris`,
      `${this.graphicsChip()}  blur ${this.element.parentElement?.classList.contains('is-blur') ? 'on' : 'off'}`,
    ];
    for (let i = 0; i < text.length; i++) this.lines[i].textContent = text[i];
  }

  private size(stats: { width?: number; height?: number }): string {
    const canvas = this.kit.ctx.render.renderer?.domElement;
    return `${stats.width ?? canvas?.width ?? 0}x${stats.height ?? canvas?.height ?? 0}`;
  }

  /** The graphics chip's name, asked once: it is what decides how much a phone can draw. */
  private graphicsChip(): string {
    if (this.chip !== null) return this.chip;
    this.chip = '';
    try {
      const gl = this.kit.ctx.render.renderer.getContext();
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
      this.chip = (name.match(/(Mali-[\w ]+|Adreno[^,)]*|PowerVR[^,)]*|Xclipse[^,)]*|Apple[^,)]*|Immortalis[^,)]*)/)?.[1] ?? name).slice(0, 34).trim();
    } catch {
      // The name is a nicety; the numbers above are the point.
    }
    return this.chip;
  }
}
