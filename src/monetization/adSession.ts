/**
 * One full-screen ad on screen. Turns the SDK's events, which can arrive in any
 * order or not at all, into a promise that settles exactly once and an
 * `onClosed` call that happens exactly once.
 */
export type AdEvent = 'rewarded' | 'dismissed' | 'failed';

export interface AdOutcome {
  /** False only when the ad never appeared. */
  shown: boolean;
  rewarded: boolean;
}

export interface AdSessionOptions {
  /** The promise settles by this time even if the ad is still up. */
  settleByMs: number;
  /** How long after a dismissal to wait for a reward that is still in flight. */
  rewardGraceMs: number;
  /** After this the ad is presumed gone and the session is closed. */
  abandonMs: number;
  /** How long after the app is in front again to wait for the dismissal event. */
  returnGraceMs: number;
  onClosed(): void;
  /** A reward that arrived after the promise had already said "not earned". */
  onLateReward(): void;
}

export class AdSession {
  readonly result: Promise<AdOutcome>;
  private resolve!: (outcome: AdOutcome) => void;
  private settled: AdOutcome | null = null;
  private closed = false;
  private rewarded = false;
  private dismissed = false;
  private lateRewardGiven = false;
  private timers: ReturnType<typeof setTimeout>[] = [];

  constructor(private options: AdSessionOptions) {
    this.result = new Promise((resolve) => (this.resolve = resolve));
    this.after(options.settleByMs, () => this.settle(true));
    this.after(options.abandonMs, () => this.finish(true));
  }

  get isOpen(): boolean {
    return !this.closed;
  }

  handle(event: AdEvent): void {
    if (event === 'rewarded') {
      this.rewarded = true;
      if (this.settled && !this.settled.rewarded && this.settled.shown && !this.lateRewardGiven) {
        this.lateRewardGiven = true;
        this.options.onLateReward();
      }
      if (this.dismissed && !this.closed) this.finish(true);
      return;
    }
    if (this.closed) return;
    if (event === 'failed') {
      this.finish(this.rewarded);
      return;
    }
    if (this.dismissed) return;
    this.dismissed = true;
    if (this.rewarded || this.options.rewardGraceMs <= 0) this.finish(true);
    else this.after(this.options.rewardGraceMs, () => this.finish(true));
  }

  /** The game is in front again, so the ad is gone even if its event got lost. */
  appReturned(): void {
    if (!this.closed) this.after(this.options.returnGraceMs, () => this.finish(true));
  }

  /** The player is touching the game. Only meaningful once the promise has settled. */
  userInteracted(): void {
    if (this.settled) this.finish(true);
  }

  private settle(shown: boolean): void {
    if (this.settled) return;
    this.settled = { shown, rewarded: this.rewarded };
    this.resolve(this.settled);
  }

  private finish(shown: boolean): void {
    if (this.closed) return;
    this.closed = true;
    for (const timer of this.timers) clearTimeout(timer);
    this.timers = [];
    this.settle(shown);
    this.options.onClosed();
  }

  private after(ms: number, fn: () => void): void {
    this.timers.push(setTimeout(fn, ms));
  }
}
