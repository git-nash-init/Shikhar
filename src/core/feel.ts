import type { FeelApi } from './types';

const MAX_HIT_STOP = 0.18;
const MAX_SLOW_MO = 2.5;
const MIN_SCALE = 0.2;

/**
 * Time control for impact and drama: a hit-stop freezes play for a few
 * hundredths of a second, slow motion stretches a moment. Both act on play
 * time only; the interface, music and the frame loop keep real time.
 */
export class Feel implements FeelApi {
  /** When true (the player's "reduce motion" setting) both effects are ignored. */
  reduced = false;
  /** Playing together: time is shared, so nobody may bend it. */
  shared = false;
  private freeze = 0;
  private slowScale = 1;
  private slowLeft = 0;

  get timeScale(): number {
    if (this.freeze > 0) return 0;
    return this.slowLeft > 0 ? this.slowScale : 1;
  }

  hitStop(seconds: number): void {
    if (this.reduced || this.shared || !(seconds > 0)) return;
    this.freeze = Math.max(this.freeze, Math.min(seconds, MAX_HIT_STOP));
  }

  slowMo(scale: number, seconds: number): void {
    if (this.reduced || this.shared || !(seconds > 0)) return;
    const clamped = Math.min(1, Math.max(MIN_SCALE, scale));
    // A stronger or longer request replaces a weaker one; it never stacks.
    if (this.slowLeft > 0 && clamped > this.slowScale && seconds <= this.slowLeft) return;
    this.slowScale = clamped;
    this.slowLeft = Math.min(seconds, MAX_SLOW_MO);
  }

  /** Ends any effect at once (leaving a run, pausing). */
  reset(): void {
    this.freeze = 0;
    this.slowLeft = 0;
    this.slowScale = 1;
  }

  /** Advances by real seconds and returns the play-time seconds for this frame. */
  step(realDt: number): number {
    if (this.freeze > 0) {
      this.freeze -= realDt;
      return 0;
    }
    if (this.slowLeft > 0) {
      this.slowLeft -= realDt;
      return realDt * this.slowScale;
    }
    return realDt;
  }
}
