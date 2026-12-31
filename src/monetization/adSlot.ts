/** Keeps one ad of a kind loaded, retrying with backoff. */
export interface AdSlotOptions {
  /** A loaded ad older than this is thrown away and reloaded. */
  maxAgeMs: number;
  loadTimeoutMs: number;
  retryMinMs: number;
  retryMaxMs: number;
}

export const DEFAULT_SLOT_OPTIONS: AdSlotOptions = {
  // Google expires full-screen ads after an hour.
  maxAgeMs: 55 * 60_000,
  loadTimeoutMs: 60_000,
  retryMinMs: 5_000,
  retryMaxMs: 300_000,
};

export class AdSlot {
  private enabled = false;
  private loading = false;
  private loadedAt: number | null = null;
  private failures = 0;
  private generation = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private load: () => Promise<void>,
    private options: AdSlotOptions = DEFAULT_SLOT_OPTIONS,
  ) {}

  /** True when an ad can be shown right now. A stale one is reloaded instead. */
  get ready(): boolean {
    if (!this.enabled || this.loadedAt === null) return false;
    if (Date.now() - this.loadedAt < this.options.maxAgeMs) return true;
    this.loadedAt = null;
    this.fill();
    return false;
  }

  enable(): void {
    this.enabled = true;
    this.fill();
  }

  disable(): void {
    this.enabled = false;
    this.reset();
  }

  /** The loaded ad was used, or consent changed: get a fresh one. */
  reload(): void {
    this.reset();
    this.fill();
  }

  /** Connectivity or the app came back: do not sit out the rest of the backoff. */
  retryNow(): void {
    if (this.retryTimer === null) return;
    this.clearRetry();
    this.failures = 0;
    this.fill();
  }

  private reset(): void {
    this.generation++;
    this.loading = false;
    this.loadedAt = null;
    this.failures = 0;
    this.clearRetry();
  }

  private clearRetry(): void {
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private fill(): void {
    if (!this.enabled || this.loading || this.loadedAt !== null || this.retryTimer !== null) return;
    this.loading = true;
    const generation = this.generation;
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      if (generation !== this.generation) return;
      this.loading = false;
      if (ok) {
        this.loadedAt = Date.now();
        this.failures = 0;
        return;
      }
      const delay = Math.min(this.options.retryMinMs * 2 ** this.failures, this.options.retryMaxMs);
      this.failures++;
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        this.fill();
      }, delay);
    };
    const timeout = setTimeout(() => finish(false), this.options.loadTimeoutMs);
    Promise.resolve()
      .then(() => this.load())
      .then(
        () => finish(true),
        () => finish(false),
      );
  }
}
