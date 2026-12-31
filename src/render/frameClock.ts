/**
 * What the device says about its speed: whether the browser calls on every screen
 * refresh, and how long the graphics chip works, where a browser tells.
 */

/**
 * Watches `requestAnimationFrame`. While the graphics chip keeps up, callbacks arrive at
 * every refresh, also at the ones the game leaves out at 30 frames per second; when it
 * falls behind, refreshes go missing. Pure apart from `start`.
 */
export class RefreshWatch {
  /** Milliseconds between two refreshes of this screen. */
  period = 1000 / 60;
  private last = 0;
  private shortest = Infinity;
  private seen = 0;
  private calls = 0;
  private gaps = 0;
  private handle = 0;

  /** One callback at `now` (milliseconds). */
  tick(now: number): void {
    const gap = now - this.last;
    this.last = now;
    if (!(gap > 2) || gap > 500) return;
    // The refresh period is the usual shortest gap; looked at again every second or so,
    // because phones change their refresh rate.
    if (gap < this.shortest) this.shortest = gap;
    if (++this.seen >= 60) {
      this.period = Math.min(34, Math.max(this.shortest, this.period * 0.5));
      this.shortest = Infinity;
      this.seen = 0;
    }
    this.calls++;
    if (gap > this.period * 1.6) this.gaps++;
  }

  /** Since the last call: did every refresh call, with at least one to spare? */
  take(): boolean {
    const unhurried = this.calls >= 2 && this.gaps === 0;
    this.calls = this.gaps = 0;
    return unhurried;
  }

  start(): void {
    if (this.handle || typeof requestAnimationFrame !== 'function') return;
    const step = (now: number) => {
      this.handle = requestAnimationFrame(step);
      this.tick(now);
    };
    this.handle = requestAnimationFrame(step);
  }

  stop(): void {
    if (this.handle) cancelAnimationFrame(this.handle);
    this.handle = 0;
  }
}

interface TimerExtension {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

const EVERY = 15;

/** Times one frame in fifteen on the graphics chip. `ms` stays 0 where that is not possible. */
export class GpuClock {
  ms = 0;
  private readonly extension: TimerExtension | null;
  private query: WebGLQuery | null = null;
  private running = false;
  private waiting = false;
  private frames = 0;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.extension = gl.getExtension('EXT_disjoint_timer_query_webgl2') as TimerExtension | null;
  }

  begin(): void {
    const { gl, extension } = this;
    if (!extension) return;
    if (this.waiting && this.query) {
      if (!gl.getQueryParameter(this.query, gl.QUERY_RESULT_AVAILABLE)) return;
      this.waiting = false;
      const ms = Number(gl.getQueryParameter(this.query, gl.QUERY_RESULT)) / 1e6;
      const usable = !gl.getParameter(extension.GPU_DISJOINT_EXT) && ms > 0.05 && ms < 400;
      if (usable) this.ms = this.ms > 0 ? this.ms + (ms - this.ms) * 0.4 : ms;
    }
    if (++this.frames < EVERY) return;
    this.frames = 0;
    this.query ??= gl.createQuery();
    if (!this.query) return;
    gl.beginQuery(extension.TIME_ELAPSED_EXT, this.query);
    this.running = true;
  }

  end(): void {
    if (!this.running || !this.extension) return;
    this.gl.endQuery(this.extension.TIME_ELAPSED_EXT);
    this.running = false;
    this.waiting = true;
  }

  /** The picture just changed size or content: the old number means nothing. */
  reset(lost = false): void {
    this.ms = 0;
    if (!lost) return;
    this.query = null;
    this.running = this.waiting = false;
  }
}
