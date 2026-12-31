/**
 * Background work in small slices. Each slice starts jobs until its time budget is
 * spent, then gives the thread back. A job that returns a promise is an offline
 * render, which runs off the main thread: only a few may be under way at once.
 * Jobs with a lower `rank` run first. Pure but for the scheduler it is given.
 */
export interface Job {
  key: string;
  rank: number;
  run(): void | Promise<unknown>;
}

export interface Scheduler {
  now(): number;
  later(fn: () => void, delayMs: number): void;
}

export interface Pace {
  /** Longest a slice keeps starting jobs, ms. */
  budget: number;
  /** Rest between slices, ms. */
  gap: number;
}

/** Offline renders under way at once. */
export const IN_FLIGHT = 3;

export class RenderQueue {
  private jobs: Job[] = [];
  private sorted = true;
  private scheduled = false;
  private busy = 0;
  private halted = false;
  private pace: Pace = { budget: 4, gap: 16 };
  /** The most any one job has held the main thread, ms, and which. */
  readonly longest = { ms: 0, key: '' };
  /** Called whenever the last job has finished. */
  onIdle: (() => void) | null = null;

  constructor(private scheduler: Scheduler) {}

  get pending(): number {
    return this.jobs.length + this.busy;
  }

  has(key: string): boolean {
    return this.jobs.some((j) => j.key === key);
  }

  add(job: Job): void {
    this.jobs.push(job);
    this.sorted = false;
    this.wake();
  }

  /** Moves every job whose key starts with `prefix` up to `rank` (never down). */
  promote(prefix: string, rank: number): void {
    for (const job of this.jobs) {
      if (job.rank > rank && job.key.startsWith(prefix)) {
        job.rank = rank;
        this.sorted = false;
      }
    }
  }

  setPace(pace: Pace): void {
    this.pace = pace;
  }

  /** Stops starting jobs (the app is hidden) or carries on. */
  setHalted(halted: boolean): void {
    this.halted = halted;
    if (!halted) this.wake();
  }

  clear(): void {
    this.jobs.length = 0;
    this.halted = true;
  }

  private wake(): void {
    if (this.scheduled || this.busy >= IN_FLIGHT || this.halted || this.jobs.length === 0) return;
    this.scheduled = true;
    this.scheduler.later(() => this.slice(), this.pace.gap);
  }

  private slice(): void {
    this.scheduled = false;
    if (this.halted) return;
    if (!this.sorted) {
      // Stable: equal ranks keep the order they were asked for.
      this.jobs.sort((a, b) => a.rank - b.rank);
      this.sorted = true;
    }
    const start = this.scheduler.now();
    while (this.jobs.length > 0 && this.busy < IN_FLIGHT) {
      const job = this.jobs.shift() as Job;
      const begun = this.scheduler.now();
      try {
        const result = job.run();
        if (result) {
          this.busy++;
          result.then(
            () => this.finished(),
            (error) => {
              console.warn(`[audio] could not render ${job.key}`, error);
              this.finished();
            },
          );
        }
      } catch (error) {
        console.warn(`[audio] could not render ${job.key}`, error);
      }
      const now = this.scheduler.now();
      if (now - begun > this.longest.ms) {
        this.longest.ms = now - begun;
        this.longest.key = job.key;
      }
      if (now - start >= this.pace.budget) break;
    }
    if (this.pending === 0) this.onIdle?.();
    else this.wake();
  }

  private finished(): void {
    this.busy--;
    if (this.pending === 0) this.onIdle?.();
    else this.wake();
  }
}
