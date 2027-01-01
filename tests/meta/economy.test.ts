import { expect, it } from 'vitest';
import { CASUAL, EARLIER, KEEN, TODAY, report, simulate, totalPrices, type Economy } from './economy';

const sum = (e: Economy, key: 'trail' | 'meta') => e.rows.reduce((s, r) => s + r[key], 0);

it('thirty days of a casual and a keen player', () => {
  console.log(`prices today ${JSON.stringify(totalPrices(TODAY))}, earlier ${JSON.stringify(totalPrices(EARLIER))}`);
  for (const [name, habit] of [['casual', CASUAL], ['keen', KEEN]] as const) {
    const before = simulate(habit, 30, false);
    const after = simulate(habit, 30, true);
    console.log(report(`${name}, before`, before).split('\n')[0], `all bought on day ${before.firsts['everything bought']}`);
    console.log(report(`${name}, after`, after));
    for (const withMeta of [false, true]) {
      const e = simulate(habit, 30, withMeta, EARLIER);
      console.log(`${name}, earlier prices, ${withMeta ? 'after' : 'before'}: all bought on day ${e.firsts['everything bought']}, purse ${e.purse}`);
    }
    // Worth having, but the mountain stays the main income and gear keeps its value.
    const extra = sum(after, 'meta') / sum(after, 'trail');
    expect(extra).toBeGreaterThan(0.08);
    expect(extra).toBeLessThan(0.35);
    // The first week always has something new.
    for (const what of ['feature missions', 'jacket.marigold', 'feature daily', 'pack.rust', 'hat.woolRed']) {
      expect(after.firsts[what], what).toBeLessThanOrEqual(7);
    }
    expect(after.rows[29].rank).toBeGreaterThanOrEqual(20);
    // Stones still buy something after the first days, and nobody has to grind for months.
    const done = after.firsts['everything bought'];
    expect(done).toBeGreaterThanOrEqual(6);
    expect(done).toBeLessThanOrEqual(30);
  }
});
