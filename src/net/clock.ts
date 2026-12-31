/** The clock that all players share: the host's. */

/** Largest correction per second of play, so that nothing on screen jumps. */
const SLEW = 0.05;
const KEEP = 12;

export class SharedClock {
  private offset = 0;
  private target = 0;
  private known = false;
  private readonly samples: { rtt: number; offset: number }[] = [];
  private last: number;

  /** `local` is any steadily rising count of milliseconds. */
  constructor(private readonly local: () => number, private readonly master: boolean) {
    this.last = local();
    // The host's clock starts near zero, so that times fit 32 bits for weeks.
    this.offset = this.target = master ? -this.last : 0;
    this.known = master;
  }

  get synced(): boolean {
    return this.known;
  }

  now(): number {
    return Math.max(0, this.local() + this.offset);
  }

  /** The other clock said `remote` halfway through a round trip that ended now. */
  sample(rtt: number, remote: number): void {
    if (this.master) return;
    this.samples.push({ rtt, offset: remote + rtt / 2 - this.local() });
    if (this.samples.length > KEEP) this.samples.shift();
    // The quickest round trip has the least room for error.
    let best = this.samples[0];
    for (const s of this.samples) if (s.rtt < best.rtt) best = s;
    this.target = best.offset;
    if (!this.known || Math.abs(this.target - this.offset) > 400) {
      this.offset = this.target;
      this.known = true;
    }
  }

  /** Moves gently towards the best estimate. */
  update(): void {
    const at = this.local();
    const step = Math.max(0, at - this.last) * SLEW;
    this.last = at;
    const error = this.target - this.offset;
    this.offset += Math.abs(error) <= step ? error : Math.sign(error) * step;
  }

  /** Forgets old measurements when the route changes. */
  reset(): void {
    this.samples.length = 0;
  }
}
