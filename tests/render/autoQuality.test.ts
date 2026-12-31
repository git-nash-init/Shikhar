import { describe, expect, it } from 'vitest';
import { AutoQuality, internalSize, lowestLevel, OUTPUT_BUDGET, PIXEL_BUDGET, sizeFor, TIER_EXTRAS, type Change, type FrameTiming } from '../../src/render/autoQuality';
import { RefreshWatch } from '../../src/render/frameClock';
import type { QualityTier } from '../../src/core/types';

const timing = (over: Partial<FrameTiming> = {}): FrameTiming => ({ frameMs: 33.3, targetMs: 33.3, scriptMs: 6, gpuMs: 0, unhurried: true, ...over });

/** Feeds frames for some seconds; `ms` may depend on what the governor has chosen so far. */
function play(q: AutoQuality, seconds: number, ms: number | (() => number), over: Partial<FrameTiming> = {}) {
  const changes: { change: Change; at: number; tier: QualityTier; shed: number; level: number }[] = [];
  let t = 0;
  while (t < seconds) {
    const frameMs = typeof ms === 'number' ? ms : ms();
    t += frameMs / 1000;
    const change = q.frame(timing({ frameMs, unhurried: frameMs < 34, ...over }));
    if (change !== 'none') changes.push({ change, at: t, tier: q.tier, shed: q.shed, level: q.level });
  }
  return changes;
}

const start = (tier: QualityTier, phone = false, auto = true) => {
  const q = new AutoQuality(phone);
  q.setTier(tier);
  q.auto = auto;
  q.enter('run');
  return q;
};

describe('size of the picture', () => {
  it('keeps to the megapixels asked for', () => {
    const phone = internalSize(890, 400, 2.7, PIXEL_BUDGET.low.phone, 0);
    expect((phone.width * phone.height) / 1e6).toBeCloseTo(0.75, 2);
    const floor = internalSize(890, 400, 2.7, PIXEL_BUDGET.low.phone, 99);
    expect((floor.width * floor.height) / 1e6).toBeCloseTo(0.55, 2);
    const desktop = internalSize(1917, 926, 1, PIXEL_BUDGET.high.desktop, 99);
    expect((desktop.width * desktop.height) / 1e6).toBeCloseTo(1.2, 2);
  });
  it('never draws more pixels than the screen has', () => {
    expect(internalSize(1917, 926, 1, PIXEL_BUDGET.high.desktop, 0)).toMatchObject({ width: 1917, height: 926 });
    expect(internalSize(640, 360, 1, PIXEL_BUDGET.medium.phone, 0)).toMatchObject({ width: 640, height: 360 });
  });
  it('does not collapse when the page is shown smaller than life', () => {
    // A preview pane at a quarter of the size: the old renderer drew 288 pixels across.
    const size = internalSize(1917, 926, 0.25, PIXEL_BUDGET.high.desktop, 99);
    expect(size.width).toBeGreaterThan(1500);
    expect(sizeFor(1917, 926, Number.NaN, 2).width).toBeGreaterThan(1500);
  });
  it('orders the budgets sensibly', () => {
    for (const kind of ['phone', 'desktop'] as const) {
      for (const tier of ['low', 'medium', 'high'] as const) {
        const budget = PIXEL_BUDGET[tier][kind];
        expect(budget.min).toBeGreaterThanOrEqual(0.55);
        expect(budget.min).toBeLessThan(budget.max);
        // Never less than two thirds of the target: that is what 'never far' means.
        expect(budget.min / budget.max).toBeGreaterThanOrEqual(0.6);
        expect(OUTPUT_BUDGET[tier][kind]).toBeGreaterThan(budget.max);
        expect(lowestLevel(budget)).toBeLessThanOrEqual(3);
      }
      expect(PIXEL_BUDGET.low[kind].max).toBeLessThan(PIXEL_BUDGET.medium[kind].max);
      expect(PIXEL_BUDGET.medium[kind].max).toBeLessThan(PIXEL_BUDGET.high[kind].max);
    }
  });
});

describe('automatic quality', () => {
  it('gives up extras, then the tier, and only then sharpness', () => {
    const q = start('high');
    const changes = play(q, 60, 60);
    const firstBlur = changes.findIndex((c) => c.change === 'resolution');
    expect(firstBlur).toBeGreaterThan(0);
    const before = changes.slice(0, firstBlur);
    expect(before.filter((c) => c.change === 'tier').map((c) => c.tier)).toEqual(['medium', 'low']);
    expect(before.every((c) => c.level === 0)).toBe(true);
    expect(changes[firstBlur]).toMatchObject({ tier: 'low', shed: TIER_EXTRAS.low.length });
    expect(q.level).toBe(lowestLevel(q.budget));
  });
  it('is off the high tier within seconds on a machine that cannot draw it', () => {
    const changes = play(start('high'), 30, 90);
    expect(changes.find((c) => c.tier === 'medium')!.at).toBeLessThan(8);
    expect(changes.find((c) => c.tier === 'low')!.at).toBeLessThan(15);
  });
  it('reacts within about a second and a half once a scene has settled', () => {
    const q = start('medium');
    play(q, 5, 33.3);
    expect(play(q, 3, 45)[0].at).toBeLessThan(1.5);
  });
  it('leaves the tier alone when the player chose it', () => {
    const q = start('medium', true, false);
    play(q, 60, 80);
    expect(q.tier).toBe('medium');
    expect(q.shed).toBe(TIER_EXTRAS.medium.length);
    expect(q.level).toBe(lowestLevel(q.budget));
  });
  it('does not take sharpness away for slow game code', () => {
    const q = start('low', true);
    play(q, 60, 60, { scriptMs: 58 });
    expect(q.shed).toBe(TIER_EXTRAS.low.length);
    expect(q.level).toBe(0);
  });
  it('ignores the first seconds of a scene, single hitches and long gaps', () => {
    const q = start('medium');
    expect(play(q, 2, 90)).toEqual([]);
    q.enter('run');
    play(q, 4, 33.3);
    let n = 0;
    expect(play(q, 60, () => (++n % 45 === 0 ? 140 : 33.3))).toEqual([]);
    expect(q.frame(timing({ frameMs: 9000 }))).toBe('none');
  });
  it('waits for a loading screen when it is only a little slow', () => {
    const q = start('medium');
    q.shed = TIER_EXTRAS.medium.length;
    play(q, 8, 40);
    expect(q.tier).toBe('medium');
    expect(q.pending).toBe('low');
    expect(q.takePending()).toBe(true);
    expect(q.tier).toBe('low');
    expect(q.pending).toBeNull();
  });
  it('brings back sharpness first, then extras, when there is time to spare', () => {
    const q = start('low', true);
    q.shed = 2;
    q.level = 1;
    const changes = play(q, 40, 33.3);
    expect(changes.map((c) => c.change)).toEqual(['resolution', 'extras', 'extras']);
  });
  it('does not swing: every failed step up makes it wait longer', () => {
    const q = start('medium', true, false);
    // The mirror alone is what is too much.
    const changes = play(q, 600, () => (q.runs('mirror') ? 42 : 33.3));
    expect(changes.length).toBeLessThan(20);
    expect(changes.filter((c) => c.at > 300).length).toBeLessThan(8);
  });
  it('raises the tier only after a long calm stretch, at a loading screen, and never a phone to high', () => {
    const q = start('low', true);
    play(q, 30, 33.3);
    expect(q.pending).toBeNull();
    play(q, 25, 33.3);
    expect(q.tier).toBe('low');
    expect(q.pending).toBe('medium');
    expect(q.takePending()).toBe(true);
    // It starts plain and earns its extras.
    expect(q.shed).toBe(TIER_EXTRAS.medium.length);
    q.enter('run');
    play(q, 400, 33.3);
    expect(q.shed).toBe(0);
    expect(q.pending).toBeNull();
  });
  it('does not climb without proof', () => {
    const busy = start('low', true);
    play(busy, 200, 33.3, { unhurried: false });
    expect(busy.pending).toBeNull();
    const chip = start('low', true);
    play(chip, 200, 33.3, { gpuMs: 20 });
    expect(chip.pending).toBeNull();
    const code = start('low', true);
    play(code, 200, 33.3, { scriptMs: 20 });
    expect(code.pending).toBeNull();
  });
  it('waits much longer after a tier that turned out too much', () => {
    const q = start('low', true);
    play(q, 55, 33.3);
    q.takePending();
    q.enter('run');
    play(q, 20, 70);
    expect(q.tier).toBe('low');
    q.enter('run');
    play(q, 90, 33.3);
    expect(q.pending).toBeNull();
    expect(q.settled().tierWait).toBeGreaterThan(100);
  });
  it('remembers what a device settled on, and survives a damaged record', () => {
    const q = start('medium', true);
    play(q, 30, 60);
    const saved = JSON.parse(JSON.stringify(q.settled()));
    const next = new AutoQuality(true);
    next.auto = true;
    next.restore(saved);
    next.enter('run');
    expect({ tier: next.tier, shed: next.shed, level: next.level }).toEqual({ tier: q.tier, shed: q.shed, level: q.level });
    next.restore({ tier: 'low', run: Number.NaN, camp: 99, shed: -4, tierWait: Number.NaN });
    expect(next.settled()).toMatchObject({ run: 0, camp: lowestLevel(next.budget), shed: 0 });
  });
});

describe('refresh watch', () => {
  it('tells a relaxed device from a busy one', () => {
    const watch = new RefreshWatch();
    let now = 0;
    for (let i = 0; i < 130; i++) watch.tick((now += 16.7));
    watch.take();
    watch.tick((now += 16.7));
    watch.tick((now += 16.7));
    expect(watch.take()).toBe(true);
    watch.tick((now += 33.4));
    expect(watch.take()).toBe(false);
    // One callback per frame: no refresh was left over.
    watch.tick((now += 16.7));
    expect(watch.take()).toBe(false);
  });
});
