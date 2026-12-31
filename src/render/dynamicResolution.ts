/**
 * Picks an internal resolution scale from measured frame times.
 *
 * Changing the scale reallocates render targets, so it moves in coarse steps
 * with a cooldown, and a step up that immediately had to be undone makes the
 * next attempt wait longer. Pure logic: no clock, no WebGL.
 */
export class DynamicResolution {
  scale = 1;
  /** True when the floor is reached and frames are still slow: expensive extras should go. */
  overloaded = false;

  private average = 0;
  private cooldown = 0;
  private goodTime = 0;
  private slowTime = 0;
  private raiseDelay = 4;
  private sinceRaise = Infinity;

  constructor(
    readonly min = 0.6,
    readonly step = 0.1,
  ) {}

  reset(): void {
    this.scale = 1;
    this.overloaded = false;
    this.average = 0;
    this.cooldown = 0;
    this.goodTime = 0;
    this.slowTime = 0;
    this.raiseDelay = 4;
    this.sinceRaise = Infinity;
  }

  /**
   * @param frameMs time between two presented frames
   * @param targetMs frame time of the current cap
   * @returns true when `scale` changed
   */
  update(frameMs: number, targetMs: number): boolean {
    // A tab switch, an ad or a level build is not a sign of a slow GPU.
    if (!(frameMs > 0) || frameMs > 250) return false;
    const seconds = frameMs / 1000;
    this.average = this.average === 0 ? frameMs : this.average + (frameMs - this.average) * Math.min(1, seconds * 3);
    this.cooldown -= seconds;
    this.sinceRaise += seconds;

    const slow = this.average > targetMs * 1.15;
    const good = this.average < targetMs * 1.05;
    this.slowTime = slow ? this.slowTime + seconds : 0;
    this.goodTime = good ? this.goodTime + seconds : 0;
    if (this.cooldown > 0) return false;

    if (this.slowTime > 0.6) {
      if (this.scale > this.min + 1e-6) {
        if (this.sinceRaise < 5) this.raiseDelay = Math.min(60, this.raiseDelay * 2);
        // Far too slow: take two steps at once.
        const steps = this.average > targetMs * 1.6 ? 2 : 1;
        this.set(this.scale - this.step * steps);
        this.cooldown = 1.2;
        this.slowTime = 0;
        return true;
      }
      if (this.slowTime > 4) this.overloaded = true;
    }
    if (this.goodTime > this.raiseDelay && this.scale < 1) {
      this.set(this.scale + this.step);
      this.cooldown = 1.5;
      this.goodTime = 0;
      this.sinceRaise = 0;
      return true;
    }
    return false;
  }

  private set(value: number): void {
    this.scale = Math.round(Math.min(1, Math.max(this.min, value)) * 100) / 100;
  }
}
