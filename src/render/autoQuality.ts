/**
 * Decides how sharp and how rich the picture may be, from measured frame times.
 *
 * Three levers, the least visible first: expensive extras one by one, then the tier, and
 * only when both are used up the internal resolution, which never falls far: a sharp plain
 * picture beats a rich blurred one. Going down is quick, going up needs proven spare time and
 * waits longer after every attempt that had to be undone, so it settles instead of
 * swinging. Pure logic: no clock, no WebGL; the renderer feeds it one call per frame.
 */
import type { QualityTier } from '../core/types';

/** Extras in the order they are given up. A tier only has those it runs at all. */
export type Extra = 'mirror' | 'beams' | 'occlusion' | 'bloom' | 'samples' | 'shadows' | 'particles';

export const TIER_EXTRAS: Record<QualityTier, readonly Extra[]> = {
  low: ['shadows', 'particles'],
  medium: ['mirror', 'beams', 'bloom', 'samples', 'shadows', 'particles'],
  high: ['mirror', 'beams', 'occlusion', 'bloom', 'samples', 'shadows', 'particles'],
};

export interface PixelBudget {
  /** Megapixels drawn when all is well, and the least it may fall to. */
  max: number;
  min: number;
}

export const PIXEL_BUDGET: Record<QualityTier, { phone: PixelBudget; desktop: PixelBudget }> = {
  low: { phone: { max: 0.75, min: 0.55 }, desktop: { max: 0.9, min: 0.6 } },
  medium: { phone: { max: 1.0, min: 0.8 }, desktop: { max: 1.2, min: 0.8 } },
  high: { phone: { max: 1.6, min: 1.2 }, desktop: { max: 2.0, min: 1.2 } },
};

/**
 * Most megapixels the last pass writes. It enlarges the picture with a sharpening filter;
 * what is left to the edge of a very fine screen the browser does, too small to notice.
 */
export const OUTPUT_BUDGET: Record<QualityTier, { phone: number; desktop: number }> = {
  low: { phone: 1.4, desktop: 2.1 },
  medium: { phone: 1.8, desktop: 2.8 },
  high: { phone: 2.6, desktop: 3.7 },
};

/** Each resolution step has this share of the pixels of the one above. */
const STEP = 0.8;
/** Seconds of frames judged at a time. */
const WINDOW = 0.4;
/** Seconds after entering a scene, or changing tier, in which nothing is judged. */
const GRACE = 2.5;
/** Seconds of late frames, with every extra given up, before the tier goes: far too slow, slow, a little slow. */
const TIER_DOWN_AFTER = [1.2, 3, 12] as const;
/** Seconds of proven spare time in runs before a higher tier is tried. */
const TIER_UP_AFTER = 45;
/** What the next tier costs, roughly, as a multiple of this one at full resolution. */
const NEXT_TIER_COST = 2.6;
const ORDER: readonly QualityTier[] = ['low', 'medium', 'high'];

/** How many steps the resolution can fall. */
export function lowestLevel(budget: PixelBudget): number {
  return Math.max(0, Math.ceil(Math.log(budget.min / budget.max) / Math.log(STEP) - 1e-6));
}

export interface PictureSize {
  width: number;
  height: number;
  ratio: number;
}

/**
 * Size for a number of megapixels, never more than the screen has.
 *
 * A page shown smaller than life (browser zoom, a scaled-down preview pane) reports a device
 * ratio below 1. That is not a coarse screen: taking it at its word once drew a 1917 pixel
 * wide page with 290 pixels. The megapixels alone limit the cost there.
 */
export function sizeFor(cssWidth: number, cssHeight: number, deviceRatio: number, megapixels: number): PictureSize {
  const css = Math.max(1, cssWidth * cssHeight);
  const fine = Math.max(1, Number.isFinite(deviceRatio) ? deviceRatio : 1);
  const ratio = Math.sqrt(Math.min(css * fine * fine, megapixels * 1e6) / css);
  return { width: Math.max(1, Math.round(cssWidth * ratio)), height: Math.max(1, Math.round(cssHeight * ratio)), ratio };
}

/** Size the 3D picture is drawn at. */
export function internalSize(cssWidth: number, cssHeight: number, deviceRatio: number, budget: PixelBudget, level: number): PictureSize {
  return sizeFor(cssWidth, cssHeight, deviceRatio, Math.max(budget.min, budget.max * STEP ** level));
}

export interface FrameTiming {
  /** Milliseconds since the frame before. */
  frameMs: number;
  /** Milliseconds a frame may take (33.3 or 16.7). */
  targetMs: number;
  /** Main-thread time of a frame in the game's own code. */
  scriptMs: number;
  /** Time on the graphics chip, or 0 where the browser does not tell. */
  gpuMs: number;
  /** True when the browser called on every screen refresh since the last frame, with refreshes to spare. */
  unhurried: boolean;
}

export type Place = 'run' | 'camp';

export interface Settled {
  tier: QualityTier;
  run: number;
  camp: number;
  shed: number;
  /** Seconds of spare time asked for before the next try at a higher tier. */
  tierWait: number;
}

/** What `frame` changed. */
export type Change = 'none' | 'resolution' | 'extras' | 'tier';

export class AutoQuality {
  tier: QualityTier = 'low';
  /** Resolution steps below the tier's best. */
  level = 0;
  /** How many of the tier's extras are off. */
  shed = 0;
  /** May the tier change too? Off when the player picked one. */
  auto = false;
  /** Tier to switch to at the next scene load. */
  pending: QualityTier | null = null;

  private place: Place = 'camp';
  private readonly levels: Record<Place, number> = { run: 0, camp: 0 };
  private grace = GRACE;
  private time = 0;
  private count = 0;
  private sum = 0;
  private worst = 0;
  private late = 0;
  private hurried = 0;
  private slowWindows = 0;
  private spareTime = 0;
  private raiseWait = 4;
  private sinceRaise = Infinity;
  private atFloor = 0;
  private tierSpare = 0;
  private tierWait = TIER_UP_AFTER;
  private sinceTierUp = Infinity;

  constructor(private readonly phone: boolean) {}

  get budget(): PixelBudget {
    return PIXEL_BUDGET[this.tier][this.phone ? 'phone' : 'desktop'];
  }

  get extras(): readonly Extra[] {
    return TIER_EXTRAS[this.tier];
  }

  runs(extra: Extra): boolean {
    const at = this.extras.indexOf(extra);
    return at >= 0 && at >= this.shed;
  }

  /** Starts over on a tier: chosen by the player, or as a first guess. */
  setTier(tier: QualityTier): void {
    this.tier = tier;
    this.pending = null;
    this.levels.run = this.levels.camp = this.level = 0;
    this.shed = 0;
    this.atFloor = this.tierSpare = 0;
    this.sinceTierUp = Infinity;
    this.settle();
  }

  /** Goes straight to a state, to look at it: resolution steps down and extras off, both bounded. */
  pin(level: number, shed: number): void {
    this.levels.run = this.levels.camp = this.level = Math.min(lowestLevel(this.budget), level);
    this.shed = Math.min(this.extras.length, shed);
  }

  restore(from: Settled): void {
    this.setTier(from.tier);
    const lowest = lowestLevel(this.budget);
    const bounded = (n: number, most: number) => Math.min(most, Math.max(0, Math.round(Number.isFinite(n) ? n : 0)));
    this.levels.run = bounded(from.run, lowest);
    this.levels.camp = bounded(from.camp, lowest);
    this.shed = bounded(from.shed, this.extras.length);
    this.tierWait = Math.min(1200, Math.max(TIER_UP_AFTER, Number.isFinite(from.tierWait) ? from.tierWait : TIER_UP_AFTER));
    this.level = this.levels[this.place];
  }

  settled(): Settled {
    return { tier: this.pending ?? this.tier, run: this.levels.run, camp: this.levels.camp, shed: this.shed, tierWait: this.tierWait };
  }

  /** A scene starts (also after a pause or an ad): forget the last frames and wait for it to calm down. */
  enter(place: Place): void {
    this.place = place;
    this.level = this.levels[place];
    this.settle();
  }

  /** Forget the frames so far without changing anything. */
  settle(seconds = GRACE): void {
    this.grace = Math.max(this.grace, seconds);
    this.slowWindows = 0;
    this.spareTime = 0;
    this.clearWindow();
  }

  /** Call while the next scene loads: the cheap moment to change the tier. Returns true when it did. */
  takePending(): boolean {
    const next = this.pending;
    if (!next || !this.auto) return false;
    this.changeTier(next);
    return true;
  }

  frame(f: FrameTiming): Change {
    // An ad, a level build or a tab switch says nothing about the graphics chip.
    if (!(f.frameMs > 0) || f.frameMs > 500) {
      this.settle(1);
      return 'none';
    }
    const seconds = f.frameMs / 1000;
    if (this.grace > 0) {
      this.grace -= seconds;
      return 'none';
    }
    this.time += seconds;
    this.count++;
    this.sum += f.frameMs;
    this.worst = Math.max(this.worst, f.frameMs);
    if (f.frameMs > f.targetMs * 1.4) this.late++;
    if (!f.unhurried) this.hurried++;
    if (this.time < WINDOW || this.count < 4) return 'none';

    // One hitch is not slowness: leave the worst frame out of the average.
    const average = this.count > 6 ? (this.sum - this.worst) / (this.count - 1) : this.sum / this.count;
    const late = Math.max(0, this.late - 1) / this.count;
    const window = this.time;
    const calm = this.hurried <= this.count * 0.1;
    this.clearWindow();
    this.sinceRaise += window;
    this.sinceTierUp += window;

    if (average > f.targetMs * 1.12 || late > 0.25) return this.tooSlow(f, average, window);
    this.slowWindows = 0;
    this.atFloor = 0;
    if (average < f.targetMs * 1.06 && late < 0.08) return this.onTime(f, window, calm);
    this.spareTime = 0;
    return 'none';
  }

  private tooSlow(f: FrameTiming, average: number, window: number): Change {
    this.spareTime = 0;
    this.tierSpare = Math.max(0, this.tierSpare - window * 4);
    this.slowWindows++;
    if (this.pending && ORDER.indexOf(this.pending) > ORDER.indexOf(this.tier)) this.pending = null;
    const far = average > f.targetMs * 1.6;
    if (this.slowWindows < (far ? 1 : 2)) return 'none';
    if (this.sinceRaise < 6) {
      // The last step up was a mistake: wait longer before the next one.
      this.raiseWait = Math.min(120, this.raiseWait * 2);
      this.sinceRaise = Infinity;
    }
    if (this.shed < this.extras.length) {
      // Far too slow: do not lose time giving things up one at a time.
      this.shed = Math.min(this.extras.length, this.shed + (far ? 3 : 1));
      this.slowWindows = 0;
      return 'extras';
    }
    const below = this.auto ? ORDER[ORDER.indexOf(this.tier) - 1] : undefined;
    if (below) {
      this.atFloor += window;
      const patience = TIER_DOWN_AFTER[average > f.targetMs * 2 ? 0 : average > f.targetMs * 1.35 ? 1 : 2];
      if (this.atFloor < patience) {
        // A loading screen may come first, where the change goes unnoticed.
        if (this.atFloor >= TIER_DOWN_AFTER[1]) this.pending = below;
        return 'none';
      }
      if (this.sinceTierUp < 180) this.tierWait = Math.min(1200, this.tierWait * 3);
      this.changeTier(below);
      return 'tier';
    }
    const lowest = lowestLevel(this.budget);
    // Fewer pixels do not help when the game's own code is what takes the time.
    const script = f.scriptMs > average * 0.85 && !(f.gpuMs > average * 0.8);
    if (this.level >= lowest || script) return 'none';
    this.setLevel(this.level + (far ? 2 : 1));
    this.slowWindows = 0;
    return 'resolution';
  }

  private onTime(f: FrameTiming, window: number, calm: boolean): Change {
    // Proof of spare time: the chip's own clock where there is one, else refreshes left unused.
    const load = f.gpuMs > 0 ? f.gpuMs / f.targetMs : calm ? 0.5 : 1;
    const script = f.scriptMs / f.targetMs;
    if (this.shed > 0 || this.level > 0) {
      this.tierSpare = 0;
      const room = load * (1 / STEP) < 0.8 && script < 0.75;
      // Without proof, still try now and then: a screen may simply have no refreshes to spare.
      this.spareTime += room ? window : f.gpuMs > 0 || script >= 0.75 ? 0 : window / 4;
      if (this.spareTime < this.raiseWait) return 'none';
      this.spareTime = 0;
      this.sinceRaise = 0;
      // Recovered after all: no need for a lower tier.
      if (this.pending && ORDER.indexOf(this.pending) < ORDER.indexOf(this.tier)) this.pending = null;
      // Sharpness comes back first.
      if (this.level > 0) {
        this.setLevel(this.level - 1);
        return 'resolution';
      }
      this.shed--;
      return 'extras';
    }
    const above = ORDER[ORDER.indexOf(this.tier) + 1];
    // Phones never climb to high by themselves: it is meant for desktops.
    if (!this.auto || this.place !== 'run' || !above || (this.phone && above === 'high')) return 'none';
    const enough = (f.gpuMs > 0 ? load * NEXT_TIER_COST < 0.9 : calm) && script < 0.45;
    this.tierSpare = enough ? this.tierSpare + window : Math.max(0, this.tierSpare - window);
    if (this.tierSpare >= this.tierWait) this.pending = above;
    else if (this.pending === above && this.tierSpare < this.tierWait * 0.5) this.pending = null;
    return 'none';
  }

  private changeTier(next: QualityTier): void {
    const up = ORDER.indexOf(next) > ORDER.indexOf(this.tier);
    const wait = this.tierWait;
    this.setTier(next);
    this.tierWait = wait;
    this.sinceTierUp = up ? 0 : Infinity;
    // A higher tier starts plain and earns its extras.
    if (up) this.shed = this.extras.length;
  }

  private setLevel(level: number): void {
    this.level = Math.min(lowestLevel(this.budget), Math.max(0, level));
    this.levels[this.place] = this.level;
    // The frame that resizes is late by itself.
    this.settle(0.25);
  }

  private clearWindow(): void {
    this.time = this.count = this.sum = this.worst = this.late = this.hurried = 0;
  }
}
