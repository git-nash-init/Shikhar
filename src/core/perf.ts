import type { PerfApi, PerfSample } from './types';

const NAMES = ['flow', 'gameplay', 'creatures', 'player', 'world', 'audio', 'ui', 'monetization', 'render'] as const;
const WINDOW_MS = 1000;

/**
 * Measures where each frame's time goes, cheaply enough to leave on: one clock read
 * around each module's update. Numbers are averaged over about a second.
 *
 * `scriptMs` is time spent in the game's own code on the main thread. The graphics chip's
 * work is not visible to a web page; when `frameMs` is well above `scriptMs`, the
 * chip (or the browser's compositing of the interface) is what limits the frame rate.
 */
export class Perf implements PerfApi {
  sample: PerfSample = { fps: 0, frameMs: 0, worstMs: 0, scriptMs: 0, modules: {}, longFrames: 0 };

  private sums: Record<string, number> = {};
  private frames = 0;
  private windowStart = 0;
  private worst = 0;
  private long = 0;
  private script = 0;
  private lastFrame = 0;

  constructor() {
    for (const name of NAMES) this.sums[name] = 0;
  }

  /** Call once at the start of every rendered frame. */
  beginFrame(now: number): void {
    if (this.windowStart === 0) {
      this.windowStart = now;
      this.lastFrame = now;
      return;
    }
    const interval = now - this.lastFrame;
    this.lastFrame = now;
    // A pause, an ad or a tab switch is not a slow frame.
    if (interval > 1000) {
      this.windowStart = now;
      this.frames = 0;
      this.worst = 0;
      this.long = 0;
      this.script = 0;
      for (const name in this.sums) this.sums[name] = 0;
      return;
    }
    this.frames++;
    if (interval > this.worst) this.worst = interval;
    if (interval > 50) this.long++;
    const elapsed = now - this.windowStart;
    if (elapsed < WINDOW_MS) return;
    const modules: Record<string, number> = {};
    for (const name in this.sums) {
      modules[name] = this.sums[name] / this.frames;
      this.sums[name] = 0;
    }
    this.sample = {
      fps: (this.frames * 1000) / elapsed,
      frameMs: elapsed / this.frames,
      worstMs: this.worst,
      scriptMs: this.script / this.frames,
      modules,
      longFrames: this.long,
    };
    this.windowStart = now;
    this.frames = 0;
    this.worst = 0;
    this.long = 0;
    this.script = 0;
  }

  /** Adds the time one module's update took this frame. */
  add(name: string, ms: number): void {
    this.sums[name] = (this.sums[name] ?? 0) + ms;
    this.script += ms;
  }
}
